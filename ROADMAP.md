# Roadmap & Changelog

This document tracks every shipped milestone (`v0.1.x` → `v0.4.3`) and planned phases for `@cosmkiwi/anz-address` (plus its `@cosmkiwi/nz-address` and `@cosmkiwi/au-address` country wrappers).

---

## `v0.1.x` – `v0.2.0` — NZ Local-First Engine, Edge Mode & `bun-polars` Packer *(Shipped)*

- Zero-dependency `O(log N)` binary reader (`v3.0`–`v3.2`), HTTP `206` Range client, natural NZ query parser (`SH`, `Mt`/`Pt`/`Saint`, Māori/English dual city aliases, NFD macron folding, Damerau-Levenshtein typo fallback), and Haversine reverse geocoder.
- Svelte 5 (`<AddressComplete />`) and Shadow DOM Web Component (`<nz-address-search>`) with Local + Edge modes.
- Migrated packer from `nodejs-polars` to [`@cosmkiwi/bun-polars`](https://github.com/CosmKiwi/bun-polars) (~10× speedup: `19.3s → 1.9s` for 2.43M LINZ rows).
- Protected `main` CI, Keyless OIDC Trusted Publishing, and automated weekly LINZ sync.

---

## `v0.3.0` – `v0.3.4` — `v4.0` Multi-Country Schema, Open Zstd Parquet, AU G-NAF & Unified ANZ Edge *(Shipped)*

- **`v4.0` Multi-Country Binary Schema (`ARCHITECTURE.md`):**
  - Backwards-compatible reader supporting `v3.0`–`v3.2` and `v4.0` (`12 B` `road_names.bin`, `16 B` `corridors.bin` with `u16 typeId`, `16 B` `suburbs.bin` with `u16 primaryPostcode` hint, `12 B` `numbers.bin` with `u16 unit`, `u16 postcode`, and `u8 geocodeMeta`), verified by `compat.test.ts`.
  - Widened `parseAddressQuery()` unit regex to 5 digits (`1205/180`, `1401/75`) and added programmatic `DatasetMetadata` (`client.metadata`).
- **Open Zstd Parquet & 3-URL Public Contract:**
  - NZ LINZ (`nz-addresses.parquet`, `45.7 MB` Zstd, weekly Saturday sync) and AU G-NAF (`au-addresses.parquet`, `243.9 MB` Zstd with 100% ABS Mesh Block 2026, quarterly sync + zero-`.env` local OAuth `upload_r2_wrangler.ts`).
  - Atomic manifest-pinned `/data/{nz,au}-addresses.parquet` (`max-age=300`) + immutable versioned snapshots (`max-age=31536000, immutable`).
- **AU G-NAF Ingestion & Verified Continental Accuracy (`16,151,688` addresses):**
  - Multi-table `@cosmkiwi/bun-polars` SQL ingestion (`ingest-gnaf-au.ts`, `27.3s` end-to-end binary + MB2026 Parquet), synthetic CI test (`gnaf.test.ts`), and AU validation gate (`validate_au_index.ts`).
  - Verified accuracy: **NZ p50 = `0.389 m`** (`99.9995% < 1 m`), **AU p50 = `0.406 m`** (`99.9895%` un-clamped).
- **Multi-Country Cloudflare Worker (`/nz-address/*`, `/au-address/*`, `/anz-address/*`):**
  - Single config-driven Worker serving **18.59M trans-Tasman addresses**, parallel ANZ search with `bias=NZ|AU`, bbox-routed reverse geocoding, MCP parity (`nz_address_*`, `au_address_*`, `anz_address_*`), Workers Observability logging, and verbatim LINZ CC BY 4.0 + Open G-NAF EULA attributions.
  - Automated tag release pipeline (`release.yml`) publishing npm packages (OIDC), R2 Web Component bundle, and Worker deploy in one shot.

---

## `v0.4.0` — `anz-address` Parent Architecture, Sibling Wrappers & Repo Rename *(Shipped)*

See [docs/anz-package-design.md](./docs/anz-package-design.md) for the full component prop matrix and migration spec.

- **Parent Package Consolidation (`@cosmkiwi/anz-address*`):**
  - Promoted the shared engine, Svelte 5 component, Web Component, and packer into `@cosmkiwi/anz-address`, `@cosmkiwi/anz-address-svelte`, `@cosmkiwi/anz-address-elements` (`<anz-address-search>`), and `@cosmkiwi/anz-address-pack`.
  - Unified component & client API: `country: "nz" | "au" | "anz"`, **`mode: "local" | "edge"` (default `"local"` across all packages)**, `bias: "nz" | "au"`, `dataUrl` (with `cdnUrl` backwards-compatible alias), `apiUrl`, optional custom `fetch`, and `showAttribution`.
  - Added local multi-country `"anz"` mode in `AddressSearch` (lazy-loads NZ + AU indexes on focus, merges Stage 1 results with quality + `bias`, and bbox-routes `reverseGeocode()`).
- **Thin Country Sibling Wrappers (`packages/wrappers/*`, ~15 lines each):**
  - `@cosmkiwi/nz-address`, `@cosmkiwi/nz-address-svelte`, `@cosmkiwi/nz-address-elements` (`<nz-address-search>`), `@cosmkiwi/nz-address-pack` — pin `country="nz"`, `mode="local"` (100% backwards-compatible).
  - `@cosmkiwi/au-address`, `@cosmkiwi/au-address-svelte`, `@cosmkiwi/au-address-elements` (`<au-address-search>`) — pin `country="au"`, `mode="local"`.
- **Visual Branding & Documentation Sync:**
  - Added `assets/anz-address-hero.png` hero banner and per-country Worker favicons/header logos (`/nz-address/icon.png`, `/au-address/icon.png`, `/anz-address/icon.png`).
  - Synced all READMEs, `workspace_consistency.test.ts`, `bump_version.ts`, and `release.yml` (topological 11-package OIDC publish) for `CosmKiwi/anz-address`.
- **Packer `0.4.x` (`@cosmkiwi/bun-polars@^0.2.6`):**
  - Tuned Zstd Parquet exports to `rowGroupSize: 100_000` (`compressionLevel: 3`) for ~2.6× finer HTTP `206` Range / `hyparquet` row-group pruning and < 1 MB numeric pages.
  - Added Parquet-backed binary packing fast-path when `--parquet-out` is set (`2.93s` NZ, `24.54s` AU end-to-end), streaming 4 MB SHA-256 hashing on NZ, deterministic `ORDER BY` tie-breakers (`address_id` / `gnaf_pid`), and `df.validate()` `DataContract` gates in `validate_nz_index.ts` & `validate_au_index.ts`.

---

## Phase 2 (`v0.5.0`) — NZ Spatial Enrichment (`@cosmkiwi/bun-polars` `SpatialIndex`)

Enrich `nz-addresses.parquet` (and `v4.0` `geocodeMeta`) using pre-staged EPSG:4326 WKB GeoParquet reference layers while keeping the base dataset 100% **CC BY 4.0** (LINZ + Stats NZ) and adding **0 bytes** to the autocomplete street index:

1. **Stats NZ Meshblock Higher Geographies 2026 *(Implemented)*:**
   - Pure-Bun WFS fetcher + ISO WKB encoder (`fetch-meshblock-nz.ts`, `layer-123519`, 57,559 polygons) + single-pass `@cosmkiwi/bun-polars` `SpatialIndex` point-in-polygon join (`2,430,755 / 2,430,755` = **100.000% match rate in `3.11s`**; `5.44s` total end-to-end build; `48.79 MB` Zstd Parquet).
   - Attaches `mb_2026_code` (exact parity with AU G-NAF's `mb_2026_code`), `sa1_2026_code`, `sa2_2026_code`, `sa2_name`, `sa3_2026_code`, `ta_2026_code`, `ta_name`, `regc_2025_code`, `regc_name`, `urban_rural`, `urban_rural_indicator`, and `landwater` — verified by 46 `DataContract` checks in `validate_nz_index.ts` and credited to Stats NZ Geographic Data Service (CC BY 4.0).
2. **LINZ Geocode Placement Inference (`geocode_type`, `reliability`) *(Planned)*:**
   - Fast boolean containment checks via `SpatialIndex` against **LINZ Building Outlines (`layer-101290`)** → `BC` (Building Centroid) and **LINZ Primary Parcels (`layer-50772`)** → `PC` (Property Centroid), falling back to `UNK`.
   - Written to both `nz-addresses.parquet` and `numbers.bin` `geocodeMeta` using the exact same G-NAF `GEOCODE_TYPE_AUT` codes.

---

## Phase 3 (`v0.6.0`) — Clean-Room NZ Postcodes (CC BY 4.0 / CC0, Zero ODbL)

Populate NZ postcodes into both `nz-addresses.parquet` (`postcode`, `postcode_source`) and existing `v4.0` `suburbs.bin` (`u16 primaryPostcode`) / `numbers.bin` (`u16 postcode`) with **0 binary schema change**, **zero ODbL contamination**, and **never touching NZ Post's proprietary PNF/PAF datasets**:

1. **CC BY 4.0 Government Seed Layer:**
   - Aggregate open CC BY 4.0 NZ government registers (Charities Services, Ministry of Education, Electoral Commission, Companies Office) onto `mb_2026_code` / corridor keys (`>= 95%` consensus) into a clean-room seed Parquet (`postcode_source = "cc-gov-seed"`).
2. **Zero-PII Crowdsourcing on `cosm.kiwi/nz-address/`:**
   - Inline postcode submission chip on resolved NZ addresses missing a postcode, with explicit **CC0 1.0** public-domain dedication.
   - **Stable Keys:** Key submissions by `(mb_2026_code, road_key, suburb_key)` + optional `address_id` (never transient `corridor_id`) so contributions survive weekly LINZ rebuilds.
   - **Zero-PII Pseudonymous Contributor Identity (Cloudflare Free Tier, batch bad-actor quarantine):** Use WebAuthn Passkeys (`credential_id` + public key, zero PII, zero email-delivery cost — triggered inline at the final *"Confirm & dedicate (CC0)"* click to minimize drop-off) paired with Cloudflare Turnstile + D1 (or immutable per-submission R2 objects), allowing one-command batch quarantine/rollback of any bad `contributor_id` while gating promotions on minimum confirmation count & consensus rating. *(Optional future anti-Sybil upgrade: ephemeral email magic code → salted `HMAC-SHA256(pepper, email)`.)*
3. **Weekly Consensus Reconciliation (`update-linz-index.yml`):**
   - Require `>= 2` independent non-quarantined `contributor_id` confirmations (or `1` matching a CC seed) before promoting a postcode (`postcode_source = "crowd-verified"`).

---

## Future (`v0.7.x+`) — Benchmarks, Edge Spatial WASM & Polish

1. **Live 3-Tier Benchmark Suite:**
   - End-to-end HTTPS benchmark comparing Local Client (HTTP 206 Range) vs Cloudflare Edge Worker vs commercial NZ/AU address APIs.
2. **Optional Edge Spatial WASM:**
   - Evaluate `@cosmkiwi/edge-spatial-wasm` in the Worker if polygon/boundary lookup tools are added to the Edge REST API or MCP endpoint.
3. **Demo UI & Component Polish:**
   - Visual redesign of `https://cosm.kiwi/nz-address/`, `/au-address/`, and `/anz-address/` and switch the Tier 2 card from raw `<input>` to `<anz-address-search mode="edge">` so both tiers showcase the Web Component directly.
   - **Zero-Clamping Corridor Bisection (`0` schema change):** In `write-index.ts`, spatially bisect ultra-long rural/outback corridors (`> 0.60°` span) into sub-corridor entries (`~0.05%` of corridors) and transparently re-combine matching `(roadName, typeId, suburbId)` segments in `core` (`searchRoads` + parallel `loadNumbers`), eliminating all `int16` coordinate clamping while keeping `numbers.bin` at `12 B/record` and improving highway reverse-geocode accuracy.
