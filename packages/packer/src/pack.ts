import path from "node:path";
import { exportLinzNzParquet, ingestLinzNzCsv } from "./ingest-linz-nz.js";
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
export { exportLinzNzParquet, ingestLinzNzCsv } from "./ingest-linz-nz.js";
export { writeBinaryIndex, type WriteIndexOptions } from "./write-index.js";

export interface PackOptions {
  /** Target country profile (default `"NZ"`). */
  country?: CountryCode;
  dataVersion?: string;
  /** Optional immutable subpath prefix recorded in manifest.json (e.g. "2026-10-LINZ"). */
  artifactPrefix?: string;
  /** Optional output path for the clean Zstd Parquet export (e.g. "./search_index/nz-addresses.parquet"). */
  parquetOut?: string;
}

export async function packAddresses(
  csvPath: string,
  outDir: string,
  options: PackOptions = {},
) {
  console.time("⏱️  Total Normalized Build Time");
  const country = options.country || "NZ";
  console.log(`Reading ${country} address data from: ${csvPath}`);

  if (country !== "NZ") {
    throw new Error(
      `Country ingestion adapter "${country}" is not implemented yet (AU G-NAF adapter scheduled for Phase 3).`,
    );
  }

  let parquetMeta: { file: string; bytes: number; sha256: string } | undefined;
  if (options.parquetOut) {
    const pqPath = path.resolve(options.parquetOut);
    console.log(`Writing Zstd Parquet export to: ${pqPath}`);
    parquetMeta = exportLinzNzParquet(csvPath, pqPath);
  }

  const { columns } = ingestLinzNzCsv(csvPath);
  writeBinaryIndex(columns, outDir, NZ_PROFILE, {
    dataVersion: options.dataVersion,
    artifactPrefix: options.artifactPrefix,
    parquetMeta,
  });

  console.timeEnd("⏱️  Total Normalized Build Time");
}
