/**
 * Automated validation gate for Australian G-NAF v4.0 binary search index.
 * Runs before R2 upload in quarterly CI (or locally on ./search_index/au).
 *
 * Checks:
 *  1. Manifest schema, country="AU", source="G-NAF", and SHA-256 integrity of all files.
 *  2. Binary sort order & structural integrity of road_names.bin + corridors.bin.
 *  3. Clamping audit across all numbers.bin leaves (< 0.05% clamped).
 *  4. Public AU landmark forward search, postcodes, geocode types & reverse geocode.
 *  5. Offshore NZ coordinate returns outOfCoverage=true with 0 Range reads.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DataFrame } from "@cosmkiwi/bun-polars";
import {
  BinaryIndexReader,
  NZAddressSearch,
  foldText,
  matchLeaves,
  resolveAddress,
} from "../packages/core/src/index.js";

const indexDir = path.resolve(process.argv[2] || "./search_index/au");
console.log(`🔍 Validating AU G-NAF index in: ${indexDir}`);

function toArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(
    buf.byteOffset,
    buf.byteOffset + buf.byteLength,
  ) as ArrayBuffer;
}

function sha256File(filePath: string): string {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(4 * 1024 * 1024);
    let n: number;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) {
    console.error(`❌ Validation failed: ${msg}`);
    process.exit(1);
  }
}

const manifestPath = path.join(indexDir, "manifest.json");
assert(fs.existsSync(manifestPath), `Missing ${manifestPath}`);
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

assert(manifest.version === "4.0", `Expected version 4.0, got ${manifest.version}`);
assert(manifest.country === "AU", `Expected country AU, got ${manifest.country}`);
assert(manifest.source === "G-NAF", `Expected source G-NAF, got ${manifest.source}`);
assert(
  manifest.addresses_count >= 14_000_000,
  `Expected >= 14M AU addresses, got ${manifest.addresses_count}`,
);
assert(
  manifest.files["GNAF_ATTRIBUTION.txt"],
  "Missing GNAF_ATTRIBUTION.txt in manifest.files",
);

// 1. Verify file sizes & SHA-256
for (const [name, meta] of Object.entries(
  manifest.files as Record<string, { bytes: number; sha256: string }>,
)) {
  const p = path.join(indexDir, name);
  assert(fs.existsSync(p), `Missing artifact file: ${name}`);
  const stat = fs.statSync(p);
  assert(
    stat.size === meta.bytes,
    `${name} size mismatch: disk=${stat.size}, manifest=${meta.bytes}`,
  );
  const actualSha = sha256File(p);
  assert(
    actualSha === meta.sha256,
    `${name} SHA-256 mismatch: disk=${actualSha}, manifest=${meta.sha256}`,
  );
}

// 2. Structural integrity & sort order
const roadNamesBuf = fs.readFileSync(path.join(indexDir, "road_names.bin"));
const corridorsBuf = fs.readFileSync(path.join(indexDir, "corridors.bin"));
const suburbsBuf = fs.readFileSync(path.join(indexDir, "suburbs.bin"));
const stringsBuf = fs.readFileSync(path.join(indexDir, "strings.bin"));

const reader = new BinaryIndexReader(
  toArrayBuffer(roadNamesBuf),
  toArrayBuffer(corridorsBuf),
  toArrayBuffer(suburbsBuf),
  toArrayBuffer(stringsBuf),
  manifest,
);

const decoder = new TextDecoder();
const roadView = new DataView(
  roadNamesBuf.buffer,
  roadNamesBuf.byteOffset,
  roadNamesBuf.byteLength,
);
const roadCount = roadNamesBuf.byteLength / reader.roadEntryBytes;
let prevKey = "";
for (let i = 0; i < roadCount; i++) {
  const off = i * reader.roadEntryBytes;
  const nameOff = roadView.getUint32(off, true);
  const nameLen = roadView.getUint8(off + 4);
  const key = foldText(
    decoder.decode(stringsBuf.subarray(nameOff, nameOff + nameLen)),
  );
  assert(
    i === 0 || prevKey <= key,
    `road_names.bin sort order violation at index ${i}: "${prevKey}" > "${key}"`,
  );
  prevKey = key;
}

// 3. Clamping rate audit across numbers.bin
const numbersPath = path.join(indexDir, "numbers.bin");
const numbersFd = fs.openSync(numbersPath, "r");
try {
  const stride = reader.numberEntryBytes;
  const chunkRecords = 100_000;
  const chunkBuf = Buffer.allocUnsafe(chunkRecords * stride);
  let totalLeaves = 0;
  let clamped = 0;
  let filePos = 0;
  let bytesRead: number;
  while (
    (bytesRead = fs.readSync(numbersFd, chunkBuf, 0, chunkBuf.length, filePos)) >
    0
  ) {
    const view = new DataView(chunkBuf.buffer, chunkBuf.byteOffset, bytesRead);
    for (let off = 0; off + stride <= bytesRead; off += stride) {
      const dx = view.getInt16(off + 8, true);
      const dy = view.getInt16(off + 10, true);
      totalLeaves++;
      if (dx === 32767 || dx === -32767 || dy === 32767 || dy === -32767) {
        clamped++;
      }
    }
    filePos += bytesRead;
  }
  const clampedPct = (clamped / totalLeaves) * 100;
  assert(
    clampedPct < 0.05,
    `Excessive coordinate clamping: ${clamped}/${totalLeaves} (${clampedPct.toFixed(4)}%)`,
  );
  console.log(
    `✅ Structural integrity, SHA-256 & sort order verified (${totalLeaves.toLocaleString()} addresses, ${roadCount.toLocaleString()} roads, ${clampedPct.toFixed(4)}% clamped).`,
  );

  // 4. Landmark forward + reverse geocode checks via simulated HTTP 206 Range
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const rangeHdr = new Headers(init?.headers).get("Range") || "";
    const m = /^bytes=(\d+)-(\d+)$/.exec(rangeHdr);
    if (!m) return new Response("Bad Range", { status: 400 });
    const start = Number(m[1]);
    const end = Number(m[2]);
    const len = end - start + 1;
    const buf = Buffer.allocUnsafe(len);
    fs.readSync(numbersFd, buf, 0, len, start);
    return new Response(buf, {
      status: 206,
      headers: {
        "Content-Range": `bytes ${start}-${end}/${manifest.files["numbers.bin"].bytes}`,
      },
    });
  }) as typeof fetch;

  try {
    const client = new NZAddressSearch({
      buffers: {
        roadNames: toArrayBuffer(roadNamesBuf),
        corridors: toArrayBuffer(corridorsBuf),
        suburbs: toArrayBuffer(suburbsBuf),
        strings: toArrayBuffer(stringsBuf),
        manifest,
      },
    });

    const landmarks: Array<{ q: string; expectSuburb: string; expectPostcode: string }> = [
      { q: "100 George Street The Rocks", expectSuburb: "The Rocks", expectPostcode: "2000" },
      { q: "100 St Georges Terrace Perth", expectSuburb: "Perth", expectPostcode: "6000" },
      { q: "100 King William Street Adelaide", expectSuburb: "Adelaide", expectPostcode: "5000" },
      { q: "202 Flinders Street Melbourne", expectSuburb: "Melbourne", expectPostcode: "3000" },
    ];

    for (const lm of landmarks) {
      const res = await client.search(lm.q, 5);
      assert(res.corridors.length > 0, `No corridor match for "${lm.q}"`);
      const leaves = await client.loadNumbers(res.corridors[0]);
      const matched = matchLeaves(leaves, res.parsed.numberPart!);
      assert(matched.exact, `No exact number match for "${lm.q}"`);
      const addr = resolveAddress(res.corridors[0], matched.exact);
      assert(
        addr.suburb === lm.expectSuburb && addr.postcode === lm.expectPostcode,
        `Unexpected landmark result for "${lm.q}": ${addr.fullAddress}`,
      );
      assert(addr.geocodeType, `Missing geocodeType for "${lm.q}"`);
    }

    // Reverse geocode Canberra Parliament House
    const rev = await client.reverseGeocode(-35.3082, 149.1244, { maxResults: 1 });
    assert(!rev.outOfCoverage && rev.matches.length > 0, "Reverse geocode failed in Canberra");
    assert(rev.matches[0].distanceMeters < 500, `Unexpected Canberra reverse distance: ${rev.matches[0].distanceMeters}`);

    // Offshore NZ check -> 0 Range reads
    const offshore = await client.reverseGeocode(-41.290659, 174.78167);
    assert(offshore.outOfCoverage === true, "Expected Wellington to be outOfCoverage for AU index");
    assert(offshore.telemetry.rangeBytes === 0, "Expected 0 Range reads for offshore coordinate");

    console.log("✅ All public AU landmark, postcode, geocodeType, reverse-geocode, and offshore checks passed.");

    // 6. Parquet DataContract validation (@cosmkiwi/bun-polars v0.2.4)
    const auParquetPath = path.join(indexDir, "au-addresses.parquet");
    if (fs.existsSync(auParquetPath)) {
      using df = DataFrame.readParquet(auParquetPath, {
        columns: ["gnaf_pid", "street_name", "locality", "state", "lon", "lat", "mb_2026_code"],
      });
      const report = df.validate({
        name: "au-addresses-parquet",
        minRows: 14_000_000,
        maxRows: 25_000_000,
        columns: [
          { column: "gnaf_pid", dtype: "String", nullable: false, unique: true, noEmptyStrings: true },
          { column: "street_name", dtype: "String", nullable: false, noEmptyStrings: true },
          { column: "locality", dtype: "String", nullable: false, noEmptyStrings: true },
          {
            column: "state",
            dtype: "String",
            nullable: false,
            allowedValues: ["ACT", "NSW", "NT", "OT", "QLD", "SA", "TAS", "VIC", "WA"],
          },
          { column: "lon", dtype: "Float64", nullable: false, noNaN: true, noInf: true, min: 96, max: 169 },
          { column: "lat", dtype: "Float64", nullable: false, noNaN: true, noInf: true, min: -45, max: -8 },
          { column: "mb_2026_code", dtype: "String", maxNullPct: 0.01 },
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
      console.log(`✅ AU Parquet DataContract passed (${report.rowCount.toLocaleString()} rows, ${report.checks.length} checks).`);
    }
  } finally {
    globalThis.fetch = origFetch;
  }
} finally {
  fs.closeSync(numbersFd);
}
