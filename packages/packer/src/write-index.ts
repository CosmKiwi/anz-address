import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  GEOCODE_TYPE_MAP,
  foldSearchKey,
  toTitleCase,
  type CanonicalAddressColumns,
  type CountryProfile,
} from "./schema.js";

interface SuburbMeta {
  id: number;
  suburb: string;
  cityOrState: string;
  ta: string;
  primaryPostcode: number;
}

interface RowRun {
  start: number;
  end: number;
}

interface CorridorRecord {
  suburbId: number;
  typeId: number;
  count: number;
  runs: RowRun[];
}

interface RoadGroup {
  searchKey: string;
  displayName: string;
  corridors: CorridorRecord[];
}

export interface WriteIndexOptions {
  dataVersion?: string;
  artifactPrefix?: string;
  parquetMeta?: {
    file: string;
    bytes: number;
    sha256: string;
  };
}

/**
 * Country-agnostic v4.0 binary serializer.
 *
 * Emits:
 *   - road_names.bin (12 B/record, corridorCount: u16)
 *   - corridors.bin  (16 B/record, typeId: u16, maxNum: u16)
 *   - suburbs.bin    (16 B/record, primaryPostcode: u16 Stage 1 hint)
 *   - numbers.bin    (12 B/record, num: u16, unit: u16, postcode: u16, suffix: u8, geocodeMeta: u8, dx: i16, dy: i16)
 *   - strings.bin    (deduplicated null-terminated UTF-8 pool)
 *   - manifest.json  (v4.0 with per-file SHA-256 & byte lengths)
 *   - attribution file (LINZ_ATTRIBUTION.txt / GNAF_ATTRIBUTION.txt)
 */
export function writeBinaryIndex(
  cols: CanonicalAddressColumns,
  outDir: string,
  profile: CountryProfile,
  options: WriteIndexOptions = {},
) {
  fs.mkdirSync(outDir, { recursive: true });

  const {
    roadName: colRoadName,
    roadType: colRoadNameType,
    roadSuffix: colRoadNameSuffix,
    suburb: colSuburb,
    cityOrState: colCityOrState,
    ta: colTa,
    sfx: colSfx,
    lon: lonArr,
    lat: latArr,
    num: numArr,
    unit: unitArr,
    postcode: postcodeArr,
    geocodeMeta: geocodeMetaArr,
  } = cols;
  const rowCount = lonArr.length;

  // 1. Intern strings & track unique road types (u16, up to 65,535 combos)
  const stringMap = new Map<string, number>();
  const stringPoolBuffers: Buffer[] = [];
  let currentStringOffset = 0;

  function internString(str: string): number {
    const s = str.trim();
    if (stringMap.has(s)) return stringMap.get(s)!;
    const buf = Buffer.from(s + "\0", "utf8");
    stringPoolBuffers.push(buf);
    const offset = currentStringOffset;
    stringMap.set(s, offset);
    currentStringOffset += buf.length;
    return offset;
  }

  const roadTypeMap = new Map<string, number>();
  let nextTypeId = 1;

  function getRoadTypeId(rawType: string, rawSuffix: string): number {
    const t = [toTitleCase(rawType), toTitleCase(rawSuffix)]
      .filter(Boolean)
      .join(" ");
    if (!t) return 0;
    if (!roadTypeMap.has(t)) {
      if (nextTypeId > 65535) {
        throw new Error(
          `Road type dictionary overflow (>65535 unique road_name_type + road_name_suffix combinations): "${t}"`,
        );
      }
      roadTypeMap.set(t, nextTypeId++);
    }
    return roadTypeMap.get(t)!;
  }

  // 2. Suburbs lookup (u16 id, optional primaryPostcode hint without splitting corridors)
  const suburbMap = new Map<string, SuburbMeta>();
  let nextSuburbId = 1;
  const foldCache = new Map<string, string>();

  // 3. Single linear pass over pre-sorted runs
  const roadMap = new Map<string, RoadGroup>();

  let runStart = 0;
  while (runStart < rowCount) {
    let runEnd = runStart + 1;
    while (
      runEnd < rowCount &&
      colRoadName.equals(runEnd, runStart) &&
      colSuburb.equals(runEnd, runStart) &&
      colCityOrState.equals(runEnd, runStart) &&
      colTa.equals(runEnd, runStart) &&
      colRoadNameType.equals(runEnd, runStart) &&
      colRoadNameSuffix.equals(runEnd, runStart)
    ) {
      runEnd++;
    }

    const rawRoadName = colRoadName.getOrEmpty(runStart);
    const displayRoadName =
      profile.country === "AU" ? toTitleCase(rawRoadName) : rawRoadName;
    let searchKey = foldCache.get(rawRoadName);
    if (searchKey === undefined) {
      searchKey = foldSearchKey(rawRoadName);
      foldCache.set(rawRoadName, searchKey);
    }

    if (searchKey) {
      const rawSuburbStr = colSuburb.getOrEmpty(runStart);
      const suburbStr =
        profile.country === "AU" ? toTitleCase(rawSuburbStr) : rawSuburbStr;
      const cityStr = colCityOrState.getOrEmpty(runStart);
      const taStr = colTa.getOrEmpty(runStart);
      const subKey = `${rawSuburbStr}:${cityStr}:${taStr}`.toLowerCase();

      let subMeta = suburbMap.get(subKey);
      if (!subMeta) {
        if (nextSuburbId > 65535) {
          throw new Error(
            `Suburb table overflow (>65535 unique localities): "${subKey}"`,
          );
        }
        subMeta = {
          id: nextSuburbId++,
          suburb: suburbStr,
          cityOrState: cityStr,
          ta: taStr,
          primaryPostcode: postcodeArr[runStart] || 0,
        };
        suburbMap.set(subKey, subMeta);
      } else if (subMeta.primaryPostcode === 0 && postcodeArr[runStart] > 0) {
        subMeta.primaryPostcode = postcodeArr[runStart];
      }

      const typeId = getRoadTypeId(
        colRoadNameType.getOrEmpty(runStart),
        colRoadNameSuffix.getOrEmpty(runStart),
      );

      let road = roadMap.get(searchKey);
      if (!road) {
        road = { searchKey, displayName: displayRoadName, corridors: [] };
        roadMap.set(searchKey, road);
      } else if (
        displayRoadName !== road.displayName &&
        displayRoadName.normalize("NFC") !== displayRoadName.normalize("NFD") &&
        road.displayName.normalize("NFC") === road.displayName.normalize("NFD")
      ) {
        road.displayName = displayRoadName;
      }

      let corridor = road.corridors.find(
        (c) => c.suburbId === subMeta.id && c.typeId === typeId,
      );
      if (!corridor) {
        corridor = { suburbId: subMeta.id, typeId, count: 0, runs: [] };
        road.corridors.push(corridor);
      }

      corridor.runs.push({ start: runStart, end: runEnd });
      corridor.count += runEnd - runStart;
    }

    runStart = runEnd;
  }

  // Sort strictly by UTF-16 code-unit order on folded ASCII keys to match reader binary search (<)
  const sortedRoadNames = Array.from(roadMap.values()).sort((a, b) =>
    a.searchKey < b.searchKey ? -1 : a.searchKey > b.searchKey ? 1 : 0,
  );

  let totalCorridors = 0;
  let totalAddresses = 0;
  for (const r of sortedRoadNames) {
    totalCorridors += r.corridors.length;
    for (const c of r.corridors) totalAddresses += Math.min(c.count, 65535);
  }

  console.log(
    `✅ Extracted ${sortedRoadNames.length.toLocaleString()} unique road names.`,
  );
  console.log(
    `✅ Extracted ${totalCorridors.toLocaleString()} unique neighborhood corridors.`,
  );
  console.log(
    `✅ Extracted ${suburbMap.size.toLocaleString()} unique localities.`,
  );

  // 4. Emit suburbs.bin (16 bytes per entry, sorted by id)
  const SUBURB_ENTRY_SIZE = 16;
  const suburbsBuf = Buffer.alloc(suburbMap.size * SUBURB_ENTRY_SIZE);
  const sortedSuburbs = Array.from(suburbMap.values()).sort(
    (a, b) => a.id - b.id,
  );

  let subBufOffset = 0;
  for (const s of sortedSuburbs) {
    const sOff = internString(s.suburb);
    const cOff = internString(s.cityOrState);
    const tOff = internString(s.ta);

    suburbsBuf.writeUInt16LE(s.id, subBufOffset + 0);
    suburbsBuf.writeUInt16LE(s.primaryPostcode, subBufOffset + 2);
    suburbsBuf.writeUInt32LE(sOff, subBufOffset + 4);
    suburbsBuf.writeUInt32LE(cOff, subBufOffset + 8);
    suburbsBuf.writeUInt32LE(tOff, subBufOffset + 12);
    subBufOffset += SUBURB_ENTRY_SIZE;
  }

  // 5. Emit v4.0 road_names.bin (12 B), corridors.bin (16 B), numbers.bin (12 B)
  const ROAD_NAME_ENTRY_SIZE = 12;
  const CORRIDOR_ENTRY_SIZE = 16;
  const NUMBER_ENTRY_SIZE = 12;

  const roadNamesBuf = Buffer.alloc(
    sortedRoadNames.length * ROAD_NAME_ENTRY_SIZE,
  );
  const corridorsBuf = Buffer.alloc(totalCorridors * CORRIDOR_ENTRY_SIZE);
  const numbersBuf = Buffer.alloc(totalAddresses * NUMBER_ENTRY_SIZE);

  let roadNamesOffset = 0;
  let corridorsOffset = 0;
  let numbersOffset = 0;
  let corridorIndexCounter = 0;

  const { lonMin, lonSpan, latMin, latSpan } = profile;

  const writeLeaf = (
    idx: number,
    decodedCentroidLon: number,
    decodedCentroidLat: number,
  ) => {
    const dx = Math.max(
      -32768,
      Math.min(32767, Math.round((lonArr[idx] - decodedCentroidLon) / 0.00001)),
    );
    const dy = Math.max(
      -32768,
      Math.min(32767, Math.round((latArr[idx] - decodedCentroidLat) / 0.00001)),
    );
    const sfx = colSfx.byteAt(idx);
    numbersBuf.writeUInt16LE(numArr[idx], numbersOffset + 0);
    numbersBuf.writeUInt16LE(unitArr[idx], numbersOffset + 2);
    numbersBuf.writeUInt16LE(postcodeArr[idx], numbersOffset + 4);
    numbersBuf.writeUInt8(sfx < 0 ? 0 : sfx, numbersOffset + 6);
    numbersBuf.writeUInt8(geocodeMetaArr[idx], numbersOffset + 7);
    numbersBuf.writeInt16LE(dx, numbersOffset + 8);
    numbersBuf.writeInt16LE(dy, numbersOffset + 10);
    numbersOffset += NUMBER_ENTRY_SIZE;
  };

  for (const r of sortedRoadNames) {
    const nameOff = internString(r.displayName);
    const nameLen = Math.min(Buffer.byteLength(r.displayName, "utf8"), 255);
    const corridorCount = Math.min(r.corridors.length, 65535);
    const startCorridorIndex = corridorIndexCounter;

    // v4.0 road_names.bin entry (12 bytes aligned)
    roadNamesBuf.writeUInt32LE(nameOff, roadNamesOffset + 0);
    roadNamesBuf.writeUInt8(nameLen, roadNamesOffset + 4);
    roadNamesBuf.writeUInt8(0, roadNamesOffset + 5); // pad
    roadNamesBuf.writeUInt16LE(corridorCount, roadNamesOffset + 6);
    roadNamesBuf.writeUInt32LE(startCorridorIndex, roadNamesOffset + 8);
    roadNamesOffset += ROAD_NAME_ENTRY_SIZE;

    for (const c of r.corridors) {
      const count = Math.min(c.count, 65535);
      let sumLon = 0;
      let sumLat = 0;
      let maxNum = 0;

      if (c.runs.length === 1) {
        const start = c.runs[0].start;
        const end = start + count;
        for (let idx = start; idx < end; idx++) {
          sumLon += lonArr[idx];
          sumLat += latArr[idx];
          const n = numArr[idx];
          if (n > maxNum) maxNum = n;
        }

        const centroidLon = count > 0 ? sumLon / count : lonMin + lonSpan / 2;
        const centroidLat = count > 0 ? sumLat / count : latMin + latSpan / 2;

        const qLon = Math.max(
          0,
          Math.min(65535, Math.round(((centroidLon - lonMin) / lonSpan) * 65535)),
        );
        const qLat = Math.max(
          0,
          Math.min(65535, Math.round(((centroidLat - latMin) / latSpan) * 65535)),
        );

        const decodedCentroidLon = lonMin + (qLon / 65535.0) * lonSpan;
        const decodedCentroidLat = latMin + (qLat / 65535.0) * latSpan;
        const leafStartByte = numbersOffset;

        for (let idx = start; idx < end; idx++) {
          writeLeaf(idx, decodedCentroidLon, decodedCentroidLat);
        }

        corridorsBuf.writeUInt16LE(c.suburbId, corridorsOffset + 0);
        corridorsBuf.writeUInt16LE(c.typeId, corridorsOffset + 2);
        corridorsBuf.writeUInt16LE(count, corridorsOffset + 4);
        corridorsBuf.writeUInt16LE(qLon, corridorsOffset + 6);
        corridorsBuf.writeUInt16LE(qLat, corridorsOffset + 8);
        corridorsBuf.writeUInt16LE(maxNum, corridorsOffset + 10);
        corridorsBuf.writeUInt32LE(leafStartByte, corridorsOffset + 12);

        corridorsOffset += CORRIDOR_ENTRY_SIZE;
        corridorIndexCounter++;
        continue;
      }

      // Rare merge path: multiple UTF-8 spellings folded to the same NFD corridor key
      const indices = new Uint32Array(c.count);
      let pos = 0;
      for (const run of c.runs) {
        for (let idx = run.start; idx < run.end; idx++) {
          indices[pos++] = idx;
        }
      }
      indices.sort(
        (a, b) =>
          numArr[a] - numArr[b] ||
          Math.max(0, colSfx.byteAt(a)) - Math.max(0, colSfx.byteAt(b)) ||
          unitArr[a] - unitArr[b] ||
          lonArr[a] - lonArr[b] ||
          latArr[a] - latArr[b],
      );

      for (let i = 0; i < count; i++) {
        const idx = indices[i];
        sumLon += lonArr[idx];
        sumLat += latArr[idx];
        const n = numArr[idx];
        if (n > maxNum) maxNum = n;
      }

      const centroidLon = count > 0 ? sumLon / count : lonMin + lonSpan / 2;
      const centroidLat = count > 0 ? sumLat / count : latMin + latSpan / 2;

      const qLon = Math.max(
        0,
        Math.min(65535, Math.round(((centroidLon - lonMin) / lonSpan) * 65535)),
      );
      const qLat = Math.max(
        0,
        Math.min(65535, Math.round(((centroidLat - latMin) / latSpan) * 65535)),
      );

      const decodedCentroidLon = lonMin + (qLon / 65535.0) * lonSpan;
      const decodedCentroidLat = latMin + (qLat / 65535.0) * latSpan;
      const leafStartByte = numbersOffset;

      for (let i = 0; i < count; i++) {
        writeLeaf(indices[i], decodedCentroidLon, decodedCentroidLat);
      }

      corridorsBuf.writeUInt16LE(c.suburbId, corridorsOffset + 0);
      corridorsBuf.writeUInt16LE(c.typeId, corridorsOffset + 2);
      corridorsBuf.writeUInt16LE(count, corridorsOffset + 4);
      corridorsBuf.writeUInt16LE(qLon, corridorsOffset + 6);
      corridorsBuf.writeUInt16LE(qLat, corridorsOffset + 8);
      corridorsBuf.writeUInt16LE(maxNum, corridorsOffset + 10);
      corridorsBuf.writeUInt32LE(leafStartByte, corridorsOffset + 12);

      corridorsOffset += CORRIDOR_ENTRY_SIZE;
      corridorIndexCounter++;
    }
  }

  // 6. Final string pool, manifest (v4.0 with SHA-256) & attribution
  const finalStringsBuf = Buffer.concat(stringPoolBuffers);
  const finalNumbersBuf = numbersBuf.subarray(0, numbersOffset);
  const attributionBuf = Buffer.from(profile.attributionText, "utf8");

  const sha256 = (buf: Buffer | Uint8Array) =>
    crypto.createHash("sha256").update(buf).digest("hex");

  fs.writeFileSync(path.join(outDir, "suburbs.bin"), suburbsBuf);
  fs.writeFileSync(path.join(outDir, "road_names.bin"), roadNamesBuf);
  fs.writeFileSync(path.join(outDir, "corridors.bin"), corridorsBuf);
  fs.writeFileSync(path.join(outDir, "numbers.bin"), finalNumbersBuf);
  fs.writeFileSync(path.join(outDir, "strings.bin"), finalStringsBuf);
  fs.writeFileSync(path.join(outDir, profile.attributionFileName), attributionBuf);

  const reverseTypeMap = Object.fromEntries(
    Array.from(roadTypeMap.entries()).map(([k, v]) => [v, k]),
  );

  const now = new Date();
  const defaultDataVersion = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${profile.defaultDataVersionSuffix}`;

  const manifest: Record<string, unknown> = {
    version: "4.0",
    country: profile.country,
    source: profile.source,
    license: profile.license,
    locality_format: profile.localityFormat,
    created_at: now.toISOString(),
    data_version: options.dataVersion || defaultDataVersion,
    ...(options.artifactPrefix
      ? { artifact_prefix: options.artifactPrefix }
      : {}),
    lon_min: lonMin,
    lon_span: lonSpan,
    lat_min: latMin,
    lat_span: latSpan,
    road_names_count: sortedRoadNames.length,
    corridors_count: totalCorridors,
    suburbs_count: suburbMap.size,
    addresses_count: totalAddresses,
    road_name_entry_bytes: ROAD_NAME_ENTRY_SIZE,
    corridor_entry_bytes: CORRIDOR_ENTRY_SIZE,
    number_entry_bytes: NUMBER_ENTRY_SIZE,
    street_type_map: reverseTypeMap,
    geocode_type_map: GEOCODE_TYPE_MAP,
    files: {
      "road_names.bin": {
        bytes: roadNamesBuf.byteLength,
        sha256: sha256(roadNamesBuf),
      },
      "corridors.bin": {
        bytes: corridorsBuf.byteLength,
        sha256: sha256(corridorsBuf),
      },
      "suburbs.bin": {
        bytes: suburbsBuf.byteLength,
        sha256: sha256(suburbsBuf),
      },
      "strings.bin": {
        bytes: finalStringsBuf.byteLength,
        sha256: sha256(finalStringsBuf),
      },
      "numbers.bin": {
        bytes: finalNumbersBuf.byteLength,
        sha256: sha256(finalNumbersBuf),
      },
      [profile.attributionFileName]: {
        bytes: attributionBuf.byteLength,
        sha256: sha256(attributionBuf),
      },
      ...(options.parquetMeta
        ? {
            [options.parquetMeta.file]: {
              bytes: options.parquetMeta.bytes,
              sha256: options.parquetMeta.sha256,
              format: "parquet",
              compression: "zstd",
            },
          }
        : {}),
    },
  };

  fs.writeFileSync(
    path.join(outDir, "manifest.json"),
    JSON.stringify(manifest, null, 2),
  );

  console.log("\n📦 Generated Artifact Sizes (v4.0):");
  console.log(
    `  - road_names.bin : ${(roadNamesBuf.byteLength / 1024).toFixed(2)} KB (${sortedRoadNames.length.toLocaleString()} unique road names)`,
  );
  console.log(
    `  - corridors.bin  : ${(corridorsBuf.byteLength / 1024).toFixed(2)} KB (${totalCorridors.toLocaleString()} corridors)`,
  );
  console.log(
    `  - suburbs.bin    : ${(suburbsBuf.byteLength / 1024).toFixed(2)} KB (${suburbMap.size.toLocaleString()} localities)`,
  );
  console.log(
    `  - strings.bin    : ${(finalStringsBuf.byteLength / 1024).toFixed(2)} KB`,
  );
  console.log(
    `  - numbers.bin    : ${(numbersOffset / 1024 / 1024).toFixed(2)} MB (${totalAddresses.toLocaleString()} addresses)`,
  );
  if (options.parquetMeta) {
    console.log(
      `  - ${options.parquetMeta.file} : ${(options.parquetMeta.bytes / 1024 / 1024).toFixed(2)} MB (Zstd Parquet)`,
    );
  }
}
