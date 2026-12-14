import {
  STREET_TYPE_ABBREVIATIONS,
  boundedEditDistance,
  foldText,
  normalizeRoadQuery,
} from "./query.js";
import type {
  AddressLeaf,
  CorridorResult,
  LocalityFormat,
  MatchType,
  SearchCorridorsOptions,
} from "./types.js";

const SUPPORTED_MANIFEST_VERSIONS = new Set(["3.0", "3.1", "3.2", "4.0"]);

function formatPostcode(code: number): string | undefined {
  return code > 0 && code <= 9999 ? String(code).padStart(4, "0") : undefined;
}

/**
 * Validates manifest schema version, required counts, entry sizes, and optional artifact_prefix.
 */
export function validateManifest(manifest: any): void {
  if (!manifest || typeof manifest !== "object") {
    throw new Error("Invalid NZ address manifest: expected JSON object");
  }
  if (!SUPPORTED_MANIFEST_VERSIONS.has(String(manifest.version))) {
    throw new Error(
      `Unsupported NZ address manifest version "${String(manifest.version)}"`,
    );
  }
  const requiredPositiveInts = [
    "road_names_count",
    "corridors_count",
    "suburbs_count",
    "addresses_count",
  ];
  for (const field of requiredPositiveInts) {
    const val = manifest[field];
    if (typeof val !== "number" || !Number.isInteger(val) || val <= 0) {
      throw new Error(`Invalid manifest field "${field}": ${String(val)}`);
    }
  }
  const validRoadSize =
    manifest.road_name_entry_bytes === 10 ||
    manifest.road_name_entry_bytes === 12;
  const validNumSize =
    manifest.number_entry_bytes === 8 || manifest.number_entry_bytes === 12;
  if (!validRoadSize || manifest.corridor_entry_bytes !== 16 || !validNumSize) {
    throw new Error(
      `Unexpected manifest entry sizes: road=${manifest.road_name_entry_bytes}, corridor=${manifest.corridor_entry_bytes}, number=${manifest.number_entry_bytes}`,
    );
  }
  if (manifest.artifact_prefix !== undefined) {
    if (
      typeof manifest.artifact_prefix !== "string" ||
      !/^[a-zA-Z0-9._-]+$/.test(manifest.artifact_prefix.trim())
    ) {
      throw new Error(
        `Invalid manifest artifact_prefix: "${String(manifest.artifact_prefix)}"`,
      );
    }
  }
}

/**
 * Validates that fetched binary buffers match manifest counts and expected entry sizes.
 */
export function validateBinaryBuffers(
  manifest: any,
  buffers: {
    roadNames: ArrayBuffer;
    corridors: ArrayBuffer;
    suburbs: ArrayBuffer;
    strings: ArrayBuffer;
  },
): void {
  validateManifest(manifest);
  const roadStride = manifest.road_name_entry_bytes as number;
  if (buffers.roadNames.byteLength !== manifest.road_names_count * roadStride) {
    throw new Error(
      `road_names.bin size mismatch: got ${buffers.roadNames.byteLength} bytes, expected ${manifest.road_names_count * roadStride}`,
    );
  }
  if (buffers.corridors.byteLength !== manifest.corridors_count * 16) {
    throw new Error(
      `corridors.bin size mismatch: got ${buffers.corridors.byteLength} bytes, expected ${manifest.corridors_count * 16}`,
    );
  }
  if (buffers.suburbs.byteLength !== manifest.suburbs_count * 16) {
    throw new Error(
      `suburbs.bin size mismatch: got ${buffers.suburbs.byteLength} bytes, expected ${manifest.suburbs_count * 16}`,
    );
  }
  if (buffers.strings.byteLength === 0) {
    throw new Error("strings.bin is empty");
  }
  if (manifest.files?.["strings.bin"]?.bytes !== undefined) {
    if (buffers.strings.byteLength !== manifest.files["strings.bin"].bytes) {
      throw new Error(
        `strings.bin size mismatch: got ${buffers.strings.byteLength} bytes, expected ${manifest.files["strings.bin"].bytes}`,
      );
    }
  }
}

export class BinaryIndexReader {
  private roadNamesBuf: DataView;
  private corridorsBuf: DataView;
  private suburbsBuf: DataView;
  private stringsBuf: Uint8Array;
  private manifest: any;
  readonly roadEntryBytes: number;
  readonly numberEntryBytes: number;
  readonly isV4: boolean;
  readonly country: string;
  readonly localityFormat: LocalityFormat;
  readonly geocodeTypeMap: Record<number, string>;
  private roadNameCount: number;
  private lonMin: number;
  private lonSpan: number;
  private latMin: number;
  private latSpan: number;
  private decoder = new TextDecoder("utf-8");
  private foldedRoadNamesCache: string[] | null = null;

  constructor(
    roadNames: ArrayBuffer,
    corridors: ArrayBuffer,
    suburbs: ArrayBuffer,
    strings: ArrayBuffer,
    manifest: any,
  ) {
    validateBinaryBuffers(manifest, { roadNames, corridors, suburbs, strings });
    this.roadNamesBuf = new DataView(roadNames);
    this.corridorsBuf = new DataView(corridors);
    this.suburbsBuf = new DataView(suburbs);
    this.stringsBuf = new Uint8Array(strings);
    this.manifest = manifest;
    this.roadEntryBytes = manifest.road_name_entry_bytes;
    this.numberEntryBytes = manifest.number_entry_bytes;
    this.isV4 = String(manifest.version).startsWith("4.");
    this.country = typeof manifest.country === "string" ? manifest.country : "NZ";
    this.localityFormat =
      manifest.locality_format === "suburb_state_postcode"
        ? "suburb_state_postcode"
        : "suburb_city";
    this.geocodeTypeMap = manifest.geocode_type_map || {};
    this.roadNameCount = roadNames.byteLength / this.roadEntryBytes;
    this.lonMin = typeof manifest.lon_min === "number" ? manifest.lon_min : 166.0;
    this.lonSpan = typeof manifest.lon_span === "number" ? manifest.lon_span : 13.0;
    this.latMin = typeof manifest.lat_min === "number" ? manifest.lat_min : -48.0;
    this.latSpan = typeof manifest.lat_span === "number" ? manifest.lat_span : 14.0;
  }

  private readString(offset: number): string {
    let end = offset;
    while (this.stringsBuf[end] !== 0 && end < this.stringsBuf.length) end++;
    return this.decoder.decode(this.stringsBuf.subarray(offset, end));
  }

  private getSuburb(id: number) {
    if (id === 0) {
      return {
        suburb: this.country === "AU" ? "Australia" : "New Zealand",
        cityOrTa: "",
        primaryPostcode: undefined as string | undefined,
      };
    }
    const offset = (id - 1) * 16;
    const primaryPostcodeNum = this.suburbsBuf.getUint16(offset + 2, true);
    const suburb = this.readString(this.suburbsBuf.getUint32(offset + 4, true));
    const city = this.readString(this.suburbsBuf.getUint32(offset + 8, true));
    const ta = this.readString(this.suburbsBuf.getUint32(offset + 12, true));
    return {
      suburb,
      cityOrTa: city || ta,
      primaryPostcode: formatPostcode(primaryPostcodeNum),
    };
  }

  private getRoadName(index: number) {
    const offset = index * this.roadEntryBytes;
    const nameOff = this.roadNamesBuf.getUint32(offset + 0, true);
    const nameLen = this.roadNamesBuf.getUint8(offset + 4);
    const corridorCount =
      this.roadEntryBytes === 12
        ? this.roadNamesBuf.getUint16(offset + 6, true)
        : this.roadNamesBuf.getUint8(offset + 5);
    const corridorStartIndex =
      this.roadEntryBytes === 12
        ? this.roadNamesBuf.getUint32(offset + 8, true)
        : this.roadNamesBuf.getUint32(offset + 6, true);
    const name = this.decoder.decode(
      this.stringsBuf.subarray(nameOff, nameOff + nameLen),
    );
    return {
      name,
      foldedName: foldText(name),
      corridorCount,
      corridorStartIndex,
    };
  }

  private getFoldedRoadNames(): string[] {
    if (!this.foldedRoadNamesCache) {
      const names = new Array<string>(this.roadNameCount);
      for (let i = 0; i < this.roadNameCount; i++) {
        const offset = i * this.roadEntryBytes;
        const nameOff = this.roadNamesBuf.getUint32(offset + 0, true);
        const nameLen = this.roadNamesBuf.getUint8(offset + 4);
        names[i] = foldText(
          this.decoder.decode(
            this.stringsBuf.subarray(nameOff, nameOff + nameLen),
          ),
        );
      }
      this.foldedRoadNamesCache = names;
    }
    return this.foldedRoadNamesCache;
  }

  private decodeCorridor(
    corridorIndex: number,
    roadName: string,
  ): CorridorResult {
    const cOffset = corridorIndex * 16;
    const suburbId = this.corridorsBuf.getUint16(cOffset + 0, true);
    const typeId = this.isV4
      ? this.corridorsBuf.getUint16(cOffset + 2, true)
      : this.corridorsBuf.getUint8(cOffset + 2);
    const leafCount = this.corridorsBuf.getUint16(cOffset + 4, true);
    const qLon = this.corridorsBuf.getUint16(cOffset + 6, true);
    const qLat = this.corridorsBuf.getUint16(cOffset + 8, true);
    const maxNum = this.corridorsBuf.getUint16(cOffset + 10, true);
    const leafOffset = this.corridorsBuf.getUint32(cOffset + 12, true);

    const rawCentroidLon = this.lonMin + (qLon / 65535.0) * this.lonSpan;
    const centroidLon = rawCentroidLon > 180 ? rawCentroidLon - 360 : rawCentroidLon;
    const centroidLat = this.latMin + (qLat / 65535.0) * this.latSpan;
    const meta = this.getSuburb(suburbId);
    const roadType = this.manifest.street_type_map?.[typeId] || "";

    return {
      id: corridorIndex,
      roadName,
      roadType,
      suburb: meta.suburb,
      cityOrTa: meta.cityOrTa,
      ...(meta.primaryPostcode ? { primaryPostcode: meta.primaryPostcode } : {}),
      country: this.country,
      localityFormat: this.localityFormat,
      leafCount,
      leafOffset,
      maxNum,
      centroidLon,
      centroidLat,
    };
  }

  private findFirstRoadIndex(foldedPrefix: string): number {
    let low = 0;
    let high = this.roadNameCount - 1;
    let matchIdx = -1;

    while (low <= high) {
      const mid = (low + high) >> 1;
      const { foldedName } = this.getRoadName(mid);
      if (foldedName.startsWith(foldedPrefix)) {
        matchIdx = mid;
        high = mid - 1;
      } else if (foldedName < foldedPrefix) {
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    return matchIdx;
  }

  private collectCorridorsForRoadIndices(
    roadIndices: number[],
    extraTokens: string[],
    minMaxNum?: number,
  ): CorridorResult[] {
    const results: CorridorResult[] = [];
    const normalizedExtra = extraTokens.map((t) => {
      const f = foldText(t);
      return { raw: f, expanded: STREET_TYPE_ABBREVIATIONS[f] || f };
    });

    for (const idx of roadIndices) {
      const road = this.getRoadName(idx);
      for (let c = 0; c < road.corridorCount; c++) {
        const corridorIndex = road.corridorStartIndex + c;
        const cOffset = corridorIndex * 16;
        const maxNum = this.corridorsBuf.getUint16(cOffset + 10, true);

        if (minMaxNum && maxNum > 0 && maxNum < minMaxNum) {
          continue;
        }

        const corridor = this.decodeCorridor(corridorIndex, road.name);

        if (normalizedExtra.length > 0) {
          const haystack = foldText(
            `${corridor.roadName} ${corridor.roadType} ${corridor.suburb} ${corridor.cityOrTa} ${corridor.primaryPostcode || ""}`,
          );
          const allMatch = normalizedExtra.every(
            (tok) =>
              haystack.includes(tok.raw) || haystack.includes(tok.expanded),
          );
          if (!allMatch) continue;
        }

        results.push(corridor);
      }
    }

    return results;
  }

  private collectCorridorsByPrefix(
    foldedPrefix: string,
    matchIdx: number,
    extraTokens: string[],
    minMaxNum?: number,
    exactRoadMatchOnly = false,
  ): CorridorResult[] {
    const roadIndices: number[] = [];
    for (let i = matchIdx; i < this.roadNameCount; i++) {
      const road = this.getRoadName(i);
      if (!road.foldedName.startsWith(foldedPrefix)) break;
      if (exactRoadMatchOnly && road.foldedName !== foldedPrefix) continue;
      roadIndices.push(i);
    }
    return this.collectCorridorsForRoadIndices(
      roadIndices,
      extraTokens,
      minMaxNum,
    );
  }

  /**
   * Typo & mid-string fallback over the 32k road names.
   * Only invoked when exact O(log N) prefix search returns 0 corridors.
   */
  private fuzzySearchRoads(
    tokens: string[],
    maxResults: number,
    minMaxNum?: number,
  ): CorridorResult[] {
    const names = this.getFoldedRoadNames();
    const target = tokens[0];
    if (!target || target.length < 3) return [];

    const maxDist = target.length >= 7 ? 2 : target.length >= 4 ? 1 : 0;
    const extraTokens = tokens.slice(1);
    const scoredRoadIndices: Array<{ idx: number; score: number }> = [];

    for (let i = 0; i < names.length; i++) {
      const name = names[i];

      // 1. Mid-string word/substring match (e.g. "eden" -> "mount eden")
      const subPos = name.indexOf(target);
      if (subPos > 0) {
        const wordBoundaryBonus = name[subPos - 1] === " " ? 0 : 0.5;
        scoredRoadIndices.push({ idx: i, score: 1 + wordBoundaryBonus });
        continue;
      }

      // 2. Typo tolerance on full road name or first word (e.g. "cabble" -> "cable")
      if (maxDist > 0) {
        const firstWord = name.includes(" ")
          ? name.slice(0, name.indexOf(" "))
          : name;
        const d1 = boundedEditDistance(target, firstWord, maxDist);
        if (d1 <= maxDist) {
          scoredRoadIndices.push({ idx: i, score: d1 });
          continue;
        }
        if (name !== firstWord) {
          const d2 = boundedEditDistance(target, name, maxDist);
          if (d2 <= maxDist) {
            scoredRoadIndices.push({ idx: i, score: d2 + 0.25 });
          }
        }
      }
    }

    if (scoredRoadIndices.length === 0) return [];
    scoredRoadIndices.sort((a, b) => a.score - b.score);

    const topIndices = scoredRoadIndices.slice(0, 40).map((s) => s.idx);
    const scoreByRoadName = new Map<string, number>();
    for (const s of scoredRoadIndices.slice(0, 40)) {
      scoreByRoadName.set(names[s.idx], s.score);
    }

    const candidates = this.collectCorridorsForRoadIndices(
      topIndices,
      extraTokens,
      minMaxNum,
    );

    return candidates
      .sort((a, b) => {
        const sa = scoreByRoadName.get(foldText(a.roadName)) ?? 99;
        const sb = scoreByRoadName.get(foldText(b.roadName)) ?? 99;
        if (sa !== sb) return sa - sb;
        return b.leafCount - a.leafCount;
      })
      .slice(0, maxResults);
  }

  searchRoads(
    query: string,
    maxResultsOrOptions: number | SearchCorridorsOptions = 10,
  ): CorridorResult[] {
    return this.searchRoadsWithMeta(query, maxResultsOrOptions).corridors;
  }

  searchRoadsWithMeta(
    query: string,
    maxResultsOrOptions: number | SearchCorridorsOptions = 10,
  ): { corridors: CorridorResult[]; matchType: MatchType } {
    const maxResults =
      typeof maxResultsOrOptions === "number"
        ? maxResultsOrOptions
        : (maxResultsOrOptions.maxResults ?? 10);
    const minMaxNum =
      typeof maxResultsOrOptions === "number"
        ? undefined
        : maxResultsOrOptions.minMaxNum;
    const fuzzyFallback =
      typeof maxResultsOrOptions === "number"
        ? true
        : (maxResultsOrOptions.fuzzyFallback ?? true);

    const rawFolded = foldText(query.replace(/,/g, " ").replace(/\s+/g, " "));
    const cleaned = normalizeRoadQuery(query);
    if (cleaned.length < 2) return { corridors: [], matchType: "none" };

    const wasNormalized = cleaned !== rawFolded;
    const tokens = cleaned.split(" ").filter(Boolean);
    const isStateHighwayQuery =
      tokens.includes("state") && tokens.includes("highway");
    let results: CorridorResult[] = [];
    let matchedRoadPrefix = "";

    // Try longest token prefix first so multi-word road names ("Mount Eden", "Te Atatu")
    // match directly, then fall back to shorter prefixes with remaining tokens as locality/type filters.
    for (let split = tokens.length; split >= 1; split--) {
      const roadPrefix = tokens.slice(0, split).join(" ");
      if (roadPrefix.length < 2 && !(isStateHighwayQuery && split === 1)) {
        continue;
      }

      const matchIdx = this.findFirstRoadIndex(roadPrefix);
      if (matchIdx === -1) continue;

      const extraTokens = tokens.slice(split);
      const candidates = this.collectCorridorsByPrefix(
        roadPrefix,
        matchIdx,
        extraTokens,
        minMaxNum,
        isStateHighwayQuery && split === 1,
      );

      if (candidates.length > 0) {
        results = candidates;
        matchedRoadPrefix = roadPrefix;
        break;
      }
    }

    // Fallback to typo & mid-string search if prefix search found nothing
    if (results.length === 0 && fuzzyFallback) {
      const fuzzy = this.fuzzySearchRoads(tokens, maxResults, minMaxNum);
      return {
        corridors: fuzzy,
        matchType: fuzzy.length > 0 ? "fuzzy" : "none",
      };
    }

    if (results.length === 0) {
      return { corridors: [], matchType: "none" };
    }

    const sorted = results
      .sort((a, b) => {
        const aExact = foldText(a.roadName) === matchedRoadPrefix ? 1 : 0;
        const bExact = foldText(b.roadName) === matchedRoadPrefix ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;
        return b.leafCount - a.leafCount;
      })
      .slice(0, maxResults);

    const topIsExactRoadName =
      foldText(sorted[0].roadName) === matchedRoadPrefix;

    return {
      corridors: sorted,
      matchType: !topIsExactRoadName
        ? "prefix"
        : wasNormalized
          ? "normalized"
          : "exact",
    };
  }

  /**
   * Finds the nearest street corridors to a WGS84 (lat, lon) coordinate
   * by scanning corridor centroids in corridors.bin (~1 ms for all 81,103 corridors).
   */
  findNearestCorridors(
    lat: number,
    lon: number,
    maxCorridors = 6,
  ): CorridorResult[] {
    const queryLon = lon < 0 ? lon + 360 : lon;
    const cosLat = Math.cos((lat * Math.PI) / 180);
    const top: Array<{
      distSq: number;
      corridorIndex: number;
      roadIndex: number;
    }> = [];
    let worstDistSq = Infinity;

    for (let r = 0; r < this.roadNameCount; r++) {
      const rOff = r * this.roadEntryBytes;
      const corridorCount =
        this.roadEntryBytes === 12
          ? this.roadNamesBuf.getUint16(rOff + 6, true)
          : this.roadNamesBuf.getUint8(rOff + 5);
      const corridorStartIndex =
        this.roadEntryBytes === 12
          ? this.roadNamesBuf.getUint32(rOff + 8, true)
          : this.roadNamesBuf.getUint32(rOff + 6, true);

      for (let c = 0; c < corridorCount; c++) {
        const corridorIndex = corridorStartIndex + c;
        const cOffset = corridorIndex * 16;
        const leafCount = this.corridorsBuf.getUint16(cOffset + 4, true);
        if (leafCount === 0) continue;

        const qLon = this.corridorsBuf.getUint16(cOffset + 6, true);
        const qLat = this.corridorsBuf.getUint16(cOffset + 8, true);
        const cLon = this.lonMin + (qLon / 65535.0) * this.lonSpan;
        const cLat = this.latMin + (qLat / 65535.0) * this.latSpan;

        const dLat = cLat - lat;
        const dLon = (cLon - queryLon) * cosLat;
        const distSq = dLat * dLat + dLon * dLon;

        if (top.length < maxCorridors || distSq < worstDistSq) {
          top.push({ distSq, corridorIndex, roadIndex: r });
          top.sort((a, b) => a.distSq - b.distSq);
          if (top.length > maxCorridors) top.pop();
          worstDistSq = top[top.length - 1].distSq;
        }
      }
    }

    return top.map((entry) => {
      const road = this.getRoadName(entry.roadIndex);
      return this.decodeCorridor(entry.corridorIndex, road.name);
    });
  }

  unpackLeaves(
    buffer: ArrayBuffer | Uint8Array,
    corridor: { centroidLon: number; centroidLat: number; leafCount: number },
  ): AddressLeaf[] {
    return BinaryIndexReader.unpackLeaves(
      buffer,
      corridor,
      this.numberEntryBytes,
      this.geocodeTypeMap,
    );
  }

  static unpackLeaves(
    buffer: ArrayBuffer | Uint8Array,
    corridor: { centroidLon: number; centroidLat: number; leafCount: number },
    entryBytes = 8,
    geocodeTypeMap?: Record<number, string>,
  ): AddressLeaf[] {
    const view =
      buffer instanceof DataView
        ? buffer
        : buffer instanceof Uint8Array
          ? new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
          : new DataView(buffer);

    const leaves: AddressLeaf[] = [];
    const count = corridor.leafCount;

    for (let i = 0; i < count; i++) {
      const off = i * entryBytes;
      let num: number;
      let unit: number;
      let suffixCode: number;
      let postcodeNum = 0;
      let geocodeMeta = 0;
      let dx: number;
      let dy: number;

      if (entryBytes === 12) {
        num = view.getUint16(off + 0, true);
        unit = view.getUint16(off + 2, true);
        postcodeNum = view.getUint16(off + 4, true);
        suffixCode = view.getUint8(off + 6);
        geocodeMeta = view.getUint8(off + 7);
        dx = view.getInt16(off + 8, true);
        dy = view.getInt16(off + 10, true);
      } else {
        num = view.getUint16(off + 0, true);
        suffixCode = view.getUint8(off + 2);
        unit = view.getUint8(off + 3);
        dx = view.getInt16(off + 4, true);
        dy = view.getInt16(off + 6, true);
      }

      const suffix = suffixCode > 0 ? String.fromCharCode(suffixCode) : "";
      const label = `${unit > 0 ? unit + "/" : ""}${num}${suffix}`;

      const rawLon = corridor.centroidLon + dx * 0.00001;
      const wrappedLon = rawLon > 180 ? rawLon - 360 : rawLon < -180 ? rawLon + 360 : rawLon;

      const postcode = formatPostcode(postcodeNum);
      const geocodeTypeCode = geocodeMeta & 0x1f;
      const geocodeReliability = (geocodeMeta >> 5) & 0x07;
      const geocodeType =
        geocodeTypeCode > 0
          ? geocodeTypeMap?.[geocodeTypeCode] || String(geocodeTypeCode)
          : undefined;

      leaves.push({
        label,
        unit,
        num,
        suffix,
        ...(postcode ? { postcode } : {}),
        ...(geocodeType ? { geocodeType } : {}),
        ...(geocodeReliability > 0 ? { geocodeReliability } : {}),
        lon: Number(wrappedLon.toFixed(6)),
        lat: Number((corridor.centroidLat + dy * 0.00001).toFixed(6)),
      });
    }

    return leaves;
  }
}
