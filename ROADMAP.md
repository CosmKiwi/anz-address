# Roadmap

This document tracks what has shipped (`v0.1.x` – `v0.3.4`) and the planned phases for the `anz-address` parent/sibling package split, NZ spatial enrichment, and future polish.

---

## Shipped (`v0.1.x` – `v0.3.4`)

- **Core Engine (`@cosmkiwi/nz-address`):**
  - Zero-dependency `O(log N)` binary reader supporting both **`v3.0`–`v3.2`** and **`v4.0`** multi-country schemas (`12 B` `road_names.bin`, `16 B` `corridors.bin` with `u16 typeId`, `16 B` `suburbs.bin` with `u16 primaryPostcode` hint, `12 B` `numbers.bin` with `u16 unit`, `u16 postcode`, and `u8 geocodeMeta`).
  - Natural single-box query parser (`parseAddressQuery` supporting up to 5-digit high-rise unit numbers), `maxNum` Stage 1 corridor pruning, bounded Damerau-Levenshtein typo fallback, and NZ aliases (`SH1`–`SH99`, `Mt`/`Pt`/`Saint`, Māori/English dual city names, NFD macron folding).
  - Programmatic `DatasetMetadata` (`client.metadata`, `client.datasetVersion`, `client.schemaVersion`).
  - Country-agnostic reverse geocoding (`reverseGeocode`) using manifest bounds for 0-read offshore short-circuiting.
  - Verified differential coordinate accuracy:
    - **NZ (2.43M LINZ):** **p50 = `0.389 m`**, **p99.9 = `0.716 m`**, **`99.9995% < 1 m`**.
    - **AU (16.15M G-NAF):** **p50 = `0.406 m`**, **p99 = `0.713 m`**, **`99.9895%` un-clamped**.
- **UI Components (`@cosmkiwi/nz-address-svelte`, `@cosmkiwi/nz-address-elements`):**
  - Svelte 5 (`<AddressComplete />`) and zero-dependency Shadow DOM Web Component (`<nz-address-search>`, `43.5 KB` standalone bundle).
  - Dual execution modes: **Local Client** (default, lazy-loads on focus + HTTP 206 Range) and **Edge Worker** (`mode="edge"` / `apiUrl`, **0 KB** client binary download).
  - Auto-detected `ⓘ` attribution footer (`showAttribution` / `show-attribution`) displaying verbatim LINZ CC BY 4.0 or G-NAF EULA attribution.
- **Multi-Country Cloudflare Edge Worker & MCP Server (`@cosmkiwi/nz-address-worker`):**
  - Single config-driven Worker serving **18.59M trans-Tasman addresses** across three live surfaces:
    - **https://cosm.kiwi/nz-address/** (`2.43M` LINZ, `v1/`, `nz-addresses.parquet` `45.7 MB` Zstd, `nz_address_*` MCP)
    - **https://cosm.kiwi/au-address/** (`16.15M` G-NAF, `au/v1/`, `au-addresses.parquet` `243.9 MB` Zstd with 100% ABS Mesh Block 2026, `au_address_*` MCP)
    - **https://cosm.kiwi/anz-address/** (parallel NZ + AU Edge search with optional `bias=NZ|AU`, bbox-routed reverse geocoding, `anz_address_*` MCP)
  - Strict cross-country file isolation, atomic manifest-pinned Parquet routing (`max-age=300` latest alias + `max-age=31536000, immutable` versioned snapshots), and Workers Observability invocation logs.
- **Native Rust/Polars Packer (`@cosmkiwi/nz-address-pack`):**
  - Powered by [`@cosmkiwi/bun-polars`](https://github.com/CosmKiwi/bun-polars) (`0.2.1`) — country-agnostic `write-index.ts` + `ingest-linz-nz.ts` (**`3.2s`** for 2.43M NZ binary + Parquet) and `ingest-gnaf-au.ts` (**`27.3s`** for 16.15M AU binary + MB2026 Parquet).
  - Synthetic CI round-trip tests for both NZ (`pack.test.ts`) and AU (`gnaf.test.ts`), plus `v3.2 ↔ v4.0` serialized compatibility matrix (`compat.test.ts`) and 9 production-hardening suites (`test_hardening.ts`).
- **CI, Releases & Automated Data Syncs:**
  - Protected `main` CI, tag-driven Keyless OIDC Trusted Publishing (`release.yml`) that publishes npm packages + uploads the standalone Web Component bundle to R2 + deploys the Cloudflare Worker in one shot.
  - Weekly Saturday LINZ sync (`update-linz-index.yml`), quarterly AU G-NAF sync (`update-gnaf-index.yml` + `fetch-gnaf.ts`), and zero-`.env` local OAuth R2 uploader (`scripts/upload_r2_wrangler.ts`).

---

## Next (`v0.4.0`) — `anz-address` Parent Architecture, Sibling Wrappers & Repo Rename

See [docs/anz-package-design.md](./docs/anz-package-design.md) for the full component prop matrix and migration spec.

1. **Parent Package Consolidation (`@cosmkiwi/anz-address*`):**
   - Move the shared engine, Svelte 5 component, Web Component, and packer into `@cosmkiwi/anz-address`, `@cosmkiwi/anz-address-svelte`, `@cosmkiwi/anz-address-elements` (`<anz-address-search>`), and `@cosmkiwi/anz-address-pack`.
   - Support `country: "nz" | "au" | "anz"`, **`mode: "local" | "edge"` (default `"local"` for all packages)**, `bias: "nz" | "au"`, `dataUrl` (with `cdnUrl` backwards-compatible alias), `apiUrl`, and `showAttribution`.
   - Add local multi-country `"anz"` mode in `AddressSearch` (lazy-loads both NZ + AU indexes on focus and merges results in memory using the same quality + `bias` ranking as `edgeSearchAnz()`).
2. **Thin Country Sibling Wrappers (`@cosmkiwi/nz-address*` & `@cosmkiwi/au-address*`):**
   - Keep `@cosmkiwi/nz-address*` as ~15-line re-export wrappers pinning `country="nz"`, `mode="local"` (preserving `NZAddressSearch` and `<nz-address-search>` for 100% backwards compatibility).
   - Add `@cosmkiwi/au-address*` as ~15-line re-export wrappers pinning `country="au"`, `mode="local"` (exposing `AUAddressSearch` and `<au-address-search>`).
3. **Repository Rename (`CosmKiwi/nz-address` → `CosmKiwi/anz-address`):**
   - Rename GitHub repository (GitHub auto-redirects old URLs), update `repository` fields in `package.json`, and update npm OIDC Trusted Publisher settings for all published packages.

---

## Phase 2 (`v0.5.0`) — NZ Spatial Enrichment (`@cosmkiwi/bun-polars` `SpatialIndex`)

Enrich `nz-addresses.parquet` (and `v4.0` `geocodeMeta`) using pre-staged EPSG:4326 WKB GeoParquet reference layers in R2 while keeping the base dataset 100% **CC BY 4.0** (LINZ + Stats NZ) and adding **0 bytes** to the autocomplete street index:

1. **Stats NZ Statistical Geographies (`meshblock_code`, `sa2_code`, `sa2_name`):**
   - Spatial join against Stats NZ **Generalised Clipped Meshblocks** via `@cosmkiwi/bun-polars` `SpatialIndex` (~1s over 2.43M addresses), followed by a hash join to the Stats NZ Meshblock → SA2 concordance.
   - Added to `nz-addresses.parquet` only (keeps autocomplete `.bin` files lean; matches AU G-NAF's built-in `MB_2026_CODE` analytics parity).
2. **LINZ Geocode Placement Inference (`geocode_type`, `reliability`):**
   - Fast boolean containment checks via `SpatialIndex` against **LINZ Building Outlines (`layer-101290`)** → `BC` (Building Centroid) and **LINZ Primary Parcels (`layer-50772`)** → `PC` (Property Centroid), falling back to `UNK`.
   - Written to both `nz-addresses.parquet` and `numbers.bin` `geocodeMeta` using the exact same G-NAF `GEOCODE_TYPE_AUT` codes.
3. **Attribution:**
   - Include Stats NZ CC BY 4.0 attribution alongside LINZ CC BY 4.0 whenever Stats NZ boundaries are included.

---

## Future (`v0.6.x+`) — Clean-Room NZ Postcode Inference, Benchmarks & Polish

1. **Optional Clean-Room NZ Postcode Inference (Strictly Separated from Base CC BY 4.0 Build):**
   - Never touch NZ Post's proprietary PNF/PAF datasets.
   - Explore clean-room inference via CC BY 4.0 NZ government registers (Companies Office, Charities Services, Ministry of Education, Electoral Commission) and/or OpenStreetMap (`addr:postcode`, ODbL) aggregated by Stats NZ Meshblock consensus (`>= 95%` agreement), tagged with explicit `postcode_source` & confidence metadata.
2. **Live 3-Tier Benchmark Suite:**
   - End-to-end HTTPS benchmark comparing Local Client (HTTP 206 Range) vs Cloudflare Edge Worker vs commercial NZ/AU address APIs.
3. **Optional Edge Spatial WASM:**
   - Evaluate `@cosmkiwi/edge-spatial-wasm` in the Worker if polygon/boundary lookup tools are added to the Edge REST API or MCP endpoint.
4. **Demo UI & Component Polish:**
   - Visual redesign of `https://cosm.kiwi/nz-address/` and switch the Tier 2 card from raw `<input>` to `<nz-address-search mode="edge">` so both tiers showcase the Web Component directly.
   - Support an optional `fetch` option on `NZAddressOptions` so tests and custom storage backends (local fs, R2, S3) can inject a Range reader without overriding `globalThis.fetch`.
   - **Zero-Clamping Corridor Bisection (`0` schema change):** In `write-index.ts`, spatially bisect ultra-long rural/outback corridors (`> 0.60°` span) into sub-corridor entries (`~0.05%` of corridors) and transparently re-combine matching `(roadName, typeId, suburbId)` segments in `core` (`searchRoads` + parallel `loadNumbers`), eliminating all `int16` coordinate clamping while keeping `numbers.bin` at `12 B/record` and improving highway reverse-geocode accuracy.
