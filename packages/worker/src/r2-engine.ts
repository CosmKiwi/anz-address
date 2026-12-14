import {
  BinaryIndexReader,
  haversineMeters,
  isValidWgs84,
  isWithinNzBbox,
  matchLeaves,
  parseAddressQuery,
  resolveAddress,
  validateManifest,
  type AddressLeaf,
  type CorridorResult,
  type MatchType,
  type NumberMatchType,
  type ParsedAddressQuery,
  type ResolvedAddress,
  type ReverseGeocodeMatch,
} from "@cosmkiwi/nz-address";
import type { R2Bucket } from "./env.js";
import { isWithinDatasetBbox, type DatasetBbox } from "./datasets.js";

export const DEFAULT_MANIFEST_TTL_MS = 5 * 60 * 1000;

export interface IsolateIndexState {
  prefix: string;
  artifactPrefix: string;
  reader: BinaryIndexReader;
  manifest: Record<string, unknown>;
  checkedAt: number;
}

// Persists across warm Cloudflare Worker requests in the same isolate, keyed by R2 prefix
// (e.g. "v1" for NZ ~2 MB, "au/v1" for AU ~11.2 MB) so each country lazy-loads independently.
const isolateCaches = new Map<string, IsolateIndexState>();
const initPromises = new Map<string, Promise<IsolateIndexState>>();

export interface EdgeSearchResponse {
  query: string;
  parsed: ParsedAddressQuery;
  /** Active LINZ dataset version from manifest.json (e.g. "2026-12-14-LINZ"). */
  datasetVersion?: string;
  /** Authoritative boolean: true ONLY when road is exact/normalized AND requested house/unit number matched verbatim. */
  exactMatch: boolean;
  roadMatchType: MatchType;
  numberMatchType: NumberMatchType;
  corridors: CorridorResult[];
  addresses: ResolvedAddress[];
  isNearestFallback: boolean;
  telemetry: {
    coldStart: boolean;
    initMs: number;
    stage1Ms: number;
    stage2Ms: number;
    r2RangeBytes: number;
    corridorsScanned: number;
  };
}

function resolveArtifactPrefix(
  rootPrefix: string,
  manifest: Record<string, unknown>,
): string {
  const subPrefix =
    typeof manifest.artifact_prefix === "string" &&
    manifest.artifact_prefix.trim()
      ? manifest.artifact_prefix.trim().replace(/^\/|\/$/g, "")
      : "";
  if (!subPrefix) return rootPrefix;
  return rootPrefix ? `${rootPrefix}/${subPrefix}` : subPrefix;
}

export async function getIsolateIndex(
  bucket: R2Bucket,
  prefix: string,
  ttlMs = DEFAULT_MANIFEST_TTL_MS,
): Promise<{ state: IsolateIndexState; coldStart: boolean; initMs: number }> {
  const now = Date.now();
  const cached = isolateCaches.get(prefix);
  if (cached && now - cached.checkedAt < ttlMs) {
    return { state: cached, coldStart: false, initMs: 0 };
  }

  const t0 = performance.now();
  const hadCache = cached !== undefined;

  let pending = initPromises.get(prefix);
  if (!pending) {
    pending = (async () => {
      const rootKey = (name: string) => (prefix ? `${prefix}/${name}` : name);
      const manObj = await bucket.get(rootKey("manifest.json"));
      if (!manObj) {
        throw new Error(
          `Missing manifest.json in R2 under prefix "${prefix}"`,
        );
      }
      const manifest = await manObj.json<Record<string, unknown>>();
      validateManifest(manifest);

      const artifactPrefix = resolveArtifactPrefix(prefix, manifest);

      // If manifest still points to the same immutable snapshot, refresh TTL without re-reading .bin files
      const current = isolateCaches.get(prefix);
      if (current && current.artifactPrefix === artifactPrefix) {
        const refreshed = { ...current, manifest, checkedAt: Date.now() };
        isolateCaches.set(prefix, refreshed);
        return refreshed;
      }

      const binKey = (name: string) =>
        artifactPrefix ? `${artifactPrefix}/${name}` : name;

      const [roadObj, corrObj, subObj, strObj] = await Promise.all([
        bucket.get(binKey("road_names.bin")),
        bucket.get(binKey("corridors.bin")),
        bucket.get(binKey("suburbs.bin")),
        bucket.get(binKey("strings.bin")),
      ]);

      if (!roadObj || !corrObj || !subObj || !strObj) {
        throw new Error(
          `Missing address binary artifacts in R2 under prefix "${artifactPrefix}"`,
        );
      }

      const [roadNames, corridors, suburbs, strings] = await Promise.all([
        roadObj.arrayBuffer(),
        corrObj.arrayBuffer(),
        subObj.arrayBuffer(),
        strObj.arrayBuffer(),
      ]);

      // Construct brand-new immutable snapshot; in-flight requests keep their previous reference
      const state: IsolateIndexState = {
        prefix,
        artifactPrefix,
        reader: new BinaryIndexReader(
          roadNames,
          corridors,
          suburbs,
          strings,
          manifest,
        ),
        manifest,
        checkedAt: Date.now(),
      };
      isolateCaches.set(prefix, state);
      return state;
    })().finally(() => {
      initPromises.delete(prefix);
    });
    initPromises.set(prefix, pending);
  }

  const state = await pending;
  return {
    state,
    coldStart: !hadCache,
    initMs: performance.now() - t0,
  };
}

export async function readCorridorLeavesFromR2(
  bucket: R2Bucket,
  prefix: string,
  corridor: CorridorResult,
  reader?: BinaryIndexReader,
): Promise<{ leaves: AddressLeaf[]; byteLength: number; durationMs: number }> {
  const t0 = performance.now();
  const entryBytes = reader?.numberEntryBytes ?? 8;
  const byteLength = corridor.leafCount * entryBytes;
  if (byteLength === 0) {
    return { leaves: [], byteLength: 0, durationMs: 0 };
  }

  const key = prefix ? `${prefix}/numbers.bin` : "numbers.bin";
  const obj = await bucket.get(key, {
    range: { offset: corridor.leafOffset, length: byteLength },
  });

  if (!obj) {
    throw new Error(`Missing numbers.bin in R2 at "${key}"`);
  }

  const buf = await obj.arrayBuffer();
  if (buf.byteLength !== byteLength) {
    throw new Error(
      `Truncated R2 range read for "${key}": expected ${byteLength} bytes, got ${buf.byteLength}`,
    );
  }
  const leaves = reader
    ? reader.unpackLeaves(buf, corridor)
    : BinaryIndexReader.unpackLeaves(buf, corridor);
  return {
    leaves,
    byteLength: buf.byteLength,
    durationMs: performance.now() - t0,
  };
}

export async function edgeSearch(
  bucket: R2Bucket,
  prefix: string,
  query: string,
  limit = 8,
  ttlMs = DEFAULT_MANIFEST_TTL_MS,
): Promise<EdgeSearchResponse> {
  // Pin this entire request to one immutable IsolateIndexState snapshot
  const { state, coldStart, initMs } = await getIsolateIndex(
    bucket,
    prefix,
    ttlMs,
  );

  const t1 = performance.now();
  const parsed = parseAddressQuery(query);
  const stage1Limit = parsed.numberPart ? Math.max(limit, 16) : limit;
  const meta =
    parsed.roadQuery.length >= 2
      ? state.reader.searchRoadsWithMeta(parsed.roadQuery, {
          maxResults: stage1Limit,
          minMaxNum: parsed.numberPart?.num,
        })
      : { corridors: [] as CorridorResult[], matchType: "none" as MatchType };
  const corridors = meta.corridors;
  const roadMatchType = meta.matchType;
  const stage1Ms = performance.now() - t1;

  let stage2Ms = 0;
  let r2RangeBytes = 0;
  let isNearestFallback = false;
  let numberMatchType: NumberMatchType = "none";
  const exactAddresses: ResolvedAddress[] = [];
  const sameNumAddresses: ResolvedAddress[] = [];
  const prefixAddresses: ResolvedAddress[] = [];
  let addresses: ResolvedAddress[] = [];

  if (parsed.numberPart && corridors.length > 0) {
    const toProbe = corridors.slice(0, Math.min(stage1Limit, 16));
    const t2 = performance.now();
    const slices = await Promise.all(
      toProbe.map(async (corridor) => ({
        corridor,
        slice: await readCorridorLeavesFromR2(
          bucket,
          state.artifactPrefix,
          corridor,
          state.reader,
        ),
      })),
    );
    stage2Ms = performance.now() - t2;

    for (const { corridor, slice } of slices) {
      r2RangeBytes += slice.byteLength;
      const matched = matchLeaves(slice.leaves, parsed.numberPart, limit);
      if (matched.isNearestFallback) continue;

      for (const leaf of matched.matches) {
        if (matched.exact && leaf.label === matched.exact.label) {
          exactAddresses.push(resolveAddress(corridor, leaf));
        } else if (leaf.num === parsed.numberPart.num) {
          sameNumAddresses.push(resolveAddress(corridor, leaf));
        } else {
          prefixAddresses.push(resolveAddress(corridor, leaf));
        }
      }
    }

    if (exactAddresses.length > 0) {
      numberMatchType = "exact";
      addresses = [...exactAddresses, ...sameNumAddresses, ...prefixAddresses];
    } else if (sameNumAddresses.length > 0 || prefixAddresses.length > 0) {
      numberMatchType = "prefix";
      addresses = [...sameNumAddresses, ...prefixAddresses];
    } else if (slices.length > 0) {
      const top = slices[0];
      const nearest = matchLeaves(top.slice.leaves, parsed.numberPart, 5);
      if (nearest.matches.length > 0) {
        numberMatchType = "nearest";
        isNearestFallback = nearest.isNearestFallback;
        addresses = nearest.matches.map((leaf) =>
          resolveAddress(top.corridor, leaf),
        );
      }
    }
  }

  const exactMatch =
    (roadMatchType === "exact" || roadMatchType === "normalized") &&
    numberMatchType === "exact" &&
    exactAddresses.length === 1;

  return {
    query,
    parsed,
    ...(typeof state.manifest.data_version === "string"
      ? { datasetVersion: state.manifest.data_version }
      : {}),
    exactMatch,
    roadMatchType,
    numberMatchType,
    corridors: corridors.slice(0, limit),
    addresses: addresses.slice(0, limit),
    isNearestFallback,
    telemetry: {
      coldStart,
      initMs: Number(initMs.toFixed(2)),
      stage1Ms: Number(stage1Ms.toFixed(2)),
      stage2Ms: Number(stage2Ms.toFixed(2)),
      r2RangeBytes,
      corridorsScanned: corridors.length,
    },
  };
}

export function resetIsolateCache() {
  isolateCaches.clear();
  initPromises.clear();
}

export interface EdgeReverseGeocodeResponse {
  lat: number;
  lon: number;
  matches: ReverseGeocodeMatch[];
  outOfCoverage?: boolean;
  telemetry: {
    coldStart: boolean;
    initMs: number;
    stage1Ms: number;
    stage2Ms: number;
    r2RangeBytes: number;
    corridorsProbed: number;
  };
}

export async function edgeReverseGeocode(
  bucket: R2Bucket,
  prefix: string,
  lat: number,
  lon: number,
  limit = 5,
  probeCorridors = 5,
  maxDistanceMeters = 5000,
  ttlMs = DEFAULT_MANIFEST_TTL_MS,
  bbox?: DatasetBbox,
): Promise<EdgeReverseGeocodeResponse> {
  if (!isValidWgs84(lat, lon)) {
    throw new RangeError(
      `Invalid WGS84 coordinates: lat=${String(lat)}, lon=${String(lon)}`,
    );
  }

  // Short-circuit obviously out-of-region coordinates with 0 R2 reads
  const inBounds = bbox
    ? isWithinDatasetBbox(lat, lon, bbox)
    : isWithinNzBbox(lat, lon);
  if (!inBounds) {
    return {
      lat,
      lon,
      matches: [],
      outOfCoverage: true,
      telemetry: {
        coldStart: false,
        initMs: 0,
        stage1Ms: 0,
        stage2Ms: 0,
        r2RangeBytes: 0,
        corridorsProbed: 0,
      },
    };
  }

  const { state, coldStart, initMs } = await getIsolateIndex(
    bucket,
    prefix,
    ttlMs,
  );

  const t1 = performance.now();
  const nearestCorridors = state.reader.findNearestCorridors(
    lat,
    lon,
    probeCorridors,
  );
  const stage1Ms = performance.now() - t1;

  const t2 = performance.now();
  const slices = await Promise.all(
    nearestCorridors.map(async (corridor) => ({
      corridor,
      slice: await readCorridorLeavesFromR2(
        bucket,
        state.artifactPrefix,
        corridor,
        state.reader,
      ),
    })),
  );
  const stage2Ms = performance.now() - t2;

  let r2RangeBytes = 0;
  const candidates: ReverseGeocodeMatch[] = [];
  for (const { corridor, slice } of slices) {
    r2RangeBytes += slice.byteLength;
    for (const leaf of slice.leaves) {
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
    matches: candidates.slice(0, limit),
    telemetry: {
      coldStart,
      initMs: Number(initMs.toFixed(2)),
      stage1Ms: Number(stage1Ms.toFixed(2)),
      stage2Ms: Number(stage2Ms.toFixed(2)),
      r2RangeBytes,
      corridorsProbed: nearestCorridors.length,
    },
  };
}
