#!/usr/bin/env bun
import path from "node:path";
import { Command } from "commander";
import { packAddresses } from "./pack.js";

const program = new Command();

program
  .name("nz-address-pack")
  .description("Pack LINZ NZ Addresses CSV or AU G-NAF PSV directory into static v4.0 binary range-request index (+ optional Zstd Parquet)")
  .option("-c, --country <code:nz|au>", "Target country adapter (nz | au)", "nz")
  .option("-i, --input <path>", "Path to LINZ CSV or G-NAF root directory")
  .option("-o, --out <dir>", "Output directory for binary artifacts")
  .option("--data-version <tag>", "Dataset version tag (e.g. 2026-12-LINZ or 2026-11-GNAF)")
  .option("--artifact-prefix <prefix>", "Immutable artifact subpath written to manifest.json")
  .option("--parquet-out <path>", "Optional output path for clean Zstd Parquet export")
  .action(async (opts) => {
    const country = String(opts.country || "nz").toUpperCase();
    if (country !== "NZ" && country !== "AU") {
      throw new Error(`Invalid --country "${opts.country}". Expected "nz" or "au".`);
    }
    const defaultInput = country === "AU" ? "./data/gnaf" : "./data/linz/nz-addresses.csv";
    const defaultOut = country === "AU" ? "./search_index/au" : "./search_index/nz";
    const inputPath = path.resolve(opts.input || defaultInput);
    const outDir = path.resolve(opts.out || defaultOut);
    console.log(`Target country: ${country}`);
    console.log(`Target input: ${inputPath}`);
    console.log(`Target output: ${outDir}`);
    await packAddresses(inputPath, outDir, {
      country,
      dataVersion: opts.dataVersion,
      artifactPrefix: opts.artifactPrefix,
      parquetOut: opts.parquetOut,
    });
  });

program.parseAsync(process.argv).catch((err) => {
  console.error("❌ Build failed:", err);
  process.exit(1);
});
