# Roadmap

This document tracks what has shipped in `@cosmkiwi/nz-address` (`v0.1.x` – `v0.2.0`) and the phased roadmap for `v4.0` multi-country binary indexes, open Zstd Parquet exports, NZ spatial enrichment, and Australian G-NAF support.

---

## Shipped (`v0.1.x` – `v0.2.0`)

- **Core Engine (`@cosmkiwi/nz-address`):**
  - Zero-dependency `O(log N)` binary reader (`v3.0` – `v3.2`) and HTTP `206 Partial Content` Range client.
  - Natural single-box NZ query parser (`parseAddressQuery`), `maxNum` Stage 1 corridor pruning, bounded Damerau-Levenshtein typo fallback, and NZ aliases (`SH1`–`SH99`, `Mt`/`Pt`/`Saint`, Māori/English dual city names, NFD macron folding).
  - Reverse geocoding (`reverseGeocode`) with Haversine distance, WGS84 validation, and 0-read NZ bounding-box early exit (including Chatham Islands antimeridian wrap).
  - Verified differential coordinate accuracy across all 2.43M LINZ addresses: **p50 = `0.389 m`**, **p99.9 = `0.716 m`**, **`99.9995% < 1 m`**.
- **UI Components (`@cosmkiwi/nz-address-svelte`, `@cosmkiwi/nz-address-elements`):**
  - Svelte 5 (`<AddressComplete />`) and zero-dependency Shadow DOM Web Component (`<nz-address-search>`).
  - Dual execution modes: **Local Client** (~1.9 MB one-time index + HTTP 206 Range) and **Edge Worker** (`mode="edge"` / `apiUrl`, **0 KB** client binary download with local `parseAddressQuery` pre-filtering).
- **Cloudflare Edge Worker & MCP Server (`@cosmkiwi/nz-address-worker`):**
  - Live at **https://cosm.kiwi/nz-address/** — R2 Range mirror, Edge REST API (`/api/search`, `/api/reverse`, `/api/health`), stateless JSON-RPC 2.0 MCP endpoint (`/mcp` with explicit `exactMatch`, `roadMatchType`, `numberMatchType`), and interactive demo.
- **Native Rust/Polars Packer (`@cosmkiwi/nz-address-pack`):**
  - Powered by [`@cosmkiwi/bun-polars`](https://github.com/CosmKiwi/bun-polars) (`0.2.1`, Rust Polars 2.x via `bun:ffi`) — packs all **2.43M LINZ addresses in ~1.9–2.1s** (~10× faster than `nodejs-polars`, zero JS row-object materialization, deterministic `ORDER BY` tie-breaking, `road_name_suffix` support).
- **CI, Releases & Weekly Data Sync:**
  - Protected `main` CI (`dev` → `main` PR + post-merge checks: build, `NodeNext` typecheck, `svelte-check`, Prettier/ESLint, `bun test`).
  - Tag-driven Keyless OIDC Trusted Publishing (`release.yml`) with npm provenance across all 4 packages.
  - Automated weekly Saturday LINZ sync (`update-linz-index.yml`) with pre-cutover validation, coordinate accuracy gate, atomic R2 publication, and GitHub Data Releases (`--latest=false`).

---

## Phase 1 (`v0.3.0`) — `v4.0` Multi-Country Binary Schema, Packer Refactor & `nz-addresses.parquet`

Prepare the core engine and packer for both NZ and Australia without breaking existing `v3.2` readers:

1. **`v4.0` Binary Schema (backwards-compatible reader supporting `v3.0`–`v3.2` and `v4.0`):**
   - `road_names.bin` (**12 B/record**, up from 10 B): widens `corridorCount` from `u8` → `u16` to support high-frequency Australian road names (`> 255` corridors nationally).
   - `corridors.bin` (**16 B/record**, 0 extra bytes): widens `typeId` from `u8` → `u16` (reclaiming unused `+3` byte) to support 250+ G-NAF street types × 19 suffixes.
   - `suburbs.bin` (**16 B/record**, 0 extra bytes): reclaims unused `+2..+3` padding bytes for an optional `primaryPostcode: u16` Stage 1 search hint (`0` = none, `1..9999` zero-padded 4-digit) **without splitting corridors**.
   - `numbers.bin` (**12 B/record**, up from 8 B, all `u16`/`i16` fields cleanly 2-byte aligned):
     - `num: u16` (+0)
     - `unit: u16` (+2) — supports high-rise apartments `> 255` (e.g. `1401/75 Victoria Street West`)
     - `postcode: u16` (+4) — authoritative per-address 4-digit postcode (`0` when unavailable; handles split-postcode streets and partial/inferred coverage with zero corridor splitting)
     - `suffix: u8` (+6)
     - `geocodeMeta: u8` (+7) — low 5 bits = G-NAF-aligned `geocodeType` (`0..31`), high 3 bits = `reliability` (`0..6`)
     - `dx: i16` (+8), `dy: i16` (+10)
   - `manifest.json` (`v4.0`): adds `country` (`"NZ" | "AU"`), `locality_format`, `geocode_type_map`, and optional `parquet` metadata.
2. **Country-Agnostic Packer Refactor:**
   - Split `packages/packer/src/` into `schema.ts`, country-agnostic `write-index.ts`, `ingest-linz-nz.ts`, and `parquet.ts`.
   - Expose optional `postcode`, `geocodeType`, and `geocodeReliability` on `AddressLeaf` and `ResolvedAddress` in `@cosmkiwi/nz-address`.
3. **Weekly Open `nz-addresses.parquet` (Pure LINZ CC BY 4.0):**
   - Emit Zstd-compressed `nz-addresses.parquet` (~50–65 MB) sorted by `(territorial_authority, suburb_locality, road_name, address_number)` with parsed `lon`/`lat` `Float64` columns and row-group sizing tuned for remote HTTP Range pruning.
   - Serve via Cloudflare Worker (`/nz-address/data/nz-addresses.parquet`, CORS + `Accept-Ranges: bytes` + `application/vnd.apache.parquet`) for direct remote `scanParquet()` from DuckDB, Python Polars, and `@cosmkiwi/bun-polars`, and attach to weekly GitHub Data Releases.

---

## Phase 2 (`v0.3.x`) — NZ Spatial Enrichment (`@cosmkiwi/bun-polars` `SpatialIndex`)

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

## Phase 3 (`v0.4.0`) — Australia (G-NAF) & Trans-Tasman Expansion

1. **G-NAF Data Profiling & Ingestion (`ingest-gnaf-au.ts`):**
   - Profile Nov 2026+ G-NAF GDA2020 (~15.1M principal addresses) with `@cosmkiwi/bun-polars` (verifying cardinality, lot/range addresses, state-by-state `GEOCODE_TYPE_CODE` distribution).
   - Polars SQL multi-table join over G-NAF `.psv` files (`ADDRESS_DETAIL`, `ADDRESS_DEFAULT_GEOCODE`, `STREET_LOCALITY`, `LOCALITY`, `STATE`, `STREET_SUFFIX_AUT`, `ADDRESS_MESH_BLOCK_2026`).
2. **Condensed Open `gnaf-gda2020.parquet` + AU Binary Index:**
   - Publish state-sorted Zstd `gnaf-gda2020.parquet` (~250–350 MB, zero lead-gen form / zero publicity clause, full Open G-NAF EULA attribution & mail-sending restriction notice) + AU `v4.0` binary index to R2 and quarterly GitHub Releases (`update-gnaf-au.yml` via `data.gov.au` CKAN UUID `19432f89-dc3a-4ef3-b943-5326ef1dbecc`).
3. **Repository Rename & Shared-Core / Country-Facade Packaging:**
   - Rename `CosmKiwi/nz-address` → `CosmKiwi/anz-address` (GitHub auto-redirects all old `nz-address` URLs; update npm OIDC Trusted Publisher `Repository` field).
   - Keep **shared, country-agnostic primitives** inside the monorepo (binary reader, query engine, binary writer, Svelte 5 component, Shadow DOM Web Component, Worker/MCP engine) configured by a `CountryProfile` (`"nz"` | `"au"`).
   - Keep **separate ingestion adapters** (`ingest-linz-nz.ts` weekly + `ingest-gnaf-au.ts` quarterly) and **separate R2 datasets** (`/nz-address/data`, `/au-address/data`) so users never download a country they don't need.
   - Surface clean **standalone country packages** from the same monorepo (`@cosmkiwi/nz-address*` and `@cosmkiwi/au-address*`, defaulting AU to `mode="edge"` for 0 KB client download), with an optional `@cosmkiwi/anz-address*` multi-country facade (`country={["nz", "au"]}`) if demand warrants it.

---

## Phase 4 (`v0.5.x` / Future) — Clean-Room NZ Postcode Inference & Live Benchmarks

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
