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
- **Packer & NZ Enrichment (`v0.4.1` – `v0.4.3`, `@cosmkiwi/bun-polars@^0.2.6`):**
  - Tuned Zstd Parquet exports to `rowGroupSize: 100_000` (`compressionLevel: 3`) for ~2.6× finer HTTP `206` Range / `hyparquet` row-group pruning and < 1 MB numeric pages.
  - Added Parquet-backed binary packing fast-path when `--parquet-out` is set (`2.93s` NZ, `24.54s` AU end-to-end), streaming 4 MB SHA-256 hashing on NZ, deterministic `ORDER BY` tie-breakers (`address_id` / `gnaf_pid`), and `df.validate()` `DataContract` gates in `validate_nz_index.ts` & `validate_au_index.ts`.
  - **Stats NZ Meshblock Higher Geographies 2026 (`v0.4.3`):** Added pure-Bun WFS fetcher + ISO WKB encoder (`fetch-meshblock-nz.ts`, `layer-123519`, 57,559 polygons) and single-pass `SpatialIndex` point-in-polygon join (**100.000% match rate** across all 2.43M+ NZ addresses in `3.11s` local / `11.98s` CI; `~49 MB` Zstd Parquet), attaching `mb_2026_code` (exact parity with AU G-NAF), `sa1_2026_code`, `sa2_2026_code`, `sa2_name`, `sa3_2026_code`, `ta_2026_code`, `ta_name`, `regc_2025_code`, `regc_name`, `urban_rural`, `urban_rural_indicator`, and `landwater`, verified by 46 `DataContract` checks with Stats NZ CC BY 4.0 attribution.

---

## `v0.4.4` — Oceania Places & Suburb Gazetteer (`scope="all"`) *(Next)*

Add unified city, suburb, island, and country lookup directly inside the existing `<AddressComplete>` / `<anz-address-search>` components and Edge Worker — **zero new components, zero ODbL, 100% backwards-compatible**:

1. **Zero-ODbL Gazetteer Artifact (`places.json` / `places.bin`):**
   - **NZ suburbs & towns (~3k):** Derived directly from `nz-addresses.parquet` (`GROUP BY suburb_locality, town_city` → centroid `AVG(lat)`, `AVG(lon)`, `COUNT(*)` popularity rank via `@cosmkiwi/bun-polars`).
   - **AU suburbs & cities (~16k):** Derived directly from `au-addresses.parquet` (`GROUP BY locality_name, state, postcode` → centroid + `COUNT(*)` rank).
   - **Pacific islands, countries & towns (~100–150):** Pre-compiled from **Natural Earth 1:10m** (`ne_10m_populated_places_simple` + `ne_10m_admin_0_countries`, Public Domain / CC0) covering Fiji, Samoa, Tonga, Vanuatu, New Caledonia, Cook Islands, Niue, Tuvalu, and regional capitals.
2. **Backwards-Compatible `scope` Prop & API (`core`, `worker`, `svelte`, `web-component`):**
   - Add `scope?: "addresses" | "places" | "all"` (default `"addresses"`, preserving strict street-address behavior for checkout/billing forms) and optional `kind?: "address" | "suburb" | "city" | "island" | "country"` on `ResolvedAddress`.
   - Support `?scope=addresses|places|all` on `/api/search` (and `scope` parameter on MCP `*_address_search` tools), plus `country="oceania"` (or `"anz"` + Pacific gazetteer when `scope !== "addresses"`).

---

## `v0.5.0` — Coordinate Correctness & NZ Geocode Provenance

Focus on foundational coordinate guarantees and NZ/AU geocode provenance parity while keeping the base dataset 100% **CC BY 4.0** (LINZ + Stats NZ) and adding **0 bytes** to the autocomplete street index:

1. **Zero-Clamping Corridor Bisection (`0` binary schema change):**
   - Spatially bisect ultra-long rural/outback corridors (`> 0.60°` span, `~0.05%` of corridors) into deterministic sub-corridor entries in `write-index.ts` and transparently re-combine matching `(roadName, typeId, suburbId)` segments in `core` (`searchRoads` + parallel `loadNumbers`).
   - Enforce a hard CI build invariant: **every source coordinate must survive packing and decoding within `≤ 2 m`**, eliminating all `int16` clamping outliers while keeping `numbers.bin` at `12 B/record`.
2. **LINZ Geocode Placement Inference & Cadastral Parcel Linkage (`geocode_type`, `reliability`, `linz_parcel_id`):**
   - Fast containment checks via `@cosmkiwi/bun-polars` `SpatialIndex` against **LINZ Building Outlines (`layer-101290`)** → `BC` and **LINZ Primary Parcels (`layer-50772`)** → `PC`, falling back to `UNK` (explicitly tagged `geocode_source: "inferred"` vs AU G-NAF `"authoritative"`).
   - Capture the matched LINZ Primary Parcel identifier (`linz_parcel_id`) with explicit provenance & match status (`matched` | `ambiguous` | `unmatched`) in `nz-addresses.parquet` only (0 bytes added to the autocomplete binary index), enabling relational joins between NZ addresses, Stats NZ meshblocks, and LINZ cadastral parcels.

---

## `v0.6.0` — Formal Dataset Infrastructure, Provenance & Change Detection

Make `{nz,au}-addresses.parquet` and `manifest.json` a formal, machine-verifiable public data contract:

1. **Formal Parquet Schema Specification (`PARQUET_SCHEMA.md`):**
   - Document column names, types, nullability, CRS (`EPSG:4326`), stable identifier semantics (`address_id` / `gnaf_pid`), sort guarantees, `rowGroupSize: 100_000`, and an independent `parquet_schema_version` (`1.0.0`) in `manifest.json`.
2. **Machine-Readable Licensing & Companion Quality Artifacts:**
   - Add structured `licence` and `restrictions` (e.g., AU G-NAF `mail_sending.requires_secondary_verification: true`) to `manifest.json` for AI agents and automated pipelines.
   - Publish companion `validation.json` (`df.validate()`) and weekly `drift.json` (`diffProfile()` against the previous snapshot) alongside each immutable release.
3. **Snapshot Change Detection & MCP Contract Docs:**
   - Diff consecutive immutable weekly/quarterly Parquet snapshots via `@cosmkiwi/bun-polars` keyed by stable `address_id` / `gnaf_pid` to emit structured **new / retired / moved / relabeled** address changelogs.
   - Publish formal MCP tool contract documentation (JSON schemas, `exactMatch` / `roadMatchType` / `numberMatchType` classification, provenance, country ambiguity, and error handling).

---

## `v0.7.0` — Ecosystem, Reproducible Benchmarks, Demo Polish & Clean-Room NZ Postcodes

1. **Demo UI Polish & Reproducible 3-Tier Benchmark Suite:**
   - Visual redesign of `cosm.kiwi/{nz,au,anz}-address/`, switching Tier 2 to `<anz-address-search mode="edge">`, plus copy-ready DuckDB, Python Polars, PyArrow, and QGIS remote-Parquet recipes.
   - Reproducible HTTPS benchmark comparing Local Mode (HTTP 206 Range), Edge Mode, and commercial APIs (cold/warm latency, bytes, p50/p95/p99).
2. **Clean-Room NZ Postcodes (CC BY 4.0 / CC0, Zero ODbL, Zero NZ Post PNF/PAF):**
   - Strict provenance separation (`postcode_source`: `"authoritative" | "inferred" | "community" | "none"`), ensuring community-contributed and statistically inferred postcodes are never conflated with authoritative mail-deliverability data.
   - **CC BY 4.0 Government Seed Layer (`"inferred"`):** Aggregate open CC BY 4.0 NZ government registers onto `mb_2026_code` / corridor keys (`>= 95%` consensus) with explicit `postcode_confidence`.
   - **Zero-PII Crowdsourcing (`"community"`, Cloudflare Free Tier):** Inline postcode chip on `cosm.kiwi/nz-address/` with **CC0 1.0** dedication, keyed by stable `(mb_2026_code, road_key, suburb_key)` + optional `address_id`, using WebAuthn Passkeys (preceded by a dedicated threat-model & privacy review) + Cloudflare Turnstile + D1, reconciled weekly into `nz-addresses.parquet` and existing `v4.0` `u16 postcode` slots (`0` schema change).

---

## `v1.0.0` — Stable Public Infrastructure

- Frozen `v4.0` binary format & `PARQUET_SCHEMA` `1.0.0` compatibility contracts, explicit support/migration policy, structured MCP `address_validate` / geography lookup responses, and optional `@cosmkiwi/edge-spatial-wasm` boundary endpoints if warranted by demand.
