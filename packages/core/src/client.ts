import {
  haversineMeters,
  isValidWgs84,
  isWithinNzBbox,
  parseAddressQuery,
  resolveAddress,
} from "./query.js";
import { fetchByteRange } from "./range.js";
import { BinaryIndexReader, validateManifest } from "./reader.js";
import type {
  AddressCountry,
  AddressLeaf,
  AddressSearchOptions,
  AnzDataUrls,
  BiasCountry,
  CorridorResult,
  DatasetMetadata,
  LoadNumbersResult,
  MatchType,
  NZAddressOptions,
  ReverseGeocodeMatch,
  ReverseGeocodeOptions,
  ReverseGeocodeResult,
  SearchCorridorsOptions,
  SmartSearchResult,
} from "./types.js";

export const DEFAULT_NZ_DATA_URL = "https://cosm.kiwi/nz-address/data";
export const DEFAULT_AU_DATA_URL = "https://cosm.kiwi/au-address/data";

export class NZAddressSearch {
  private cdnUrl: string;
  private artifactBaseUrl: string;
  private fetchFn: typeof fetch | undefined;
  private reader: BinaryIndexReader | null = null;
  private manifestData: Record<string, unknown> | null = null;
  private preloadedNumbers: ArrayBuffer | null = null;
  private initPromise: Promise<void> | null = null;
  private leafCache = new Map<number, AddressLeaf[]>();

  constructor(options: NZAddressOptions = {}) {
    const defaultUrl =
      options.country === "au" ? DEFAULT_AU_DATA_URL : DEFAULT_NZ_DATA_URL;
    const rawUrl =
      typeof options.dataUrl === "string"
        ? options.dataUrl
        : typeof options.dataUrl === "object"
          ? options.country === "au"
            ? options.dataUrl.au
            : options.dataUrl.nz
          : undefined;
    this.cdnUrl = (rawUrl || options.cdnUrl || defaultUrl).replace(/\/$/, "");
    this.artifactBaseUrl = this.cdnUrl;
    this.fetchFn = options.fetch;

    if (options.buffers) {
      this.reader = new BinaryIndexReader(
        options.buffers.roadNames,
        options.buffers.corridors,
        options.buffers.suburbs,
        options.buffers.strings,
        options.buffers.manifest,
      );
      this.manifestData =
        (options.buffers.manifest as Record<string, unknown>) || null;
      this.preloadedNumbers = options.buffers.numbers || null;
    }
  }

  get isReady(): boolean {
    return this.reader !== null;
  }

  /** Loaded dataset version from manifest.json (e.g. "2026-12-14-LINZ"), if initialized. */
  get datasetVersion(): string | undefined {
    const v = this.manifestData?.data_version;
    return typeof v === "string" ? v : undefined;
  }

  /** Loaded binary schema version from manifest.json (e.g. "4.0"), if initialized. */
  get schemaVersion(): string | undefined {
    const v = this.manifestData?.version;
    return typeof v === "string" ? v : undefined;
  }

  /** Programmatic dataset & licensing metadata from the active manifest.json (null before init). */
  get metadata(): DatasetMetadata | null {
    const m = this.manifestData;
    if (!m) return null;
    const country = typeof m.country === "string" ? m.country : "NZ";
    return {
      schemaVersion: String(m.version ?? ""),
      datasetVersion:
        typeof m.data_version === "string" ? m.data_version : "unknown",
      ...(typeof m.artifact_prefix === "string"
        ? { artifactPrefix: m.artifact_prefix }
        : {}),
      country,
      source:
        typeof m.source === "string"
          ? m.source
          : country === "AU"
            ? "G-NAF"
            : "LINZ",
      license: typeof m.license === "string" ? m.license : "CC-BY-4.0",
      ...(typeof m.created_at === "string" ? { createdAt: m.created_at } : {}),
      addressCount:
        typeof m.addresses_count === "number" ? m.addresses_count : 0,
    };
  }

  async init(): Promise<void> {
    if (this.reader) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const doFetch = this.fetchFn ?? fetch;
      // Fetch manifest first so all binary files and subsequent Range requests
      // pin to the exact same immutable artifact_prefix (atomic swaps).
      const manifestRes = await doFetch(`${this.cdnUrl}/manifest.json`);
      if (!manifestRes.ok) {
        throw new Error(`Failed to fetch manifest.json: ${manifestRes.status}`);
      }
      const manifest = await manifestRes.json();
      validateManifest(manifest);
      const artifactPrefix =
        typeof manifest?.artifact_prefix === "string" &&
        manifest.artifact_prefix.trim()
          ? manifest.artifact_prefix.trim().replace(/^\/|\/$/g, "")
          : "";
      this.artifactBaseUrl = artifactPrefix
        ? `${this.cdnUrl}/${artifactPrefix}`
        : this.cdnUrl;

      const [roadNames, corridors, suburbs, strings] = await Promise.all([
        doFetch(`${this.artifactBaseUrl}/road_names.bin`).then((r) => {
          if (!r.ok) throw new Error(`Failed to fetch road_names.bin: ${r.status}`);
          return r.arrayBuffer();
        }),
        doFetch(`${this.artifactBaseUrl}/corridors.bin`).then((r) => {
          if (!r.ok) throw new Error(`Failed to fetch corridors.bin: ${r.status}`);
          return r.arrayBuffer();
        }),
        doFetch(`${this.artifactBaseUrl}/suburbs.bin`).then((r) => {
          if (!r.ok) throw new Error(`Failed to fetch suburbs.bin: ${r.status}`);
          return r.arrayBuffer();
        }),
        doFetch(`${this.artifactBaseUrl}/strings.bin`).then((r) => {
          if (!r.ok) throw new Error(`Failed to fetch strings.bin: ${r.status}`);
          return r.arrayBuffer();
        }),
      ]);

      this.manifestData = manifest;
      this.reader = new BinaryIndexReader(
        roadNames,
        corridors,
        suburbs,
        strings,
        manifest,
      );
    })().finally(() => {
      // Clear promise on completion or failure so transient errors are retryable
      this.initPromise = null;
    });

    return this.initPromise;
  }

  /**
   * Stage 1: In-memory O(log N) prefix search for street corridors.
   * Latency: < 0.5 ms
   */
  async findCorridors(
    query: string,
    maxResultsOrOptions: number | SearchCorridorsOptions = 8,
  ): Promise<CorridorResult[]> {
    await this.init();
    return this.reader!.searchRoads(query, maxResultsOrOptions);
  }

  /**
   * Smart single-input Stage 1 search: parses optional leading street/unit number,
   * prunes impossible corridors via maxNum, and matches street name + type/suburb/city.
   */
  async search(query: string, maxResults = 8): Promise<SmartSearchResult> {
    await this.init();
    const t0 = performance.now();
    const parsed = parseAddressQuery(query);
    const meta =
      parsed.roadQuery.length >= 2
        ? this.reader!.searchRoadsWithMeta(parsed.roadQuery, {
            maxResults,
            minMaxNum: parsed.numberPart?.num,
          })
        : { corridors: [], matchType: "none" as const };
    const durationMs = performance.now() - t0;
    return {
      parsed,
      corridors: meta.corridors,
      matchType: meta.matchType,
      durationMs,
    };
  }

  /**
   * Stage 2: Slices numbers for a selected corridor via an HTTP Range Request (206 Partial Content).
   * Payload: ~400 B - 2 KB. Results are cached per corridor ID.
   */
  async loadNumbers(corridor: CorridorResult): Promise<AddressLeaf[]> {
    const res = await this.loadNumbersWithStats(corridor);
    return res.leaves;
  }

  /**
   * Stage 2 with byte-size and timing telemetry (useful for benchmarking & UI status).
   */
  async loadNumbersWithStats(
    corridor: CorridorResult,
  ): Promise<LoadNumbersResult> {
    const t0 = performance.now();
    if (!this.reader) await this.init();
    const reader = this.reader!;
    const ENTRY_SIZE = reader.numberEntryBytes;
    const startByte = corridor.leafOffset;
    const byteLength = corridor.leafCount * ENTRY_SIZE;

    const cached = this.leafCache.get(corridor.id);
    if (cached) {
      return {
        leaves: cached,
        byteLength: 0,
        fromCache: true,
        durationMs: performance.now() - t0,
      };
    }

    if (byteLength === 0) {
      this.leafCache.set(corridor.id, []);
      return {
        leaves: [],
        byteLength: 0,
        fromCache: false,
        durationMs: performance.now() - t0,
      };
    }

    let leaves: AddressLeaf[];
    if (this.preloadedNumbers) {
      const slice = this.preloadedNumbers.slice(
        startByte,
        startByte + byteLength,
      );
      leaves = reader.unpackLeaves(slice, corridor);
    } else {
      const arrayBuffer = await fetchByteRange({
        url: `${this.artifactBaseUrl}/numbers.bin`,
        startByte,
        byteLength,
        ...(this.fetchFn ? { fetchFn: this.fetchFn } : {}),
      });
      leaves = reader.unpackLeaves(arrayBuffer, corridor);
    }

    this.leafCache.set(corridor.id, leaves);
    return {
      leaves,
      byteLength,
      fromCache: false,
      durationMs: performance.now() - t0,
    };
  }

  private isWithinDatasetBounds(lat: number, lon: number): boolean {
    const m = this.manifestData;
    if (
      m &&
      typeof m.lon_min === "number" &&
      typeof m.lon_span === "number" &&
      typeof m.lat_min === "number" &&
      typeof m.lat_span === "number"
    ) {
      const normLon =
        m.lon_min + m.lon_span > 180 && lon < 0 ? lon + 360 : lon;
      const pad = 0.5;
      return (
        lat >= m.lat_min - pad &&
        lat <= m.lat_min + m.lat_span + pad &&
        normLon >= m.lon_min - pad &&
        normLon <= m.lon_min + m.lon_span + pad
      );
    }
    return isWithinNzBbox(lat, lon);
  }

  /**
   * Reverse geocode a WGS84 (lat, lon) coordinate to the nearest address(es).
   * Scans corridor centroids locally (~1 ms), Range-fetches the nearest corridors,
   * and ranks exact leaf coordinates by Haversine distance in metres.
   */
  async reverseGeocode(
    lat: number,
    lon: number,
    options: ReverseGeocodeOptions = {},
  ): Promise<ReverseGeocodeResult> {
    if (!isValidWgs84(lat, lon)) {
      throw new RangeError(
        `Invalid WGS84 coordinates: lat=${String(lat)}, lon=${String(lon)}`,
      );
    }

    await this.init();

    if (!this.isWithinDatasetBounds(lat, lon)) {
      return {
        lat,
        lon,
        matches: [],
        outOfCoverage: true,
        telemetry: {
          stage1Ms: 0,
          stage2Ms: 0,
          rangeBytes: 0,
          corridorsProbed: 0,
        },
      };
    }

    const maxResults = options.maxResults ?? 5;
    const probeCorridors = options.probeCorridors ?? 5;
    const maxDistanceMeters = options.maxDistanceMeters ?? 5000;

    const t1 = performance.now();
    const nearestCorridors = this.reader!.findNearestCorridors(
      lat,
      lon,
      probeCorridors,
    );
    const stage1Ms = performance.now() - t1;

    const t2 = performance.now();
    const slices = await Promise.all(
      nearestCorridors.map(async (corridor) => ({
        corridor,
        stats: await this.loadNumbersWithStats(corridor),
      })),
    );
    const stage2Ms = performance.now() - t2;

    let rangeBytes = 0;
    const candidates: ReverseGeocodeMatch[] = [];
    for (const { corridor, stats } of slices) {
      rangeBytes += stats.byteLength;
      for (const leaf of stats.leaves) {
        const dist = haversineMeters(lat, lon, leaf.lat, leaf.lon);
        if (dist <= maxDistanceMeters) {
          candidates.push({
            address: resolveAddress(corridor, leaf),
            distanceMeters: Number(dist.toFixed(1)),
          });
        }
      }
    }

    candidates.sort((a, b) => a.distanceMeters - b.distanceMeters);

    return {
      lat,
      lon,
      matches: candidates.slice(0, maxResults),
      telemetry: {
        stage1Ms: Number(stage1Ms.toFixed(2)),
        stage2Ms: Number(stage2Ms.toFixed(2)),
        rangeBytes,
        corridorsProbed: nearestCorridors.length,
      },
    };
  }
}

/**
 * Australia-configured static binary Range client (defaults to AU G-NAF data mirror).
 */
export class AUAddressSearch extends NZAddressSearch {
  constructor(options: AddressSearchOptions = {}) {
    super({ ...options, country: "au" });
  }
}

const MATCH_RANK: Record<MatchType, number> = {
  exact: 4,
  normalized: 3,
  prefix: 2,
  fuzzy: 1,
  none: 0,
};

/**
 * Multi-country Australia & New Zealand address search client (`country: "nz" | "au" | "anz"`).
 *
 * - `"nz"` or `"au"`: delegates to a single country index (~2 MB NZ or ~11.2 MB AU).
 * - `"anz"` (default): lazily loads both NZ and AU indexes on init, runs Stage 1 in
 *   parallel, ranks by match quality + optional `bias`, and routes Stage 2 Range reads
 *   and `reverseGeocode()` automatically to the matching country.
 */
export class AddressSearch {
  readonly country: AddressCountry;
  readonly bias?: BiasCountry;
  private single: NZAddressSearch | null = null;
  private nz: NZAddressSearch | null = null;
  private au: NZAddressSearch | null = null;

  constructor(options: AddressSearchOptions = {}) {
    this.country = options.country ?? "anz";
    this.bias = options.bias;

    if (this.country === "nz" || this.country === "au") {
      this.single = new NZAddressSearch({ ...options, country: this.country });
    } else {
      const urls: AnzDataUrls =
        typeof options.dataUrl === "object" && options.dataUrl
          ? options.dataUrl
          : {};
      this.nz = new NZAddressSearch({
        country: "nz",
        dataUrl: urls.nz ?? DEFAULT_NZ_DATA_URL,
        fetch: options.fetch,
      });
      this.au = new NZAddressSearch({
        country: "au",
        dataUrl: urls.au ?? DEFAULT_AU_DATA_URL,
        fetch: options.fetch,
      });
    }
  }

  get isReady(): boolean {
    if (this.single) return this.single.isReady;
    return Boolean(this.nz?.isReady && this.au?.isReady);
  }

  async init(): Promise<void> {
    if (this.single) return this.single.init();
    await Promise.all([this.nz!.init(), this.au!.init()]);
  }

  get metadata(): DatasetMetadata | null {
    if (this.single) return this.single.metadata;
    const nzMeta = this.nz?.metadata;
    const auMeta = this.au?.metadata;
    if (!nzMeta && !auMeta) return null;
    return {
      schemaVersion: nzMeta?.schemaVersion || auMeta?.schemaVersion || "4.0",
      datasetVersion: [nzMeta?.datasetVersion, auMeta?.datasetVersion]
        .filter(Boolean)
        .join(" + "),
      country: "ANZ",
      source: "LINZ + G-NAF",
      license: "CC-BY-4.0 / CC-BY-4.0-GNAF-EULA",
      createdAt: nzMeta?.createdAt || auMeta?.createdAt,
      addressCount: (nzMeta?.addressCount ?? 0) + (auMeta?.addressCount ?? 0),
    };
  }

  get datasetVersion(): string | null {
    return this.metadata?.datasetVersion ?? null;
  }

  get schemaVersion(): string | null {
    return this.metadata?.schemaVersion ?? null;
  }

  async findCorridors(
    query: string,
    maxResultsOrOptions: number | SearchCorridorsOptions = 10,
  ): Promise<CorridorResult[]> {
    if (this.single) return this.single.findCorridors(query, maxResultsOrOptions);
    const maxResults =
      typeof maxResultsOrOptions === "number"
        ? maxResultsOrOptions
        : (maxResultsOrOptions.maxResults ?? 10);
    const [nzRes, auRes] = await Promise.all([
      this.nz!.findCorridors(query, maxResultsOrOptions),
      this.au!.findCorridors(query, maxResultsOrOptions),
    ]);
    const primary = this.bias === "au" ? auRes : nzRes;
    const secondary = this.bias === "au" ? nzRes : auRes;
    const merged: CorridorResult[] = [];
    const len = Math.max(primary.length, secondary.length);
    for (let i = 0; i < len && merged.length < maxResults; i++) {
      if (i < primary.length) merged.push(primary[i]);
      if (i < secondary.length && merged.length < maxResults) {
        merged.push(secondary[i]);
      }
    }
    return merged;
  }

  async search(query: string, maxResults = 8): Promise<SmartSearchResult> {
    if (this.single) return this.single.search(query, maxResults);
    const t0 = performance.now();
    const [nzRes, auRes] = await Promise.all([
      this.nz!.search(query, maxResults),
      this.au!.search(query, maxResults),
    ]);
    const nzRank = MATCH_RANK[nzRes.matchType];
    const auRank = MATCH_RANK[auRes.matchType];
    const auFirst = auRank > nzRank || (auRank === nzRank && this.bias === "au");
    const primary = auFirst ? auRes : nzRes;
    const secondary = auFirst ? nzRes : auRes;

    const corridors: CorridorResult[] = [];
    const len = Math.max(primary.corridors.length, secondary.corridors.length);
    for (let i = 0; i < len && corridors.length < maxResults; i++) {
      if (i < primary.corridors.length) corridors.push(primary.corridors[i]);
      if (i < secondary.corridors.length && corridors.length < maxResults) {
        corridors.push(secondary.corridors[i]);
      }
    }

    return {
      parsed: primary.parsed,
      corridors,
      matchType:
        MATCH_RANK[primary.matchType] >= MATCH_RANK[secondary.matchType]
          ? primary.matchType
          : secondary.matchType,
      durationMs: performance.now() - t0,
    };
  }

  async loadNumbers(corridor: CorridorResult): Promise<AddressLeaf[]> {
    const res = await this.loadNumbersWithStats(corridor);
    return res.leaves;
  }

  async loadNumbersWithStats(
    corridor: CorridorResult,
  ): Promise<LoadNumbersResult> {
    if (this.single) return this.single.loadNumbersWithStats(corridor);
    const target = corridor.country === "AU" ? this.au! : this.nz!;
    return target.loadNumbersWithStats(corridor);
  }

  async reverseGeocode(
    lat: number,
    lon: number,
    options: ReverseGeocodeOptions = {},
  ): Promise<ReverseGeocodeResult> {
    if (this.single) return this.single.reverseGeocode(lat, lon, options);
    if (!isValidWgs84(lat, lon)) {
      throw new RangeError(
        `Invalid WGS84 coordinates: lat=${String(lat)}, lon=${String(lon)}`,
      );
    }
    if (isWithinNzBbox(lat, lon)) {
      return this.nz!.reverseGeocode(lat, lon, options);
    }
    if (lat >= -45.5 && lat <= -7.5 && lon >= 95.5 && lon <= 168.5) {
      return this.au!.reverseGeocode(lat, lon, options);
    }
    return {
      lat,
      lon,
      matches: [],
      outOfCoverage: true,
      telemetry: {
        stage1Ms: 0,
        stage2Ms: 0,
        rangeBytes: 0,
        corridorsProbed: 0,
      },
    };
  }
}
