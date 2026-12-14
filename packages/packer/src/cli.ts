#!/usr/bin/env bun
import path from "node:path";
import { Command } from "commander";
import { packAddresses } from "./pack.js";

const program = new Command();

program
  .name("nz-address-pack")
  .description("Pack LINZ NZ Addresses CSV into static v4.0 binary range-request index (+ optional Zstd Parquet)")
  .option("-i, --input <path>", "Path to LINZ nz-addresses.csv", "./data/linz/nz-addresses.csv")
  .option("-o, --out <dir>", "Output directory for binary artifacts", "./search_index")
  .option("--data-version <tag>", "Dataset version tag (e.g. 2026-12-LINZ)")
  .option("--artifact-prefix <prefix>", "Immutable artifact subpath written to manifest.json")
  .option("--parquet-out <path>", "Optional output path for clean Zstd Parquet export (e.g. ./search_index/nz-addresses.parquet)")
  .action(async (opts) => {
    const inputPath = path.resolve(opts.input);
    const outDir = path.resolve(opts.out);
    console.log(`Target input: ${inputPath}`);
    console.log(`Target output: ${outDir}`);
    await packAddresses(inputPath, outDir, {
      dataVersion: opts.dataVersion,
      artifactPrefix: opts.artifactPrefix,
      parquetOut: opts.parquetOut,
    });
  });

program.parseAsync(process.argv).catch((err) => {
  console.error("❌ Build failed:", err);
  process.exit(1);
});
