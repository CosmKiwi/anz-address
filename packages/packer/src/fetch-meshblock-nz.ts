/**
 * Fetches Stats NZ "Meshblock Higher Geographies 2026" (Layer 123519, CC BY 4.0)
 * via WFS 2.0.0 (`srsName=EPSG:4326`, paged GeoJSON) and writes a cached Zstd
 * WKB Parquet reference layer (`data/reference/meshblock-2026.parquet`) for
 * `@cosmkiwi/bun-polars` `SpatialIndex` point-in-polygon enrichment.
 *
 * Usage:
 *   STATS_NZ_API_KEY=<key> bun run packages/packer/src/fetch-meshblock-nz.ts [outPath]
 */
import fs from "node:fs";
import path from "node:path";
import { DataFrame } from "@cosmkiwi/bun-polars";
import { geoJsonToWkb, packWkbColumn, type GeoJsonPolygonal } from "./wkb.js";

const API_KEY = process.env.STATS_NZ_API_KEY?.trim();
const LAYER_ID = "123519";
const TYPE_NAME = `datafinder.stats.govt.nz:layer-${LAYER_ID}`;
const PAGE_SIZE = 5000;
const MAX_RETRIES = 4;

const outPath = path.resolve(
  process.argv[2] || "./data/reference/meshblock-2026.parquet",
);

if (!API_KEY) {
  console.error(
    "❌ Missing STATS_NZ_API_KEY environment variable.\n" +
      "   Get a free Stats NZ Geographic Data Service key at https://datafinder.stats.govt.nz/\n" +
      "   and pass it inline (no .env file required).",
  );
  process.exit(1);
}

const BASE = `https://datafinder.stats.govt.nz/services;key=${API_KEY}/wfs/layer-${LAYER_ID}`;

async function fetchWithRetry(url: string, label: string): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "cosmkiwi-anz-address-packer/0.4" },
        signal: AbortSignal.timeout(120_000),
      });
      if (res.ok) return res;
      const body = (await res.text()).slice(0, 300);
      throw new Error(`HTTP ${res.status} ${res.statusText}: ${body}`);
    } catch (err) {
      lastErr = err;
      console.warn(
        `⚠️  Attempt ${attempt}/${MAX_RETRIES} failed for ${label}: ${err instanceof Error ? err.message : String(err)}`,
      );
      if (attempt < MAX_RETRIES) {
        await new Promise((r) => setTimeout(r, 2000 * attempt));
      }
    }
  }
  throw lastErr;
}

function strOrNull(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

function scanLonBounds(
  geom: GeoJsonPolygonal,
  bounds: { minLon: number; maxLon: number; minLat: number; maxLat: number },
) {
  const visitRing = (ring: readonly (readonly number[])[]) => {
    for (let i = 0; i < ring.length; i++) {
      const lon = ring[i][0];
      const lat = ring[i][1];
      if (lon < bounds.minLon) bounds.minLon = lon;
      if (lon > bounds.maxLon) bounds.maxLon = lon;
      if (lat < bounds.minLat) bounds.minLat = lat;
      if (lat > bounds.maxLat) bounds.maxLat = lat;
    }
  };
  if (geom.type === "Polygon") {
    for (const ring of geom.coordinates) visitRing(ring);
  } else if (geom.type === "MultiPolygon") {
    for (const poly of geom.coordinates) {
      for (const ring of poly) visitRing(ring);
    }
  }
}

async function main() {
  const t0 = performance.now();
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  // 1. Preflight resultType=hits check
  const hitsUrl =
    `${BASE}?service=WFS&version=2.0.0&request=GetFeature` +
    `&typeNames=${encodeURIComponent(TYPE_NAME)}&resultType=hits`;
  const hitsRes = await fetchWithRetry(hitsUrl, "WFS hits preflight");
  const hitsXml = await hitsRes.text();
  const hitsMatch = hitsXml.match(/numberMatched="(\d+)"/);
  const expectedTotal = hitsMatch ? Number(hitsMatch[1]) : undefined;
  console.log(
    `🔍 Stats NZ layer-${LAYER_ID} preflight: ${expectedTotal?.toLocaleString() ?? "unknown"} total features`,
  );

  // 2. Paged GeoJSON fetch (EPSG:4326) -> columnar arrays + ISO WKB
  const mb2026Code: string[] = [];
  const sa12026Code: (string | null)[] = [];
  const sa22026Code: (string | null)[] = [];
  const sa2Name: (string | null)[] = [];
  const sa32026Code: (string | null)[] = [];
  const ta2026Code: (string | null)[] = [];
  const taName: (string | null)[] = [];
  const regc2025Code: (string | null)[] = [];
  const regcName: (string | null)[] = [];
  const urbanRural: (string | null)[] = [];
  const urbanRuralIndicator: (string | null)[] = [];
  const landwater: (string | null)[] = [];
  const wkbs: Uint8Array[] = [];

  let totalFetched = 0;
  let skippedNullGeom = 0;
  const bounds = {
    minLon: Infinity,
    maxLon: -Infinity,
    minLat: Infinity,
    maxLat: -Infinity,
  };

  for (let startIndex = 0; ; startIndex += PAGE_SIZE) {
    const pageUrl =
      `${BASE}?service=WFS&version=2.0.0&request=GetFeature` +
      `&typeNames=${encodeURIComponent(TYPE_NAME)}` +
      `&outputFormat=application/json` +
      `&srsName=EPSG:4326` +
      `&count=${PAGE_SIZE}&startIndex=${startIndex}`;

    const res = await fetchWithRetry(pageUrl, `WFS page startIndex=${startIndex}`);
    const page = (await res.json()) as {
      features?: Array<{
        geometry?: GeoJsonPolygonal | null;
        properties?: Record<string, unknown>;
      }>;
    };

    const features = page.features ?? [];
    if (features.length === 0) break;
    totalFetched += features.length;

    for (const f of features) {
      const wkb = geoJsonToWkb(f.geometry);
      if (!wkb) {
        skippedNullGeom++;
        continue;
      }
      const p = f.properties ?? {};
      const code = strOrNull(p.MB2026_V1_00);
      if (!code) {
        skippedNullGeom++;
        continue;
      }

      scanLonBounds(f.geometry!, bounds);
      mb2026Code.push(code);
      sa12026Code.push(strOrNull(p.SA12026_V1_00));
      sa22026Code.push(strOrNull(p.SA22026_V1_00));
      sa2Name.push(strOrNull(p.SA22026_V1_00_NAME));
      sa32026Code.push(strOrNull(p.SA32026_V1_00));
      ta2026Code.push(strOrNull(p.TA2026_V1_00));
      taName.push(strOrNull(p.TA2026_V1_00_NAME));
      regc2025Code.push(strOrNull(p.REGC2025_V1_00));
      regcName.push(strOrNull(p.REGC2025_V1_00_NAME));
      urbanRural.push(strOrNull(p.UR2026_V1_00));
      urbanRuralIndicator.push(strOrNull(p.IUR2026_V1_00_NAME));
      landwater.push(strOrNull(p.LANDWATER_NAME));
      wkbs.push(wkb);
    }

    console.log(
      `  📥 startIndex=${startIndex}: +${features.length} features (valid=${wkbs.length.toLocaleString()}, skipped_null_geom=${skippedNullGeom})`,
    );
    if (features.length < PAGE_SIZE) break;
  }

  if (expectedTotal && totalFetched !== expectedTotal) {
    throw new Error(
      `WFS pagination mismatch: fetched ${totalFetched} features, preflight reported ${expectedTotal}`,
    );
  }

  console.log(
    `📐 Coordinate bounds: lon=[${bounds.minLon.toFixed(4)}, ${bounds.maxLon.toFixed(4)}], lat=[${bounds.minLat.toFixed(4)}, ${bounds.maxLat.toFixed(4)}]`,
  );

  // 3. Build DataFrame with PackedBinaryColumnInput WKB and write Zstd Parquet
  const packedWkb = packWkbColumn(wkbs);
  using df = DataFrame.fromColumns({
    mb_2026_code: mb2026Code,
    sa1_2026_code: sa12026Code,
    sa2_2026_code: sa22026Code,
    sa2_name: sa2Name,
    sa3_2026_code: sa32026Code,
    ta_2026_code: ta2026Code,
    ta_name: taName,
    regc_2025_code: regc2025Code,
    regc_name: regcName,
    urban_rural: urbanRural,
    urban_rural_indicator: urbanRuralIndicator,
    landwater: landwater,
    geom_wkb: packedWkb,
  });

  // 4. Validate reference contract before writing
  const report = df.validate({
    name: "stats-nz-meshblock-2026",
    minRows: 50_000,
    maxRows: 70_000,
    columns: [
      { column: "mb_2026_code", dtype: "String", nullable: false, unique: true, noEmptyStrings: true },
      { column: "sa2_2026_code", dtype: "String", nullable: false },
      { column: "geom_wkb", dtype: "Binary", nullable: false },
    ],
  });
  if (!report.valid) {
    const failed = report.checks.filter((c) => !c.passed);
    throw new Error(`Meshblock reference contract failed: ${JSON.stringify(failed, null, 2)}`);
  }

  df.writeParquet(outPath, {
    compression: "zstd",
    compressionLevel: 3,
    rowGroupSize: 10_000,
  });

  const mb = (fs.statSync(outPath).size / 1024 / 1024).toFixed(2);
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  console.log(
    `✅ Wrote ${df.height.toLocaleString()} Stats NZ 2026 meshblocks (${mb} MB Zstd WKB Parquet) -> ${outPath} in ${secs}s`,
  );
}

main().catch((err) => {
  console.error("❌ Stats NZ Meshblock fetch failed:", err);
  process.exit(1);
});
