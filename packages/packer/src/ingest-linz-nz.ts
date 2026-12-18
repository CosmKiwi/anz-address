import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  DataFrame,
  LazyFrame,
  SpatialIndex,
  type StringView,
  type TypedArrayResult,
} from "@cosmkiwi/bun-polars";
import type { CanonicalAddressColumns } from "./schema.js";

function hashFileSha256(filePath: string): { bytes: number; sha256: string } {
  const stat = fs.statSync(filePath);
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(4 * 1024 * 1024);
    let bytesRead: number;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return { bytes: stat.size, sha256: hash.digest("hex") };
}

/**
 * Ingests LINZ NZ Addresses CSV (layer-123113) via Rust Polars SQL into
 * canonical pre-sorted columnar buffers ready for `writeBinaryIndex()`.
 *
 * Also supports optional `postcode`, `geocode_type_code`, and `geocode_reliability`
 * columns when present in an enriched/custom CSV.
 */
export function ingestLinzNzCsv(csvPath: string): {
  columns: CanonicalAddressColumns;
  rowCount: number;
} {
  using raw = LazyFrame.scanCsv(csvPath, { allStrings: true });
  const rawCols = raw.columns;
  const hasAddressId = rawCols.includes("address_id");
  const hasRoadNameSuffix = rawCols.includes("road_name_suffix");
  const hasPostcode = rawCols.includes("postcode");
  const hasGeocodeType = rawCols.includes("geocode_type_code");
  const hasReliability = rawCols.includes("geocode_reliability");

  const addressIdExpr = hasAddressId
    ? `COALESCE(TRY_CAST(address_id AS BIGINT), 0)`
    : `0`;
  const suffixExpr = hasRoadNameSuffix
    ? `TRIM(COALESCE(road_name_suffix, ''))`
    : `''`;
  const postcodeExpr = hasPostcode
    ? `COALESCE(TRY_CAST(postcode AS INTEGER), 0)`
    : `0`;
  const geocodeTypeExpr = hasGeocodeType
    ? `COALESCE(TRY_CAST(geocode_type_code AS INTEGER), 0)`
    : `0`;
  const reliabilityExpr = hasReliability
    ? `COALESCE(TRY_CAST(geocode_reliability AS INTEGER), 0)`
    : `0`;

  const sql = `
    WITH parsed AS (
      SELECT
        ${addressIdExpr} AS address_id,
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
        UPPER(LEFT(TRIM(COALESCE(address_number_suffix, '')), 1)) AS sfx,
        ${postcodeExpr} AS raw_postcode,
        ${geocodeTypeExpr} AS raw_gt,
        ${reliabilityExpr} AS raw_rel
      FROM self
      WHERE address_lifecycle = 'Current'
    ),
    clean AS (
      SELECT
        address_id,
        road_name,
        road_name_type,
        road_name_suffix,
        suburb_locality,
        town_city,
        territorial_authority,
        CASE WHEN raw_lon < 0 THEN raw_lon + 360.0 ELSE raw_lon END AS lon,
        lat,
        CAST(CASE WHEN raw_num >= 0 AND raw_num <= 65535 THEN raw_num ELSE 0 END AS USMALLINT) AS num,
        CAST(CASE WHEN raw_unit >= 0 AND raw_unit <= 65535 THEN raw_unit ELSE 0 END AS USMALLINT) AS unit,
        CAST(CASE WHEN raw_postcode > 0 AND raw_postcode <= 9999 THEN raw_postcode ELSE 0 END AS USMALLINT) AS postcode,
        CAST(
          ((CASE WHEN raw_rel >= 0 AND raw_rel <= 6 THEN raw_rel ELSE 0 END) * 32)
          + (CASE WHEN raw_gt >= 0 AND raw_gt <= 31 THEN raw_gt ELSE 0 END)
          AS UTINYINT
        ) AS geocode_meta,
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
      postcode,
      geocode_meta,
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
      lat,
      address_id
  `;

  using filtered = raw.sql(sql);
  using df = filtered.collect();
  const rowCount = df.height;
  console.log(`Ingesting ${rowCount.toLocaleString()} current addresses...`);
  const cols = df.toColumnar();

  return {
    rowCount,
    columns: {
      roadName: cols.road_name as StringView,
      roadType: cols.road_name_type as StringView,
      roadSuffix: cols.road_name_suffix as StringView,
      suburb: cols.suburb_locality as StringView,
      cityOrState: cols.town_city as StringView,
      ta: cols.territorial_authority as StringView,
      sfx: cols.sfx as StringView,
      lon: (cols.lon as TypedArrayResult).data as Float64Array,
      lat: (cols.lat as TypedArrayResult).data as Float64Array,
      num: (cols.num as TypedArrayResult).data as Uint16Array,
      unit: (cols.unit as TypedArrayResult).data as Uint16Array,
      postcode: (cols.postcode as TypedArrayResult).data as Uint16Array,
      geocodeMeta: (cols.geocode_meta as TypedArrayResult).data as Uint8Array,
    },
  };
}

/**
 * Fast-path: ingests canonical NZ binary-index columns directly from a freshly
 * exported `nz-addresses.parquet` instead of re-parsing the raw LINZ CSV.
 */
export function ingestLinzNzFromParquet(parquetPath: string): {
  columns: CanonicalAddressColumns;
  rowCount: number;
} {
  using pq = LazyFrame.scanParquet(parquetPath);

  const sql = `
    SELECT
      road_name,
      road_name_type,
      road_name_suffix,
      suburb_locality,
      town_city,
      territorial_authority,
      CASE WHEN lon < 0 THEN lon + 360.0 ELSE lon END AS lon,
      lat,
      CAST(CASE WHEN address_number >= 0 AND address_number <= 65535 THEN address_number ELSE 0 END AS USMALLINT) AS num,
      CAST(
        CASE
          WHEN COALESCE(TRY_CAST(unit AS INTEGER), 0) >= 0 AND COALESCE(TRY_CAST(unit AS INTEGER), 0) <= 65535
          THEN COALESCE(TRY_CAST(unit AS INTEGER), 0)
          ELSE 0
        END AS USMALLINT
      ) AS unit,
      CAST(0 AS USMALLINT) AS postcode,
      CAST(0 AS UTINYINT) AS geocode_meta,
      UPPER(LEFT(TRIM(COALESCE(address_number_suffix, '')), 1)) AS sfx
    FROM self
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
      lat,
      address_id
  `;

  using filtered = pq.sql(sql);
  using df = filtered.collect();
  const rowCount = df.height;
  console.log(`Ingesting ${rowCount.toLocaleString()} current addresses (from Parquet)...`);
  const cols = df.toColumnar();

  return {
    rowCount,
    columns: {
      roadName: cols.road_name as StringView,
      roadType: cols.road_name_type as StringView,
      roadSuffix: cols.road_name_suffix as StringView,
      suburb: cols.suburb_locality as StringView,
      cityOrState: cols.town_city as StringView,
      ta: cols.territorial_authority as StringView,
      sfx: cols.sfx as StringView,
      lon: (cols.lon as TypedArrayResult).data as Float64Array,
      lat: (cols.lat as TypedArrayResult).data as Float64Array,
      num: (cols.num as TypedArrayResult).data as Uint16Array,
      unit: (cols.unit as TypedArrayResult).data as Uint16Array,
      postcode: (cols.postcode as TypedArrayResult).data as Uint16Array,
      geocodeMeta: (cols.geocode_meta as TypedArrayResult).data as Uint8Array,
    },
  };
}

/**
 * Checks whether a LINZ CSV contains optional enrichment columns not stored in
 * the base `nz-addresses.parquet` schema.
 */
export function hasLinzExtraColumns(csvPath: string): boolean {
  using raw = LazyFrame.scanCsv(csvPath, { allStrings: true });
  const rawCols = raw.columns;
  return (
    rawCols.includes("postcode") ||
    rawCols.includes("geocode_type_code") ||
    rawCols.includes("geocode_reliability")
  );
}

export interface ExportLinzParquetOptions {
  /**
   * Optional path to cached Stats NZ Meshblock Higher Geographies 2026 WKB Parquet
   * (`data/reference/meshblock-2026.parquet`). When provided, performs a single parallel
   * `SpatialIndex` point-in-polygon pass + `LEFT JOIN` to attach `mb_2026_code`, `sa1_2026_code`,
   * `sa2_2026_code`, `sa2_name`, `sa3_2026_code`, `ta_2026_code`, `ta_name`, `regc_2025_code`,
   * `regc_name`, `urban_rural`, `urban_rural_indicator`, and `landwater`.
   */
  meshblockParquet?: string;
}

/**
 * Exports a clean, analytics-ready Zstd Parquet file (`nz-addresses.parquet`)
 * from LINZ NZ Addresses CSV with parsed WGS84 `lon`/`lat` Float64 columns,
 * optionally enriched with Stats NZ Meshblock Higher Geographies 2026,
 * sorted by `(territorial_authority, suburb_locality, road_name, address_number)`
 * so DuckDB, Polars, and `@cosmkiwi/bun-polars` can prune row groups over HTTP Range.
 */
export function exportLinzNzParquet(
  csvPath: string,
  parquetPath: string,
  options: ExportLinzParquetOptions = {},
): { file: string; bytes: number; sha256: string } {
  fs.mkdirSync(path.dirname(parquetPath), { recursive: true });

  using raw = LazyFrame.scanCsv(csvPath, { allStrings: true });
  const rawCols = raw.columns;
  const hasFullAddress = rawCols.includes("full_address");
  const hasFullRoadName = rawCols.includes("full_road_name");
  const hasRoadNameSuffix = rawCols.includes("road_name_suffix");
  const hasAddressNumberHigh = rawCols.includes("address_number_high");

  const baseSql = `
    WITH parsed AS (
      SELECT
        TRY_CAST(address_id AS BIGINT) AS address_id,
        ${hasFullAddress ? `TRIM(COALESCE(full_address, ''))` : `NULL`} AS full_address,
        TRIM(COALESCE(unit, '')) AS unit,
        TRY_CAST(address_number AS INTEGER) AS address_number,
        TRIM(COALESCE(address_number_suffix, '')) AS address_number_suffix,
        ${hasAddressNumberHigh ? `TRY_CAST(address_number_high AS INTEGER)` : `CAST(NULL AS INTEGER)`} AS address_number_high,
        TRIM(COALESCE(road_name, '')) AS road_name,
        TRIM(COALESCE(road_name_type, '')) AS road_name_type,
        ${hasRoadNameSuffix ? `TRIM(COALESCE(road_name_suffix, ''))` : `''`} AS road_name_suffix,
        ${hasFullRoadName ? `TRIM(COALESCE(full_road_name, ''))` : `TRIM(CONCAT_WS(' ', TRIM(COALESCE(road_name, '')), TRIM(COALESCE(road_name_type, ''))))`} AS full_road_name,
        TRIM(COALESCE(suburb_locality, '')) AS suburb_locality,
        TRIM(COALESCE(town_city, '')) AS town_city,
        TRIM(COALESCE(territorial_authority, '')) AS territorial_authority,
        TRY_CAST(SPLIT_PART(REPLACE(REPLACE(shape, 'POINT (', ''), ')', ''), ' ', 1) AS DOUBLE) AS lon,
        TRY_CAST(SPLIT_PART(REPLACE(REPLACE(shape, 'POINT (', ''), ')', ''), ' ', 2) AS DOUBLE) AS lat
      FROM self
      WHERE address_lifecycle = 'Current'
    )
    SELECT *
    FROM parsed
    WHERE road_name != '' AND lon IS NOT NULL AND lat IS NOT NULL
  `;

  const mbPath = options.meshblockParquet
    ? path.resolve(options.meshblockParquet)
    : undefined;

  if (mbPath && fs.existsSync(mbPath)) {
    const t0 = performance.now();
    using baseLf = raw.sql(baseSql);
    using baseDf = baseLf.collect();

    // Build & dispose the 57.5k-polygon R-Tree in a tight scope so memory is freed before JOIN
    const matchedDf = (() => {
      using mbGeomDf = DataFrame.readParquet(mbPath, {
        columns: ["mb_2026_code", "geom_wkb"],
      });
      using idx = SpatialIndex.fromDataFrame(mbGeomDf, {
        idCol: "mb_2026_code",
        geomCol: "geom_wkb",
      });
      return idx.matchPoints(baseDf, "lon", "lat", "mb_2026_code");
    })();

    try {
      using statsDf = matchedDf.sql(
        `SELECT COUNT(mb_2026_code) AS matched, COUNT(*) AS total FROM self`,
      );
      const statsRow = statsDf.row(0);
      const matchedCount = Number(statsRow.matched ?? 0);
      const totalCount = Number(statsRow.total ?? 0);
      const pct = totalCount > 0 ? ((matchedCount / totalCount) * 100).toFixed(3) : "0.000";
      console.log(
        `🗺️  Stats NZ Meshblock 2026 spatial join: ${matchedCount.toLocaleString()}/${totalCount.toLocaleString()} matched (${pct}%) in ${((performance.now() - t0) / 1000).toFixed(2)}s`,
      );

      using mbAttrs = LazyFrame.scanParquet(mbPath);
      using enriched = LazyFrame.sql(
        `
        SELECT
          a.address_id,
          a.full_address,
          a.unit,
          a.address_number,
          a.address_number_suffix,
          a.address_number_high,
          a.road_name,
          a.road_name_type,
          a.road_name_suffix,
          a.full_road_name,
          a.suburb_locality,
          a.town_city,
          a.territorial_authority,
          a.lon,
          a.lat,
          a.mb_2026_code,
          m.sa1_2026_code,
          m.sa2_2026_code,
          m.sa2_name,
          m.sa3_2026_code,
          m.ta_2026_code,
          m.ta_name,
          m.regc_2025_code,
          m.regc_name,
          m.urban_rural,
          m.urban_rural_indicator,
          m.landwater
        FROM addr a
        LEFT JOIN mb m ON a.mb_2026_code = m.mb_2026_code
        ORDER BY
          a.territorial_authority,
          a.suburb_locality,
          a.road_name,
          a.address_number,
          a.address_number_suffix,
          a.unit,
          a.lon,
          a.lat,
          a.address_id
        `,
        { addr: matchedDf, mb: mbAttrs },
      );

      enriched.sinkParquet(parquetPath, {
        compression: "zstd",
        compressionLevel: 3,
        rowGroupSize: 100_000,
      });
    } finally {
      matchedDf.dispose();
    }
  } else {
    using q = raw.sql(`
      ${baseSql}
      ORDER BY
        territorial_authority,
        suburb_locality,
        road_name,
        address_number,
        address_number_suffix,
        unit,
        lon,
        lat,
        address_id
    `);
    q.sinkParquet(parquetPath, {
      compression: "zstd",
      compressionLevel: 3,
      rowGroupSize: 100_000,
    });
  }

  const { bytes, sha256 } = hashFileSha256(parquetPath);
  return {
    file: path.basename(parquetPath),
    bytes,
    sha256,
  };
}
