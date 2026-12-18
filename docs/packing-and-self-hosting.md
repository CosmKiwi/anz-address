# Packing & Self-Hosting

`@cosmkiwi/anz-address-pack` compiles raw LINZ NZ CSVs (+ Stats NZ Meshblock 2026 WKB Parquet) and Australian G-NAF PSV directories into static `v4.0` binary indexes and Zstd Parquet exports using [`@cosmkiwi/bun-polars`](https://github.com/CosmKiwi/bun-polars) (requires **Bun >= 1.2**).

## 1. Fetching Upstream Datasets

- **New Zealand (LINZ `layer-123113`, CC BY 4.0):**
  ```bash
  LINZ_API_KEY=<key> bun run packages/packer/src/fetch-linz.ts ./data/linz/nz-addresses.csv
  ```
- **New Zealand Statistical Geographies (Stats NZ `layer-123519`, CC BY 4.0, annual):**
  ```bash
  STATS_NZ_API_KEY=<key> bun run packages/packer/src/fetch-meshblock-nz.ts ./data/reference/meshblock-2026.parquet
  ```
- **Australia (Open G-NAF GDA2020 PSVs, quarterly):**
  ```bash
  bun run packages/packer/src/fetch-gnaf.ts ./data/gnaf --clean-zip
  ```

## 2. Packing Binary Indexes + Zstd Parquet

```bash
# New Zealand (~5.4s with Stats NZ MB2026 spatial join; auto-detects data/reference/meshblock-2026.parquet)
bunx @cosmkiwi/anz-address-pack \
  --country nz \
  --input ./data/linz/nz-addresses.csv \
  --out ./search_index/nz \
  --data-version 2026-12-LINZ \
  --artifact-prefix 2026-12-LINZ-1 \
  --parquet-out ./search_index/nz/nz-addresses.parquet

# Australia (~24.5s for 16.15M principal rows + ABS Mesh Block 2026)
bunx @cosmkiwi/anz-address-pack \
  --country au \
  --input ./data/gnaf \
  --out ./search_index/au \
  --data-version 2026-11-GNAF \
  --artifact-prefix 2026-11-GNAF-1 \
  --parquet-out ./search_index/au/au-addresses.parquet
```

When `--parquet-out` is set, the packer writes the sorted Zstd Parquet (`rowGroupSize: 100_000`) first and reuses it directly to build the `v4.0` binary index, avoiding a second raw CSV/PSV scan.

## 3. Running Validation Gates

Before uploading to object storage, validate binary integrity, sort order, landmark search, and `@cosmkiwi/bun-polars` `DataContract` checks:

```bash
bun run validate:index   # Validates search_index/nz (22 or 46 DataContract checks)
bun run validate:au      # Validates search_index/au (29 DataContract checks)
bun run audit:coords     # Differential coordinate reconstruction audit across all NZ rows
```

## 4. Self-Hosting on R2 / S3 & Cloudflare Workers

### Static Object Storage Requirements
Any HTTP object store (Cloudflare R2, AWS S3, GCS, Nginx) works for `mode="local"` clients as long as it serves:
- **`Accept-Ranges: bytes`** and **`206 Partial Content`**
- **CORS:** `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods: GET, HEAD, OPTIONS`, `Access-Control-Allow-Headers: Range`, and `Access-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges`
- **Cache headers:** `manifest.json` with `max-age=300` (short-cached pointer); versioned `<artifact_prefix>/*` files with `public, max-age=31536000, immutable`.

### Atomic Upload to Cloudflare R2

```bash
# Zero-.env local upload using Wrangler browser OAuth:
bun run scripts/upload_r2_wrangler.ts ./search_index/nz --prefix v1
bun run scripts/upload_r2_wrangler.ts ./search_index/au --prefix au/v1

# Or S3-compatible CI upload (R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY):
bun run scripts/upload_r2.ts ./search_index/nz
```

### Deploying the Edge Worker
Configure your bucket and route in `packages/worker/wrangler.jsonc` and deploy with `wrangler deploy`. Point `AddressSearch`, `<AddressComplete />`, or `<anz-address-search>` at your own bucket (`dataUrl`) or Worker (`apiUrl`).
