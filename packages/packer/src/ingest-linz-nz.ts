import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  LazyFrame,
  type StringView,
  type TypedArrayResult,
} from "@cosmkiwi/bun-polars";
import type { CanonicalAddressColumns } from "./schema.js";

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
  const hasRoadNameSuffix = rawCols.includes("road_name_suffix");
  const hasPostcode = rawCols.includes("postcode");
  const hasGeocodeType = rawCols.includes("geocode_type_code");
  const hasReliability = rawCols.includes("geocode_reliability");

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
      lat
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
 * Exports a clean, analytics-ready Zstd Parquet file (`nz-addresses.parquet`)
 * from LINZ NZ Addresses CSV with parsed WGS84 `lon`/`lat` Float64 columns,
 * sorted by `(territorial_authority, suburb_locality, road_name, address_number)`
 * so DuckDB, Polars, and `@cosmkiwi/bun-polars` can prune row groups over HTTP Range.
 */
export function exportLinzNzParquet(
  csvPath: string,
  parquetPath: string,
): { file: string; bytes: number; sha256: string } {
  fs.mkdirSync(path.dirname(parquetPath), { recursive: true });

  using raw = LazyFrame.scanCsv(csvPath, { allStrings: true });
  const rawCols = raw.columns;
  const hasFullAddress = rawCols.includes("full_address");
  const hasFullRoadName = rawCols.includes("full_road_name");
  const hasRoadNameSuffix = rawCols.includes("road_name_suffix");
  const hasAddressNumberHigh = rawCols.includes("address_number_high");

  const sql = `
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
    ORDER BY
      territorial_authority,
      suburb_locality,
      road_name,
      address_number,
      address_number_suffix,
      unit,
      lon,
      lat
  `;

  using q = raw.sql(sql);
  q.sinkParquet(parquetPath, { compression: "zstd" });

  const buf = fs.readFileSync(parquetPath);
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  return {
    file: path.basename(parquetPath),
    bytes: buf.byteLength,
    sha256,
  };
}
