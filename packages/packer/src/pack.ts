import path from "node:path";
import {
  exportGnafAuParquet,
  ingestGnafAu,
  ingestGnafAuFromParquet,
  resolveGnafDirs,
} from "./ingest-gnaf-au.js";
import {
  exportLinzNzParquet,
  hasLinzExtraColumns,
  ingestLinzNzCsv,
  ingestLinzNzFromParquet,
} from "./ingest-linz-nz.js";
import {
  AU_PROFILE,
  NZ_PROFILE,
  foldSearchKey,
  type CountryCode,
} from "./schema.js";
import { writeBinaryIndex } from "./write-index.js";

export { foldSearchKey };
export {
  AU_PROFILE,
  GEOCODE_CODE_BY_NAME,
  GEOCODE_TYPE_MAP,
  GNAF_ATTRIBUTION,
  LINZ_ATTRIBUTION,
  NZ_PROFILE,
  toTitleCase,
  type CanonicalAddressColumns,
  type CountryCode,
  type CountryProfile,
} from "./schema.js";
export {
  exportGnafAuParquet,
  ingestGnafAu,
  ingestGnafAuFromParquet,
  resolveGnafDirs,
  type GnafDirs,
} from "./ingest-gnaf-au.js";
export {
  exportLinzNzParquet,
  ingestLinzNzCsv,
  ingestLinzNzFromParquet,
  type ExportLinzParquetOptions,
} from "./ingest-linz-nz.js";
export { geoJsonToWkb, packWkbColumn } from "./wkb.js";
export { writeBinaryIndex, type WriteIndexOptions } from "./write-index.js";

export interface PackOptions {
  /** Target country profile (default `"NZ"`). */
  country?: CountryCode;
  dataVersion?: string;
  /** Optional immutable subpath prefix recorded in manifest.json (e.g. "2026-10-LINZ"). */
  artifactPrefix?: string;
  /** Optional output path for the clean Zstd Parquet export (e.g. "./search_index/nz/nz-addresses.parquet"). */
  parquetOut?: string;
  /**
   * Optional path to Stats NZ Meshblock Higher Geographies 2026 WKB Parquet
   * (`data/reference/meshblock-2026.parquet`) to enrich `nz-addresses.parquet`
   * via `@cosmkiwi/bun-polars` `SpatialIndex`.
   */
  meshblockParquet?: string;
}

export async function packAddresses(
  csvPath: string,
  outDir: string,
  options: PackOptions = {},
) {
  console.time("⏱️  Total Normalized Build Time");
  const country = (options.country || "NZ").toUpperCase() as CountryCode;
  console.log(`Reading ${country} address data from: ${csvPath}`);

  if (country !== "NZ" && country !== "AU") {
    throw new Error(`Unsupported country ingestion adapter: "${country}"`);
  }

  let parquetPathResolved: string | undefined;
  let parquetMeta: { file: string; bytes: number; sha256: string } | undefined;
  if (options.parquetOut) {
    parquetPathResolved = path.resolve(options.parquetOut);
    console.log(`Writing Zstd Parquet export to: ${parquetPathResolved}`);
    parquetMeta =
      country === "AU"
        ? exportGnafAuParquet(csvPath, parquetPathResolved)
        : exportLinzNzParquet(csvPath, parquetPathResolved, {
            meshblockParquet: options.meshblockParquet,
          });
  }

  const { columns } =
    country === "AU"
      ? parquetPathResolved
        ? ingestGnafAuFromParquet(parquetPathResolved)
        : ingestGnafAu(csvPath)
      : parquetPathResolved && !hasLinzExtraColumns(csvPath)
        ? ingestLinzNzFromParquet(parquetPathResolved)
        : ingestLinzNzCsv(csvPath);
  writeBinaryIndex(
    columns,
    outDir,
    country === "AU" ? AU_PROFILE : NZ_PROFILE,
    {
      dataVersion: options.dataVersion,
      artifactPrefix: options.artifactPrefix,
      parquetMeta,
    },
  );

  console.timeEnd("⏱️  Total Normalized Build Time");
}
