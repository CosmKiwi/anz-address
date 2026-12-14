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
  AddressLeaf,
  CorridorResult,
  DatasetMetadata,
  LoadNumbersResult,
  NZAddressOptions,
  ReverseGeocodeMatch,
  ReverseGeocodeOptions,
  ReverseGeocodeResult,
  SearchCorridorsOptions,
  SmartSearchResult,
} from "./types.js";

const DEFAULT_CDN = "https://cosm.kiwi/nz-address/data";

export class NZAddressSearch {
  private cdnUrl: string;
  private artifactBaseUrl: string;
  private reader: BinaryIndexReader | null = null;
  private manifestData: Record<string, unknown> | null = null;
  private preloadedNumbers: ArrayBuffer | null = null;
  private initPromise: Promise<void> | null = null;
  private leafCache = new Map<number, AddressLeaf[]>();

  constructor(options: NZAddressOptions = {}) {
    this.cdnUrl = (options.cdnUrl || DEFAULT_CDN).replace(/\/$/, "");
    this.artifactBaseUrl = this.cdnUrl;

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
      // Fetch manifest first so all binary files and subsequent Range requests
      // pin to the exact same immutable artifact_prefix (atomic monthly swaps).
      const manifestRes = await fetch(`${this.cdnUrl}/manifest.json`);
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
        fetch(`${this.artifactBaseUrl}/road_names.bin`).then((r) => {
          if (!r.ok) throw new Error(`Failed to fetch road_names.bin: ${r.status}`);
          return r.arrayBuffer();
        }),
        fetch(`${this.artifactBaseUrl}/corridors.bin`).then((r) => {
          if (!r.ok) throw new Error(`Failed to fetch corridors.bin: ${r.status}`);
          return r.arrayBuffer();
        }),
        fetch(`${this.artifactBaseUrl}/suburbs.bin`).then((r) => {
          if (!r.ok) throw new Error(`Failed to fetch suburbs.bin: ${r.status}`);
          return r.arrayBuffer();
        }),
        fetch(`${this.artifactBaseUrl}/strings.bin`).then((r) => {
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
