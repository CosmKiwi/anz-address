/**
 * Differential accuracy audit: compares original LINZ CSV WGS84 coordinates
 * against the decoded quantized coordinates in ./search_index/nz/ across all 2.43M addresses.
 *
 * Run: bun run scripts/measure_coord_error.ts
 */
import fs from "node:fs";
import path from "node:path";
import {
  LazyFrame,
  type StringView,
  type TypedArrayResult,
} from "@cosmkiwi/bun-polars";
import {
  BinaryIndexReader,
  foldText,
  haversineMeters,
} from "../packages/core/dist/index.js";

const csvPath = path.resolve(process.argv[2] || "./data/linz/nz-addresses.csv");
const indexDir = path.resolve(process.argv[3] || "./search_index/nz");

function toTitleCase(str: string): string {
  return str
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

console.time("⏱️  Differential audit time");
console.log(`Reading CSV: ${csvPath}`);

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
        TRY_CAST(SPLIT_PART(REPLACE(REPLACE(shape, 'POINT (', ''), ')', ''), ' ', 1) AS DOUBLE) AS lon,
        TRY_CAST(SPLIT_PART(REPLACE(REPLACE(shape, 'POINT (', ''), ')', ''), ' ', 2) AS DOUBLE) AS lat,
        COALESCE(TRY_CAST(address_number AS INTEGER), 0) AS raw_num,
        COALESCE(TRY_CAST(unit AS INTEGER), 0) AS raw_unit,
        UPPER(LEFT(TRIM(COALESCE(address_number_suffix, '')), 1)) AS sfx
      FROM self
      WHERE address_lifecycle = 'Current'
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
      CAST(CASE WHEN raw_num >= 0 AND raw_num <= 65535 THEN raw_num ELSE 0 END AS USMALLINT) AS num,
      CAST(CASE WHEN raw_unit >= 0 AND raw_unit <= 65535 THEN raw_unit ELSE 0 END AS USMALLINT) AS unit,
      sfx
    FROM parsed
    WHERE road_name != '' AND lon IS NOT NULL AND lat IS NOT NULL
  `;
  using filtered = raw.sql(sql);
  using df = filtered.collect();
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
const unitArr = (cols.unit as TypedArrayResult).data as Uint16Array;
const rowCount = lonArr.length;

// Group CSV rows identically to pack.ts so we can align 1:1 with unpacked search_index leaves
interface CsvPoint {
  num: number;
  suffix: number;
  unit: number;
  lon: number;
  lat: number;
}

const corridorPoints = new Map<string, CsvPoint[]>();
const foldCache = new Map<string, string>();

for (let i = 0; i < rowCount; i++) {
  const rawRoad = colRoadName.getOrEmpty(i);
  let searchKey = foldCache.get(rawRoad);
  if (searchKey === undefined) {
    searchKey = foldText(rawRoad);
    foldCache.set(rawRoad, searchKey);
  }
  if (!searchKey) continue;

  const suburb = colSuburbLocality.getOrEmpty(i).toLowerCase();
  const city = colTownCity.getOrEmpty(i).toLowerCase();
  const ta = colTerritorialAuthority.getOrEmpty(i).toLowerCase();
  const roadType = [
    toTitleCase(colRoadNameType.getOrEmpty(i)),
    toTitleCase(colRoadNameSuffix.getOrEmpty(i)),
  ]
    .filter(Boolean)
    .join(" ");
  const key = `${searchKey}|${roadType}|${suburb}|${city || ta}`;

  let list = corridorPoints.get(key);
  if (!list) {
    list = [];
    corridorPoints.set(key, list);
  }
  const sfx = colSfx.byteAt(i);
  list.push({
    num: numArr[i],
    suffix: sfx < 0 ? 0 : sfx,
    unit: unitArr[i],
    lon: lonArr[i],
    lat: latArr[i],
  });
}

// Load packed search_index
const roadNamesRaw = fs.readFileSync(path.join(indexDir, "road_names.bin"));
const corridorsRaw = fs.readFileSync(path.join(indexDir, "corridors.bin"));
const suburbsRaw = fs.readFileSync(path.join(indexDir, "suburbs.bin"));
const stringsRaw = fs.readFileSync(path.join(indexDir, "strings.bin"));
const numbersRaw = fs.readFileSync(path.join(indexDir, "numbers.bin"));
const manifest = JSON.parse(
  fs.readFileSync(path.join(indexDir, "manifest.json"), "utf8"),
);

const decoder = new TextDecoder("utf-8");
const roadView = new DataView(
  roadNamesRaw.buffer,
  roadNamesRaw.byteOffset,
  roadNamesRaw.byteLength,
);
const corrView = new DataView(
  corridorsRaw.buffer,
  corridorsRaw.byteOffset,
  corridorsRaw.byteLength,
);
const subView = new DataView(
  suburbsRaw.buffer,
  suburbsRaw.byteOffset,
  suburbsRaw.byteLength,
);

function readStr(off: number): string {
  let end = off;
  while (stringsRaw[end] !== 0 && end < stringsRaw.length) end++;
  return decoder.decode(stringsRaw.subarray(off, end));
}

const errors = new Float32Array(manifest.addresses_count);
let compared = 0;
let lt1m = 0;
let lt2m = 0;
let lt5m = 0;
let gt5m = 0;
const worst: Array<{ err: number; road: string; suburb: string; label: string }> =
  [];

const roadStride = manifest.road_name_entry_bytes as number;
const numStride = manifest.number_entry_bytes as number;
const isV4 = String(manifest.version).startsWith("4.");

for (let r = 0; r < manifest.road_names_count; r++) {
  const rOff = r * roadStride;
  const nameOff = roadView.getUint32(rOff, true);
  const nameLen = roadView.getUint8(rOff + 4);
  const corrCount =
    roadStride === 12
      ? roadView.getUint16(rOff + 6, true)
      : roadView.getUint8(rOff + 5);
  const corrStart =
    roadStride === 12
      ? roadView.getUint32(rOff + 8, true)
      : roadView.getUint32(rOff + 6, true);
  const roadName = decoder.decode(
    stringsRaw.subarray(nameOff, nameOff + nameLen),
  );
  const foldedRoad = foldText(roadName);

  for (let c = 0; c < corrCount; c++) {
    const cOff = (corrStart + c) * 16;
    const suburbId = corrView.getUint16(cOff + 0, true);
    const typeId = isV4
      ? corrView.getUint16(cOff + 2, true)
      : corrView.getUint8(cOff + 2);
    const leafCount = corrView.getUint16(cOff + 4, true);
    const qLon = corrView.getUint16(cOff + 6, true);
    const qLat = corrView.getUint16(cOff + 8, true);
    const leafOffset = corrView.getUint32(cOff + 12, true);

    const sOff = (suburbId - 1) * 16;
    const suburb = readStr(subView.getUint32(sOff + 4, true));
    const city = readStr(subView.getUint32(sOff + 8, true));
    const ta = readStr(subView.getUint32(sOff + 12, true));
    const roadType = manifest.street_type_map?.[typeId] || "";

    const key = `${foldedRoad}|${roadType}|${suburb.toLowerCase()}|${(city || ta).toLowerCase()}`;
    const csvList = corridorPoints.get(key);
    if (!csvList || csvList.length !== leafCount) continue;

    csvList.sort(
      (a, b) =>
        a.num - b.num ||
        a.suffix - b.suffix ||
        a.unit - b.unit ||
        (a.lon < 0 ? a.lon + 360 : a.lon) - (b.lon < 0 ? b.lon + 360 : b.lon) ||
        a.lat - b.lat,
    );

    const lonMin = typeof manifest.lon_min === "number" ? manifest.lon_min : 166.0;
    const lonSpan = typeof manifest.lon_span === "number" ? manifest.lon_span : 13.0;
    const latMin = typeof manifest.lat_min === "number" ? manifest.lat_min : -48.0;
    const latSpan = typeof manifest.lat_span === "number" ? manifest.lat_span : 14.0;
    const rawCentroidLon = lonMin + (qLon / 65535.0) * lonSpan;
    const centroidLon = rawCentroidLon > 180 ? rawCentroidLon - 360 : rawCentroidLon;
    const centroidLat = latMin + (qLat / 65535.0) * latSpan;
    const slice = numbersRaw.subarray(leafOffset, leafOffset + leafCount * numStride);
    const leaves = BinaryIndexReader.unpackLeaves(
      slice,
      {
        centroidLon,
        centroidLat,
        leafCount,
      },
      numStride,
      manifest.geocode_type_map,
    );

    for (let i = 0; i < leafCount; i++) {
      const err = haversineMeters(
        csvList[i].lat,
        csvList[i].lon,
        leaves[i].lat,
        leaves[i].lon,
      );
      errors[compared++] = err;
      if (err < 1) lt1m++;
      if (err < 2) lt2m++;
      if (err < 5) lt5m++;
      if (err >= 5) {
        gt5m++;
        if (worst.length < 10 || err > worst[worst.length - 1].err) {
          worst.push({
            err,
            road: `${roadName} ${roadType}`.trim(),
            suburb,
            label: leaves[i].label,
          });
          worst.sort((a, b) => b.err - a.err);
          if (worst.length > 10) worst.pop();
        }
      }
    }
  }
}

const used = errors.subarray(0, compared);
used.sort();

const pct = (p: number) => used[Math.min(used.length - 1, Math.floor(used.length * p))];

console.timeEnd("⏱️  Differential audit time");
console.log(`\n📊 Coordinate Quantization Error Distribution (${compared.toLocaleString()} / ${manifest.addresses_count.toLocaleString()} addresses matched):`);
console.log(`  - p50 (median) : ${pct(0.5).toFixed(3)} m`);
console.log(`  - p95          : ${pct(0.95).toFixed(3)} m`);
console.log(`  - p99          : ${pct(0.99).toFixed(3)} m`);
console.log(`  - p99.9        : ${pct(0.999).toFixed(3)} m`);
console.log(`  - max          : ${used[used.length - 1].toFixed(3)} m`);
console.log(`\n  - < 1 m        : ${((lt1m / compared) * 100).toFixed(4)}% (${lt1m.toLocaleString()})`);
console.log(`  - < 2 m        : ${((lt2m / compared) * 100).toFixed(4)}% (${lt2m.toLocaleString()})`);
console.log(`  - < 5 m        : ${((lt5m / compared) * 100).toFixed(4)}% (${lt5m.toLocaleString()})`);
console.log(`  - >= 5 m       : ${((gt5m / compared) * 100).toFixed(4)}% (${gt5m.toLocaleString()})`);

if (worst.length > 0) {
  console.log("\n⚠️  Largest outliers (>= 5 m, likely int16 delta clamping on very long corridors):");
  for (const w of worst) {
    console.log(`  - ${w.err.toFixed(1)} m : ${w.label} ${w.road}, ${w.suburb}`);
  }
}

// Fail CI if coordinate quantization accuracy regresses
const p999 = pct(0.999);
const pctUnder1m = (lt1m / compared) * 100;
if (compared < 2_000_000 || p999 > 2.0 || pctUnder1m < 99.9) {
  console.error(
    `❌ ACCURACY GATE FAILED: compared=${compared}, p99.9=${p999.toFixed(3)}m, <1m=${pctUnder1m.toFixed(3)}%`,
  );
  process.exit(1);
}
console.log("\n✅ Coordinate accuracy gate passed (p99.9 <= 2m, >= 99.9% within 1m).");
