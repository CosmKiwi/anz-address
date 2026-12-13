import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  LazyFrame,
  type StringView,
  type TypedArrayResult,
} from "@cosmkiwi/bun-polars";

interface SuburbMeta {
  id: number;
  suburb: string;
  city: string;
  ta: string;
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

const LINZ_ATTRIBUTION = `LINZ Data Attribution
=====================
This package utilizes address point data and spatial metadata sourced from the
Land Information New Zealand (LINZ) Data Service:
- Layer: NZ Addresses (Layer ID: 123113)
- License: Creative Commons Attribution 4.0 International (CC BY 4.0)
- Copyright: Crown Copyright (Land Information New Zealand)

Reuse and Redistribution Notice:
You are free to use this data within personal, civic, or commercial applications,
provided attribution to Land Information New Zealand is retained.
`;

/**
 * Strips diacritics/macrons and lowercases for deterministic ASCII binary search.
 */
export function foldSearchKey(str: string): string {
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Converts ALL-CAPS LINZ street types (e.g. "STATE HIGHWAY", "PARADE") to Title Case.
 */
function toTitleCase(str: string): string {
  return str
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export interface PackOptions {
  dataVersion?: string;
  /** Optional immutable subpath prefix recorded in manifest.json (e.g. "2026-10-LINZ"). */
  artifactPrefix?: string;
}

export async function packAddresses(
  csvPath: string,
  outDir: string,
  options: PackOptions = {},
) {
  console.time("⏱️  Total Normalized Build Time");
  fs.mkdirSync(outDir, { recursive: true });

  console.log(`Reading LINZ address data from: ${csvPath}`);

  // Push CSV filtering, WKT lon/lat parsing + antimeridian wrap, integer casting,
  // and corridor/address sorting into multi-threaded Rust Polars SQL.
  // Handles are freed deterministically via `using` right after `toColumnar()`.
  const cols = (() => {
    using raw = LazyFrame.scanCsv(csvPath, { allStrings: true });
    const hasRoadNameSuffix = raw.columns.includes("road_name_suffix");
    const suffixExpr = hasRoadNameSuffix
      ? `TRIM(COALESCE(road_name_suffix, ''))`
      : `''`;

    const sql = `
      WITH parsed AS (
        SELECT
          TRIM(COALESCE(road_name, '')) AS road_name,
          TRIM(COALESCE(road_name_type, '')) AS road_name_type,
          ${suffixExpr} AS road_name_suffix,
          TRIM(COALESCE(suburb_locality, '')) AS suburb_locality,
          TRIM(COALESCE(town_city, '')) AS town_city,
          TRIM(COALESCE(territorial_authority, '')) AS territorial_authority,
          TRY_CAST(SPLIT_PART(REPLACE(REPLACE(shape, 'POINT (', ''), ')', ''), ' ', 1) AS DOUBLE) AS raw_lon,
          TRY_CAST(SPLIT_PART(REPLACE(REPLACE(shape, 'POINT (', ''), ')', ''), ' ', 2) AS DOUBLE) AS lat,
          COALESCE(TRY_CAST(address_number AS INTEGER), 0) AS raw_num,
          COALESCE(TRY_CAST(unit AS INTEGER), 0) AS raw_unit,
          UPPER(LEFT(TRIM(COALESCE(address_number_suffix, '')), 1)) AS sfx
        FROM self
        WHERE address_lifecycle = 'Current'
      ),
      clean AS (
        SELECT
          road_name,
          road_name_type,
          road_name_suffix,
          suburb_locality,
          town_city,
          territorial_authority,
          CASE WHEN raw_lon < 0 THEN raw_lon + 360.0 ELSE raw_lon END AS lon,
          lat,
          CAST(CASE WHEN raw_num >= 0 AND raw_num <= 65535 THEN raw_num ELSE 0 END AS USMALLINT) AS num,
          CAST(CASE WHEN raw_unit >= 0 AND raw_unit <= 255 THEN raw_unit ELSE 0 END AS UTINYINT) AS unit,
          sfx
        FROM parsed
        WHERE road_name != '' AND raw_lon IS NOT NULL AND lat IS NOT NULL
      )
      SELECT
        road_name,
        road_name_type,
        road_name_suffix,
        suburb_locality,
        town_city,
        territorial_authority,
        lon,
        lat,
        num,
        unit,
        sfx
      FROM clean
      ORDER BY
        road_name,
        suburb_locality,
        town_city,
        territorial_authority,
        road_name_type,
        road_name_suffix,
        num,
        sfx,
        unit,
        lon,
        lat
    `;

    using filtered = raw.sql(sql);
    using df = filtered.collect();
    console.log(`Ingesting ${df.height.toLocaleString()} current addresses...`);
    return df.toColumnar();
  })();

  const colRoadName = cols.road_name as StringView;
  const colRoadNameType = cols.road_name_type as StringView;
  const colRoadNameSuffix = cols.road_name_suffix as StringView;
  const colSuburbLocality = cols.suburb_locality as StringView;
  const colTownCity = cols.town_city as StringView;
  const colTerritorialAuthority = cols.territorial_authority as StringView;
  const colSfx = cols.sfx as StringView;
  const lonArr = (cols.lon as TypedArrayResult).data as Float64Array;
  const latArr = (cols.lat as TypedArrayResult).data as Float64Array;
  const numArr = (cols.num as TypedArrayResult).data as Uint16Array;
  const unitArr = (cols.unit as TypedArrayResult).data as Uint8Array;
  const rowCount = lonArr.length;

  // 1. Intern strings & track unique road types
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
      if (nextTypeId > 255) {
        throw new Error(
          `Road type dictionary overflow (>255 unique road_name_type + road_name_suffix combinations): "${t}"`,
        );
      }
      roadTypeMap.set(t, nextTypeId++);
    }
    return roadTypeMap.get(t)!;
  }

  // 2. Suburbs lookup + memoized NFD folding on unique road names
  const suburbMap = new Map<string, SuburbMeta>();
  let nextSuburbId = 1;
  const foldCache = new Map<string, string>();

  // 3. Single linear pass over pre-sorted runs: decode strings only at run boundaries (~81k vs 2.43M)
  //    and record [start, end) slices instead of allocating 2.43M AddressRecord JS objects.
  const roadMap = new Map<string, RoadGroup>();

  let runStart = 0;
  while (runStart < rowCount) {
    let runEnd = runStart + 1;
    while (
      runEnd < rowCount &&
      colRoadName.equals(runEnd, runStart) &&
      colSuburbLocality.equals(runEnd, runStart) &&
      colTownCity.equals(runEnd, runStart) &&
      colTerritorialAuthority.equals(runEnd, runStart) &&
      colRoadNameType.equals(runEnd, runStart) &&
      colRoadNameSuffix.equals(runEnd, runStart)
    ) {
      runEnd++;
    }

    const displayRoadName = colRoadName.getOrEmpty(runStart);
    let searchKey = foldCache.get(displayRoadName);
    if (searchKey === undefined) {
      searchKey = foldSearchKey(displayRoadName);
      foldCache.set(displayRoadName, searchKey);
    }

    if (searchKey) {
      const suburbStr = colSuburbLocality.getOrEmpty(runStart);
      const cityStr = colTownCity.getOrEmpty(runStart);
      const taStr = colTerritorialAuthority.getOrEmpty(runStart);
      const subKey = `${suburbStr}:${cityStr}:${taStr}`.toLowerCase();

      let subMeta = suburbMap.get(subKey);
      if (!subMeta) {
        subMeta = {
          id: nextSuburbId++,
          suburb: suburbStr,
          city: cityStr,
          ta: taStr,
        };
        suburbMap.set(subKey, subMeta);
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
        // Prefer macron-bearing official LINZ display spelling when both variants exist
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
    for (const c of r.corridors) totalAddresses += c.count;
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
    const cOff = internString(s.city);
    const tOff = internString(s.ta);

    suburbsBuf.writeUInt16LE(s.id, subBufOffset + 0);
    suburbsBuf.writeUInt16LE(0, subBufOffset + 2); // padding
    suburbsBuf.writeUInt32LE(sOff, subBufOffset + 4);
    suburbsBuf.writeUInt32LE(cOff, subBufOffset + 8);
    suburbsBuf.writeUInt32LE(tOff, subBufOffset + 12);
    subBufOffset += SUBURB_ENTRY_SIZE;
  }

  // 5. Emit road_names.bin (10 bytes), corridors.bin (16 bytes), numbers.bin (8 bytes)
  const ROAD_NAME_ENTRY_SIZE = 10;
  const CORRIDOR_ENTRY_SIZE = 16;
  const NUMBER_ENTRY_SIZE = 8;

  const roadNamesBuf = Buffer.alloc(
    sortedRoadNames.length * ROAD_NAME_ENTRY_SIZE,
  );
  const corridorsBuf = Buffer.alloc(totalCorridors * CORRIDOR_ENTRY_SIZE);
  const numbersBuf = Buffer.alloc(totalAddresses * NUMBER_ENTRY_SIZE);

  let roadNamesOffset = 0;
  let corridorsOffset = 0;
  let numbersOffset = 0;
  let corridorIndexCounter = 0;

  for (const r of sortedRoadNames) {
    const nameOff = internString(r.displayName);
    const nameLen = Buffer.byteLength(r.displayName, "utf8");
    const corridorCount = Math.min(r.corridors.length, 255);
    const startCorridorIndex = corridorIndexCounter;

    // Write road_names.bin entry (10 bytes)
    roadNamesBuf.writeUInt32LE(nameOff, roadNamesOffset + 0);
    roadNamesBuf.writeUInt8(nameLen, roadNamesOffset + 4);
    roadNamesBuf.writeUInt8(corridorCount, roadNamesOffset + 5);
    roadNamesBuf.writeUInt32LE(startCorridorIndex, roadNamesOffset + 6);
    roadNamesOffset += ROAD_NAME_ENTRY_SIZE;

    // Process each physical corridor sharing this name
    for (const c of r.corridors) {
      const count = Math.min(c.count, 65535);
      let sumLon = 0;
      let sumLat = 0;
      let maxNum = 0;

      // Fast path (99.9%+ of corridors): single contiguous run already sorted by (num, sfx, unit) in Rust
      if (c.runs.length === 1) {
        const start = c.runs[0].start;
        const end = start + count;
        for (let idx = start; idx < end; idx++) {
          sumLon += lonArr[idx];
          sumLat += latArr[idx];
          const n = numArr[idx];
          if (n > maxNum) maxNum = n;
        }

        const centroidLon = count > 0 ? sumLon / count : 174.0;
        const centroidLat = count > 0 ? sumLat / count : -41.0;

        // Quantize centroid to uint16 (NZ bbox incl. Chatham Islands: Lon 166-184° wrapped, Lat -48 to -34°)
        const qLon = Math.max(
          0,
          Math.min(65535, Math.round(((centroidLon - 166.0) / 18.0) * 65535)),
        );
        const qLat = Math.max(
          0,
          Math.min(65535, Math.round(((centroidLat - -48.0) / 14.0) * 65535)),
        );

        // Compute leaf deltas relative to the decoded quantized centroid to eliminate quantization drift
        const decodedCentroidLon = 166.0 + (qLon / 65535.0) * 18.0;
        const decodedCentroidLat = -48.0 + (qLat / 65535.0) * 14.0;

        const leafStartByte = numbersOffset;

        for (let idx = start; idx < end; idx++) {
          const dx = Math.max(
            -32768,
            Math.min(
              32767,
              Math.round((lonArr[idx] - decodedCentroidLon) / 0.00001),
            ),
          );
          const dy = Math.max(
            -32768,
            Math.min(
              32767,
              Math.round((latArr[idx] - decodedCentroidLat) / 0.00001),
            ),
          );

          const sfx = colSfx.byteAt(idx);
          numbersBuf.writeUInt16LE(numArr[idx], numbersOffset + 0);
          numbersBuf.writeUInt8(sfx < 0 ? 0 : sfx, numbersOffset + 2);
          numbersBuf.writeUInt8(unitArr[idx], numbersOffset + 3);
          numbersBuf.writeInt16LE(dx, numbersOffset + 4);
          numbersBuf.writeInt16LE(dy, numbersOffset + 6);
          numbersOffset += NUMBER_ENTRY_SIZE;
        }

        corridorsBuf.writeUInt16LE(c.suburbId, corridorsOffset + 0);
        corridorsBuf.writeUInt8(c.typeId, corridorsOffset + 2);
        corridorsBuf.writeUInt8(0, corridorsOffset + 3); // flags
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

      const centroidLon = count > 0 ? sumLon / count : 174.0;
      const centroidLat = count > 0 ? sumLat / count : -41.0;

      const qLon = Math.max(
        0,
        Math.min(65535, Math.round(((centroidLon - 166.0) / 18.0) * 65535)),
      );
      const qLat = Math.max(
        0,
        Math.min(65535, Math.round(((centroidLat - -48.0) / 14.0) * 65535)),
      );

      const decodedCentroidLon = 166.0 + (qLon / 65535.0) * 18.0;
      const decodedCentroidLat = -48.0 + (qLat / 65535.0) * 14.0;

      const leafStartByte = numbersOffset;

      for (let i = 0; i < count; i++) {
        const idx = indices[i];
        const dx = Math.max(
          -32768,
          Math.min(
            32767,
            Math.round((lonArr[idx] - decodedCentroidLon) / 0.00001),
          ),
        );
        const dy = Math.max(
          -32768,
          Math.min(
            32767,
            Math.round((latArr[idx] - decodedCentroidLat) / 0.00001),
          ),
        );

        const sfx = colSfx.byteAt(idx);
        numbersBuf.writeUInt16LE(numArr[idx], numbersOffset + 0);
        numbersBuf.writeUInt8(sfx < 0 ? 0 : sfx, numbersOffset + 2);
        numbersBuf.writeUInt8(unitArr[idx], numbersOffset + 3);
        numbersBuf.writeInt16LE(dx, numbersOffset + 4);
        numbersBuf.writeInt16LE(dy, numbersOffset + 6);
        numbersOffset += NUMBER_ENTRY_SIZE;
      }

      // Write corridors.bin entry (16 bytes aligned)
      // +10 stores maxNum (uint16) in the previously unused padding slot
      corridorsBuf.writeUInt16LE(c.suburbId, corridorsOffset + 0);
      corridorsBuf.writeUInt8(c.typeId, corridorsOffset + 2);
      corridorsBuf.writeUInt8(0, corridorsOffset + 3); // flags
      corridorsBuf.writeUInt16LE(count, corridorsOffset + 4);
      corridorsBuf.writeUInt16LE(qLon, corridorsOffset + 6);
      corridorsBuf.writeUInt16LE(qLat, corridorsOffset + 8);
      corridorsBuf.writeUInt16LE(maxNum, corridorsOffset + 10);
      corridorsBuf.writeUInt32LE(leafStartByte, corridorsOffset + 12);

      corridorsOffset += CORRIDOR_ENTRY_SIZE;
      corridorIndexCounter++;
    }
  }

  // 6. Final string pool, manifest (with byte lengths & SHA-256 checksums) & LINZ attribution
  const finalStringsBuf = Buffer.concat(stringPoolBuffers);
  const finalNumbersBuf = numbersBuf.subarray(0, numbersOffset);
  const attributionBuf = Buffer.from(LINZ_ATTRIBUTION, "utf8");

  const sha256 = (buf: Buffer | Uint8Array) =>
    crypto.createHash("sha256").update(buf).digest("hex");

  fs.writeFileSync(path.join(outDir, "suburbs.bin"), suburbsBuf);
  fs.writeFileSync(path.join(outDir, "road_names.bin"), roadNamesBuf);
  fs.writeFileSync(path.join(outDir, "corridors.bin"), corridorsBuf);
  fs.writeFileSync(path.join(outDir, "numbers.bin"), finalNumbersBuf);
  fs.writeFileSync(path.join(outDir, "strings.bin"), finalStringsBuf);
  fs.writeFileSync(path.join(outDir, "LINZ_ATTRIBUTION.txt"), attributionBuf);

  const reverseTypeMap = Object.fromEntries(
    Array.from(roadTypeMap.entries()).map(([k, v]) => [v, k]),
  );

  const now = new Date();
  const defaultDataVersion = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-LINZ`;

  const manifest: Record<string, unknown> = {
    version: "3.2",
    data_version: options.dataVersion || defaultDataVersion,
    ...(options.artifactPrefix
      ? { artifact_prefix: options.artifactPrefix.replace(/^\/|\/$/g, "") }
      : {}),
    created_at: now.toISOString(),
    lon_min: 166.0,
    lon_span: 18.0,
    lat_min: -48.0,
    lat_span: 14.0,
    road_names_count: sortedRoadNames.length,
    corridors_count: totalCorridors,
    suburbs_count: suburbMap.size,
    addresses_count: totalAddresses,
    road_name_entry_bytes: ROAD_NAME_ENTRY_SIZE,
    corridor_entry_bytes: CORRIDOR_ENTRY_SIZE,
    number_entry_bytes: NUMBER_ENTRY_SIZE,
    files: {
      "road_names.bin": { bytes: roadNamesBuf.byteLength, sha256: sha256(roadNamesBuf) },
      "corridors.bin": { bytes: corridorsBuf.byteLength, sha256: sha256(corridorsBuf) },
      "suburbs.bin": { bytes: suburbsBuf.byteLength, sha256: sha256(suburbsBuf) },
      "strings.bin": { bytes: finalStringsBuf.byteLength, sha256: sha256(finalStringsBuf) },
      "numbers.bin": { bytes: finalNumbersBuf.byteLength, sha256: sha256(finalNumbersBuf) },
      "LINZ_ATTRIBUTION.txt": { bytes: attributionBuf.byteLength, sha256: sha256(attributionBuf) },
    },
    street_type_map: reverseTypeMap,
  };

  fs.writeFileSync(
    path.join(outDir, "manifest.json"),
    JSON.stringify(manifest, null, 2),
  );

  console.timeEnd("⏱️  Total Normalized Build Time");
  console.log("\n📦 Generated Artifact Sizes:");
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
}
