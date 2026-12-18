/**
 * Automated validation gate for generated NZ Address binary artifacts.
 * Run before uploading to Cloudflare R2 or tagging a data release.
 * Exits non-zero on any integrity, schema, sort-order, or landmark regression.
 */
import fs from "node:fs";
import path from "node:path";
import { DataFrame, LazyFrame } from "@cosmkiwi/bun-polars";
import {
  NZAddressSearch,
  foldText,
  haversineMeters,
  matchLeaves,
  resolveAddress,
} from "../packages/core/dist/index.js";

const dir = path.resolve(process.argv[2] || "./search_index/nz");

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    console.error(`❌ VALIDATION FAILED: ${message}`);
    process.exit(1);
  }
}

function toArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(
    buf.byteOffset,
    buf.byteOffset + buf.byteLength,
  ) as ArrayBuffer;
}

console.log(`🔍 Validating NZ Address index in: ${dir}`);

// 1. Required files present & non-empty
const requiredFiles = [
  "road_names.bin",
  "corridors.bin",
  "suburbs.bin",
  "strings.bin",
  "numbers.bin",
  "manifest.json",
  "LINZ_ATTRIBUTION.txt",
];

for (const file of requiredFiles) {
  const fp = path.join(dir, file);
  assert(fs.existsSync(fp), `Missing required artifact: ${file}`);
  const stat = fs.statSync(fp);
  assert(stat.size > 0, `Artifact is empty (0 bytes): ${file}`);
}

const roadNamesRaw = fs.readFileSync(path.join(dir, "road_names.bin"));
const corridorsRaw = fs.readFileSync(path.join(dir, "corridors.bin"));
const suburbsRaw = fs.readFileSync(path.join(dir, "suburbs.bin"));
const stringsRaw = fs.readFileSync(path.join(dir, "strings.bin"));
const numbersRaw = fs.readFileSync(path.join(dir, "numbers.bin"));
const manifest = JSON.parse(
  fs.readFileSync(path.join(dir, "manifest.json"), "utf8"),
);

// 2. Sanity bounds on LINZ counts (guards against truncated WFS downloads or schema drift)
assert(
  manifest.addresses_count >= 2_000_000 && manifest.addresses_count <= 4_000_000,
  `Unexpected addresses_count: ${manifest.addresses_count} (expected 2M..4M)`,
);
assert(
  manifest.road_names_count >= 25_000 && manifest.road_names_count <= 100_000,
  `Unexpected road_names_count: ${manifest.road_names_count}`,
);
assert(
  manifest.corridors_count >= 60_000 && manifest.corridors_count <= 200_000,
  `Unexpected corridors_count: ${manifest.corridors_count}`,
);
assert(
  manifest.suburbs_count >= 2_500 && manifest.suburbs_count <= 15_000,
  `Unexpected suburbs_count: ${manifest.suburbs_count}`,
);

// 3. Exact binary size parity with manifest counts
const roadStride = manifest.road_name_entry_bytes as number;
const numStride = manifest.number_entry_bytes as number;
assert(
  roadNamesRaw.byteLength === manifest.road_names_count * roadStride,
  `road_names.bin byteLength (${roadNamesRaw.byteLength}) != road_names_count * ${roadStride}`,
);
assert(
  corridorsRaw.byteLength === manifest.corridors_count * 16,
  `corridors.bin byteLength (${corridorsRaw.byteLength}) != corridors_count * 16`,
);
assert(
  suburbsRaw.byteLength === manifest.suburbs_count * 16,
  `suburbs.bin byteLength (${suburbsRaw.byteLength}) != suburbs_count * 16`,
);
assert(
  numbersRaw.byteLength === manifest.addresses_count * numStride,
  `numbers.bin byteLength (${numbersRaw.byteLength}) != addresses_count * ${numStride}`,
);

// 4. Verify strict ascending folded-key sort order in road_names.bin (required for O(log N) binary search)
const decoder = new TextDecoder("utf-8");
const roadView = new DataView(
  roadNamesRaw.buffer,
  roadNamesRaw.byteOffset,
  roadNamesRaw.byteLength,
);
let prevKey = "";
for (let i = 0; i < manifest.road_names_count; i++) {
  const off = i * roadStride;
  const nameOff = roadView.getUint32(off, true);
  const nameLen = roadView.getUint8(off + 4);
  const name = decoder.decode(stringsRaw.subarray(nameOff, nameOff + nameLen));
  const key = foldText(name);
  if (i > 0) {
    assert(
      prevKey < key,
      `road_names.bin sort order violation at index ${i}: "${prevKey}" >= "${key}"`,
    );
  }
  prevKey = key;
}
console.log(
  `✅ Structural integrity & sort order verified (${manifest.addresses_count.toLocaleString()} addresses, ${manifest.road_names_count.toLocaleString()} roads).`,
);

// 5. Public NZ landmark & feature regression checks
const search = new NZAddressSearch({
  buffers: {
    roadNames: toArrayBuffer(roadNamesRaw),
    corridors: toArrayBuffer(corridorsRaw),
    suburbs: toArrayBuffer(suburbsRaw),
    strings: toArrayBuffer(stringsRaw),
    numbers: toArrayBuffer(numbersRaw),
    manifest,
  },
});

// 5a. Forward geocode: Te Papa (55 Cable Street, Te Aro, Wellington)
const tePapa = await search.search("55 Cable St Wellington", 5);
assert(tePapa.corridors.length > 0, "Te Papa corridor not found");
const tePapaLeaves = await search.loadNumbers(tePapa.corridors[0]);
const tePapaMatch = matchLeaves(tePapaLeaves, tePapa.parsed.numberPart!);
assert(tePapaMatch.exact !== null, "Exact leaf 55 Cable Street not found");
const tePapaAddr = resolveAddress(tePapa.corridors[0], tePapaMatch.exact);
const tePapaDist = haversineMeters(
  tePapaAddr.lat,
  tePapaAddr.lon,
  -41.290659,
  174.78167,
);
assert(
  tePapaDist < 50,
  `Te Papa coordinates drifted by ${tePapaDist.toFixed(1)}m (${tePapaAddr.lat}, ${tePapaAddr.lon})`,
);

// 5b. Reverse geocode: Te Papa coordinates -> 55 Cable Street
const rev = await search.reverseGeocode(-41.290659, 174.78167, {
  maxResults: 3,
});
assert(
  rev.matches.length > 0 &&
    rev.matches[0].address.streetAddress === "55 Cable Street" &&
    rev.matches[0].distanceMeters < 50,
  `Reverse geocode mismatch: got ${rev.matches[0]?.address.fullAddress} (${rev.matches[0]?.distanceMeters}m)`,
);

// 5c. Macron parity
const m1 = await search.findCorridors("mangere", 5);
const m2 = await search.findCorridors("māngere", 5);
assert(
  m1.length > 0 && m1.length === m2.length && m1[0].id === m2[0].id,
  "Macron search parity failed for mangere / māngere",
);

// 5d. Dual city aliases (Pōneke & Te Whanganui-a-Tara) + State Highway + Typo fallback
const poneke = await search.search("55 Cable St Pōneke", 3);
assert(
  poneke.corridors.some((c) => c.roadName === "Cable" && c.cityOrTa === "Wellington"),
  "Pōneke alias failed",
);
const sh10 = await search.findCorridors("sh10 kerikeri", 3);
assert(
  sh10.some((c) => c.roadType === "State Highway" && c.roadName === "10"),
  "State Highway alias (sh10 kerikeri) failed",
);
const typo = await search.search("55 Cabble St Wellington", 3);
assert(
  typo.corridors.some((c) => c.roadName === "Cable"),
  "Fuzzy/typo fallback failed for '55 Cabble St Wellington'",
);

console.log("✅ All public landmark, reverse-geocode, macron, alias, and typo checks passed.");

// 6. Parquet DataContract validation (@cosmkiwi/bun-polars v0.2.4+)
const nzParquetPath = path.join(dir, "nz-addresses.parquet");
if (fs.existsSync(nzParquetPath)) {
  using pqSchema = LazyFrame.scanParquet(nzParquetPath);
  const hasMeshblock = pqSchema.columns.includes("mb_2026_code");

  const colsToRead = [
    "address_id",
    "road_name",
    "suburb_locality",
    "lon",
    "lat",
    ...(hasMeshblock
      ? [
          "mb_2026_code",
          "sa1_2026_code",
          "sa2_2026_code",
          "sa2_name",
          "sa3_2026_code",
          "ta_2026_code",
          "ta_name",
          "regc_2025_code",
          "regc_name",
          "urban_rural",
          "urban_rural_indicator",
          "landwater",
        ]
      : []),
  ];

  using df = DataFrame.readParquet(nzParquetPath, {
    columns: colsToRead,
  });
  const report = df.validate({
    name: "nz-addresses-parquet",
    minRows: 2_000_000,
    maxRows: 4_000_000,
    columns: [
      { column: "address_id", dtype: "Int64", nullable: false, unique: true },
      { column: "road_name", dtype: "String", nullable: false, noEmptyStrings: true },
      { column: "suburb_locality", dtype: "String", nullable: false },
      { column: "lon", dtype: "Float64", nullable: false, noNaN: true, noInf: true, min: -180, max: 180 },
      { column: "lat", dtype: "Float64", nullable: false, noNaN: true, noInf: true, min: -48, max: -33 },
      ...(hasMeshblock
        ? [
            { column: "mb_2026_code", dtype: "String", maxNullPct: 0.005 },
            { column: "sa1_2026_code", dtype: "String", maxNullPct: 0.005 },
            { column: "sa2_2026_code", dtype: "String", maxNullPct: 0.005 },
            { column: "sa2_name", dtype: "String", maxNullPct: 0.005 },
            { column: "sa3_2026_code", dtype: "String", maxNullPct: 0.005 },
            { column: "ta_2026_code", dtype: "String", maxNullPct: 0.005 },
            { column: "ta_name", dtype: "String", maxNullPct: 0.005 },
            { column: "regc_2025_code", dtype: "String", maxNullPct: 0.005 },
            { column: "regc_name", dtype: "String", maxNullPct: 0.005 },
            { column: "urban_rural", dtype: "String", maxNullPct: 0.005 },
            { column: "urban_rural_indicator", dtype: "String", maxNullPct: 0.005 },
            { column: "landwater", dtype: "String", maxNullPct: 0.005 },
          ]
        : []),
    ],
  });
  if (!report.valid) {
    const failed = report.checks.filter((c) => !c.passed);
    assert(false, `Parquet DataContract failed: ${JSON.stringify(failed, null, 2)}`);
  }
  assert(
    report.rowCount === manifest.addresses_count,
    `Parquet rowCount (${report.rowCount}) != manifest.addresses_count (${manifest.addresses_count})`,
  );
  console.log(
    `✅ NZ Parquet DataContract passed (${report.rowCount.toLocaleString()} rows, ${report.checks.length} checks${hasMeshblock ? ", Stats NZ MB2026 enriched" : ""}).`,
  );
}
