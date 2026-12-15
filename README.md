<p align="center">
  <img src="./assets/anz-address-hero.png" alt="@cosmkiwi/anz-address — Zero-API-key Australia &amp; New Zealand Address Infrastructure" width="100%" />
</p>

# @cosmkiwi/nz-address

[![CI](https://github.com/CosmKiwi/nz-address/actions/workflows/ci.yml/badge.svg)](https://github.com/CosmKiwi/nz-address/actions/workflows/ci.yml)
[![LINZ Weekly Sync](https://github.com/CosmKiwi/nz-address/actions/workflows/update-linz-index.yml/badge.svg)](https://github.com/CosmKiwi/nz-address/actions/workflows/update-linz-index.yml)
[![R2 Dataset](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fcosm.kiwi%2Fnz-address%2Fdata%2Fmanifest.json&query=%24.data_version&label=R2%20LINZ%20data&color=2563eb)](https://cosm.kiwi/nz-address/data/manifest.json)
[![Addresses](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fcosm.kiwi%2Fnz-address%2Fdata%2Fmanifest.json&query=%24.addresses_count&label=addresses&color=0f766e)](https://cosm.kiwi/nz-address/)
[![npm](https://img.shields.io/npm/v/@cosmkiwi/nz-address?color=cb3837)](https://www.npmjs.com/package/@cosmkiwi/nz-address)
[![Accuracy](https://img.shields.io/badge/accuracy-0.39m%20median%20(99.9995%25%20%3C%201m)-16a34a)](#methodology--binary-format)
[![License: MIT](https://img.shields.io/badge/license-MIT%20%2F%20LINZ%20CC%20BY%204.0-64748b)](./LICENSE)

> [!WARNING]
> **Experimental / Early Preview (`0.x`):** APIs and binary index formats may evolve before `1.0`. This is an independent community project and is not affiliated with or endorsed by any government agency or data provider.

**Zero-API-key New Zealand address infrastructure** — low-latency street search, geocoding, reverse geocoding, MCP spatial lookup, and open Zstd Parquet exports backed by **2.43M+ LINZ addresses**, static binary indexes (~2.0 MB street index + `numbers.bin`), and HTTP `206 Partial Content` byte-range requests.

- **Design & Roadmap:** [ARCHITECTURE.md](./ARCHITECTURE.md) · [ROADMAP.md](./ROADMAP.md) · [ANZ Package Design](./docs/anz-package-design.md)

- **Stage 1 (Corridor Search):** `< 0.5 ms` in-memory `O(log N)` binary search over all NZ streets.
- **Stage 2 (Address & Coordinate Resolution):** Single HTTP `206` Range request (~240 B – 2 KB) for exact street numbers and WGS84 coordinates.
- **Atomic Weekly Releases:** Synced automatically every Saturday after LINZ's weekly publication. Binary artifacts are published under immutable versioned prefixes (`max-age=31536000, immutable`) referenced by a short-cached `manifest.json` (`max-age=300`) so clients never mix mismatched indexes and byte offsets.

Live demo & reference: **https://cosm.kiwi/nz-address/**

## Packages

| Package                                                     | Description                                                                                                              |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [`@cosmkiwi/nz-address`](./packages/core)                   | Zero-dependency binary reader, smart NZ query parser, fuzzy/typo fallback, reverse geocoder, and HTTP Range client.      |
| [`@cosmkiwi/nz-address-svelte`](./packages/svelte)          | Svelte 5 Single Smart Input autocomplete component (`<AddressComplete />`).                                              |
| [`@cosmkiwi/nz-address-elements`](./packages/web-component) | Zero-dependency vanilla Web Component (`<nz-address-search>`) for React, Vue, Astro, and plain HTML.                     |
| [`@cosmkiwi/nz-address-pack`](./packages/packer)            | Bun-only ETL CLI powered by [`@cosmkiwi/bun-polars`](https://github.com/CosmKiwi/bun-polars) (Rust Polars 2.x via `bun:ffi`) that packs the LINZ NZ Addresses CSV into the 5 static binary files. |
| [`@cosmkiwi/nz-address-worker`](./packages/worker)          | Cloudflare Worker serving the R2 Range mirror, Edge REST API (`/api/search`, `/api/reverse`), and MCP endpoint (`/mcp`). |

---

## Quick Start

All published packages (`@cosmkiwi/nz-address`, `@cosmkiwi/nz-address-svelte`, `@cosmkiwi/nz-address-elements`, `@cosmkiwi/nz-address-pack`) ship standard ESM + TypeScript declarations and work with **npm, pnpm, Yarn, or Bun** on **Node 18+** and all modern browsers.

### 1. Core JS / TS (`@cosmkiwi/nz-address`)

```bash
bun install @cosmkiwi/nz-address
```

```ts
import {
  NZAddressSearch,
  matchLeaves,
  resolveAddress,
} from "@cosmkiwi/nz-address";

const nz = new NZAddressSearch(); // defaults to https://cosm.kiwi/nz-address/data

// Stage 1: In-memory O(log N) corridor search (<0.5 ms)
const { parsed, corridors } = await nz.search("55 Cable St Wellington");

// Stage 2: HTTP 206 Range fetch for street numbers (~600 B - 2 KB)
const leaves = await nz.loadNumbers(corridors[0]);
const { exact } = matchLeaves(leaves, parsed.numberPart!);
const address = resolveAddress(corridors[0], exact!);
// -> { fullAddress: "55 Cable Street, Te Aro, Wellington", lat: -41.290659, lon: 174.78167, ... }

// Reverse geocode (lat, lon -> nearest LINZ address + distance in metres)
const nearest = await nz.reverseGeocode(-41.290659, 174.78167);
```

### 2. Svelte 5 (`@cosmkiwi/nz-address-svelte`)

```bash
bun install @cosmkiwi/nz-address-svelte
```

```svelte
<script lang="ts">
  import { AddressComplete, type ResolvedAddress } from "@cosmkiwi/nz-address-svelte";

  let value = $state("");
  function handleSelect(address: ResolvedAddress) {
    console.log(address.fullAddress, address.lat, address.lon);
  }
</script>

<!-- Local client (~1.9 MB one-time index) -->
<AddressComplete bind:value onSelect={handleSelect} />

<!-- Or Edge Worker mode (0 KB client index download; pass apiUrl="..." to self-host) -->
<AddressComplete mode="edge" bind:value onSelect={handleSelect} />
```

### 3. Vanilla HTML / React / Vue (`@cosmkiwi/nz-address-elements`)

```bash
bun install @cosmkiwi/nz-address-elements
```

Or drop the standalone 32 KB bundle straight into plain HTML:

```html
<!-- Local client (add mode="edge" for 0 KB client index download via the Edge Worker) -->
<nz-address-search id="addr"></nz-address-search>
<script
  type="module"
  src="https://cosm.kiwi/nz-address/nz-address-search.bundle.js"
></script>
<script type="module">
  document.getElementById("addr").addEventListener("select", (e) => {
    console.log(e.detail); // { fullAddress, streetAddress, suburb, cityOrTa, lat, lon, ... }
  });
</script>
```

### 4. Edge REST API & MCP Server (`https://cosm.kiwi/nz-address`)

For server-to-server callers, ultra-lightweight mobile pages, or AI agents that need grounded NZ coordinates without downloading the client index:

```bash
# Forward search & geocode
curl "https://cosm.kiwi/nz-address/api/search?q=55+Cable+Street+Wellington"

# Reverse geocode (lat, lon -> nearest LINZ address + distance in metres)
curl "https://cosm.kiwi/nz-address/api/reverse?lat=-41.290659&lon=174.78167"
```

**MCP Endpoint (JSON-RPC 2.0 over HTTP):** `POST https://cosm.kiwi/nz-address/mcp`

Exposes three tools backed directly by R2 byte-range reads:

- `nz_address_search` — Search NZ street corridors and addresses (supports macrons, SH1/Mt/St/dual-city aliases, and typo fallback). Returns `exactMatch`, `roadMatchType`, and `numberMatchType`.
- `nz_address_geocode` — Resolve a NZ street address to LINZ WGS84 coordinates. Check `exactMatch: true` before auto-accepting; `prefix`, `nearest`, and `fuzzy` matches always return `exactMatch: false` and should be treated as suggestions.
- `nz_address_reverse_geocode` — Find the nearest LINZ street address(es) for any valid WGS84 `(lat, lon)` with straight-line distance in metres (short-circuits outside NZ coverage with 0 R2 reads).

```json
{
  "mcpServers": {
    "nz-address": {
      "url": "https://cosm.kiwi/nz-address/mcp"
    }
  }
}
```

### 5. Open Zstd Parquet (`nz-addresses.parquet`) — Zero API Key

For analytics, GIS, and data engineering pipelines, a clean weekly **Zstd Parquet** (~45 MB, parsed `lon`/`lat` `Float64`, sorted by `territorial_authority, suburb_locality, road_name, address_number` for HTTP Range row-group pruning) is published atomically alongside the binary index:

| Purpose | URL | Caching |
|---|---|---|
| **Latest Parquet** | `https://cosm.kiwi/nz-address/data/nz-addresses.parquet` | `max-age=300` (atomically resolved via `manifest.json`) |
| **Latest Metadata** | `https://cosm.kiwi/nz-address/data/manifest.json` | `max-age=300` (`data_version`, `created_at`, `artifact_prefix`, `license`, `files["nz-addresses.parquet"].{bytes, sha256, format, compression}`) |
| **Immutable Snapshot** | `https://cosm.kiwi/nz-address/data/<artifact_prefix>/nz-addresses.parquet` | `max-age=31536000, immutable` (also archived in [GitHub Releases](https://github.com/CosmKiwi/nz-address/releases)) |

```ts
// @cosmkiwi/bun-polars (remote HTTP Range scan — ~780 ms for Wellington City)
import { LazyFrame } from "@cosmkiwi/bun-polars";

using lf = LazyFrame.scanParquet("https://cosm.kiwi/nz-address/data/nz-addresses.parquet");
using df = lf.sql("SELECT COUNT(*) AS n FROM self WHERE territorial_authority = 'Wellington City'").collect();
```

```sql
-- DuckDB
SELECT COUNT(*) FROM read_parquet('https://cosm.kiwi/nz-address/data/nz-addresses.parquet')
WHERE territorial_authority = 'Wellington City';
```

---

## Hosting, Fair Use & Self-Hosting (BYO Bucket)

- **Public Mirror (`https://cosm.kiwi/nz-address/data`):** Provided free, **as-is, with no uptime SLA or support** for prototyping, personal projects, and low-to-medium traffic apps.
- **High-Volume / Production Apps:** Please mirror the 5 `.bin` files + `manifest.json` (from the latest GitHub Release or generated with `@cosmkiwi/nz-address-pack`) to your own Cloudflare R2, AWS S3, or static host with `Accept-Ranges: bytes` and CORS enabled, then pass `cdnUrl`:

```ts
const nz = new NZAddressSearch({
  cdnUrl: "https://assets.your-domain.nz/nz-address/v1",
});
```

### Self-Hosting the Cloudflare Worker & Automated Weekly Sync

If you want your own private R2 mirror, Edge REST API, and MCP endpoint with automated weekly LINZ updates:

1. **Fork this repo** and create a private Cloudflare R2 bucket named `nz-address` (keep public access disabled).
2. **Create a single-bucket R2 API Token** (Cloudflare Dashboard → R2 → Manage R2 API Tokens → **Object Read & Write**, scoped strictly to `nz-address`).
3. **Add 4 GitHub Repository Secrets** (`Settings → Secrets and variables → Actions`):
   - `LINZ_API_KEY` — Free API key from the [LINZ Data Service](https://data.linz.govt.nz/).
   - `R2_ENDPOINT` — `https://<account_id>.r2.cloudflarestorage.com`
   - `R2_ACCESS_KEY_ID` — Single-bucket R2 token Access Key ID.
   - `R2_SECRET_ACCESS_KEY` — Single-bucket R2 token Secret Access Key.
4. **Update [`packages/worker/wrangler.jsonc`](./packages/worker/wrangler.jsonc)** with your domain route, then trigger the **Weekly LINZ Address Index Update** workflow once manually and deploy:

```bash
bunx wrangler login
bun run --filter @cosmkiwi/nz-address-worker deploy
```

*(Tip: Add a Cloudflare WAF rate-limiting rule on `/nz-address/api/*` and `/nz-address/mcp` to protect your Worker quota.)*

---

## Limitations & Semantics

- **No NZ Postcodes:** LINZ `layer-123113` does not include postcodes (NZ Post licenses the PAF commercially). If your checkout flow requires verified NZ Postcodes or PO Boxes, a commercial provider is still needed.
- **Match Confidence (`exactMatch`, `roadMatchType`, `numberMatchType`):** Edge REST and MCP geocode responses separate Stage 1 road matching (`exact | normalized | prefix | fuzzy | none`) from Stage 2 house/unit matching (`exact | prefix | nearest | none`) and provide an authoritative `exactMatch` boolean (`true` only when the road is exact/normalized, the requested house/unit number matched verbatim, **and** there is a single unambiguous exact address). Prefix substitutions, nearest-number fallbacks, and fuzzy road guesses always return `exactMatch: false`.
- **Reverse Geocoding Semantics:** `reverseGeocode(lat, lon)` returns the nearest LINZ address points ranked by straight-line Haversine distance in metres — not parcel polygon containment. Note also that Stage 1 ranks corridors by centroid proximity, so on very long rural roads or State Highways, increasing `probeCorridors` or checking `distanceMeters` and candidate alternatives is recommended.

---

## Methodology & Binary Format

Rather than hosting a relational or full-text database, `@cosmkiwi/nz-address-pack` normalizes the 743 MB LINZ CSV (`2,430,755` current addresses) into **five fixed-stride, little-endian binary arrays** (~20.5 MB total) split across two access tiers:

### 1. Packed Binary Layout

**Stage 1 — In-Memory Street Index (~1.9 MB uncompressed, loaded once):**

| File             | Stride | Records |    Size | Layout (Little-Endian)                                                                                                                                                                        |
| ---------------- | ------ | ------: | ------: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `road_names.bin` | 10 B   |  32,466 |  317 KB | `uint32 nameOffset`, `uint8 nameLen`, `uint8 corridorCount`, `uint32 corridorStartIndex` — sorted in strict ascending NFD-folded ASCII order.                                                 |
| `corridors.bin`  | 16 B   |  81,103 | 1.24 MB | `uint16 suburbId`, `uint8 typeId`, `uint8 flags`, `uint16 leafCount`, `uint16 qLon`, `uint16 qLat`, `uint16 maxNum`, `uint32 leafOffset`. One record per unique `(road, streetType, suburb)`. |
| `suburbs.bin`    | 16 B   |   3,464 |   54 KB | `uint16 id`, `uint16 pad`, `uint32 suburbOff`, `uint32 cityOff`, `uint32 taOff`.                                                                                                              |
| `strings.bin`    | var    |       — |  310 KB | Deduplicated, null-terminated UTF-8 string pool preserving official LINZ casing and macrons.                                                                                                  |

**Stage 2 — On-Demand Address Leaves (fetched via HTTP `206` Range):**

| File          | Stride |   Records |     Size | Layout (Little-Endian)                                                                                                                           |
| ------------- | ------ | --------: | -------: | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `numbers.bin` | 8 B    | 2,430,755 | 18.55 MB | `uint16 num`, `uint8 suffixAscii`, `uint8 unit`, `int16 dx`, `int16 dy` — grouped contiguously per corridor and sorted by `(num, suffix, unit)`. |

**Coordinate Quantization (~0.39 m median error in 4 bytes/address):**

- Each corridor's centroid is quantized into two `uint16` values (`qLon`, `qLat`) over New Zealand's bounding box (`166°..184°E` antimeridian-wrapped to include the Chatham Islands, `-48°..-34°S`).
- Each individual address stores `int16` deltas (`dx`, `dy`) relative to the **decoded quantized corridor centroid** in `0.00001°` (~1.1 m) steps, eliminating quantization drift while compressing 16-byte float64 coordinates down to 4 bytes.
- **Measured nationwide accuracy (`bun run audit:coords`, 2.42M LINZ addresses):** `p50 = 0.39 m`, `p95 = 0.61 m`, `p99 = 0.67 m`, `p99.9 = 0.72 m`, with **99.9995% < 1 m** (including 100% of the Chatham Islands). Only 11 back-country stations (`0.0005%`) at the far ends of 80–100 km Marlborough valleys exceed ±27–36 km from their corridor centroid and clamp at `±32767`.

### 2. Query Execution

1. **Single-Box Parsing & Normalization:** Leading house/unit tokens (`55`, `14B`, `Unit 2, 14`) are separated from the street query. Diacritics/macrons are NFD-folded, NZ shorthands (`SH10`, `Mt`, `Saint`, `Pde`, `Tce`) and trailing dual Māori/English city aliases (`Pōneke`, `Te Whanganui-a-Tara`, `Tāmaki Makaurau`, `Ōtautahi`) are normalized.
2. **Stage 1 — `O(log N)` Binary Prefix Search (`< 0.5 ms`):**
   - `BinaryIndexReader` bisects `road_names.bin` (~15 comparisons) using longest-prefix token matching so multi-word roads (`Mount Eden`, `Te Atatu`) resolve directly while trailing tokens filter by street type, suburb, and city.
   - When a house number is present, corridors with `maxNum < num` are pruned immediately at zero extra cost.
   - Results are ranked by exact road-name match and property density (`leafCount`). If prefix search returns 0 hits, a bounded Damerau-Levenshtein + mid-string fallback runs automatically and marks `roadMatchType: "fuzzy"`.
3. **Stage 2 — Selective Byte-Range Fetch (`~240 B – 2 KB`):**
   - Using `corridor.leafOffset` and `corridor.leafCount * 8`, the browser client (or Edge Worker via native `R2Bucket.get(..., { range })`) fetches only that corridor's slice of `numbers.bin`.
   - The 8-byte leaf records are unpacked zero-copy via `DataView`, matched against the requested number/unit (`exact`, `prefix`, or `nearest`), and cached per corridor ID.
4. **Reverse Geocoding (`lat, lon` → nearest LINZ address):**
   - Validates finite WGS84 bounds and short-circuits coordinates outside New Zealand's bounding box with 0 Range reads.
   - Scans all 81,103 corridor centroids in memory (~3–5 ms), Range-fetches the nearest corridors in parallel, and ranks exact unpacked leaf coordinates by Haversine distance in metres.

---

## Local Development

Contributing to this monorepo uses [Bun](https://bun.sh/) (`>= 1.4`) for workspace management, bundling, and local preview servers (end users installing the published npm packages do **not** need Bun).

```bash
bun install
bun run build

# Run local demos against ./search_index/
bun run dev:svelte    # Svelte 5 demo (http://localhost:5173/)
bun run dev:vanilla   # Vanilla Web Component demo (http://localhost:4173/)
bun run dev:worker    # Cloudflare Worker local preview (http://localhost:8787/nz-address/)

# Validation & regression tests
bun run typecheck
bun test
bun run validate:index
bun run test:hardening
bun run audit:coords    # Differential CSV vs .bin coordinate error distribution
```

---

## Licensing & Data Attribution

- **Code:** [MIT License](./LICENSE)
- **New Zealand Address Data:** Contains data sourced from the **Land Information New Zealand (LINZ) Data Service** (`NZ Addresses`, Layer ID `123113`), licensed for reuse under **Creative Commons Attribution 4.0 International (CC BY 4.0)**, Crown Copyright. Attribution to Land Information New Zealand must be retained when redistributing or using the NZ address dataset.
- **Australian Address Data:** Incorporates or developed using **G-NAF © Geoscape Australia** licensed by the Commonwealth of Australia under the **Open Geo-coded National Address File (G-NAF) End User Licence Agreement** (based on CC BY 4.0).
  - **Mail-Sending Restriction:** The open G-NAF data must not be used for the generation of an address or the compilation of an address for the sending of mail unless the user has verified that each address to be used for the sending of mail is capable of receiving mail by reference to a secondary source of information.
  - **Privacy:** End users must only use the data in ways that are consistent with the **Australian Privacy Principles** issued under the *Privacy Act 1988 (Cth)*.
