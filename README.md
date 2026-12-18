<p align="center">
  <img src="./assets/anz-address-hero.png" alt="@cosmkiwi/anz-address — Open, Serverless Australia &amp; New Zealand Address and Geospatial Infrastructure" width="100%" />
</p>

# `@cosmkiwi/anz-address`

[![CI](https://github.com/CosmKiwi/anz-address/actions/workflows/ci.yml/badge.svg)](https://github.com/CosmKiwi/anz-address/actions/workflows/ci.yml)
[![LINZ Weekly Sync](https://github.com/CosmKiwi/anz-address/actions/workflows/update-linz-index.yml/badge.svg)](https://github.com/CosmKiwi/anz-address/actions/workflows/update-linz-index.yml)
[![NZ Dataset](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fcosm.kiwi%2Fnz-address%2Fdata%2Fmanifest.json&query=%24.data_version&label=NZ%20LINZ&color=2563eb)](https://cosm.kiwi/nz-address/data/manifest.json)
[![AU Dataset](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fcosm.kiwi%2Fau-address%2Fdata%2Fmanifest.json&query=%24.data_version&label=AU%20G-NAF&color=0f766e)](https://cosm.kiwi/au-address/data/manifest.json)
[![Coordinate Reconstruction](https://img.shields.io/badge/coordinate%20reconstruction-0.40m%20median-16a34a)](./ARCHITECTURE.md#23-coordinate-reconstruction-antimeridian-wrapping--accuracy)
[![License: MIT](https://img.shields.io/badge/license-MIT%20%2F%20CC%20BY%204.0-64748b)](./LICENSE)

> [!WARNING]
> **Experimental / Early Preview (`0.x`):** APIs and binary index formats may evolve before `1.0`. This is an independent community project and is not affiliated with or endorsed by any government agency or data provider.

**Open, serverless address and geospatial infrastructure for Australia and New Zealand** — low-latency street search, geocoding, reverse geocoding, MCP spatial lookup, and open Zstd Parquet exports backed by **18.59M+ authoritative addresses** (**2.43M+ NZ LINZ + Stats NZ MB2026** and **16.15M+ AU G-NAF + ABS MB2026**), static `v4.0` binary indexes, and HTTP `206 Partial Content` byte-range requests.

- **Live Demos & Endpoints:** [ANZ Combined (`cosm.kiwi/anz-address/`)](https://cosm.kiwi/anz-address/) · [New Zealand (`cosm.kiwi/nz-address/`)](https://cosm.kiwi/nz-address/) · [Australia (`cosm.kiwi/au-address/`)](https://cosm.kiwi/au-address/)
- **Guides:** [Client & Components](./docs/client-and-components.md) · [Edge REST & MCP](./docs/edge-api-and-mcp.md) · [Open Zstd Parquet](./docs/parquet-datasets.md) · [Packing & Self-Hosting](./docs/packing-and-self-hosting.md)
- **Design & Roadmap:** [ARCHITECTURE.md](./ARCHITECTURE.md) · [ROADMAP.md](./ROADMAP.md) · [ANZ Package Design](./docs/anz-package-design.md)
- **API Reference & LLM Docs:** [Docs Site (TypeDoc)](https://cosmkiwi.github.io/anz-address/) · [`llms.txt`](https://cosmkiwi.github.io/anz-address/llms.txt) · [`llms-full.txt`](https://cosmkiwi.github.io/anz-address/llms-full.txt) · [`AGENTS.md`](./AGENTS.md)

- **Stage 1 (Corridor Search):** `< 0.5 ms` in-memory `O(log N)` binary search (`~2.0 MB` NZ / `~11.2 MB` AU street index, lazy-loaded on focus in local mode or `0 KB` in edge mode).
- **Stage 2 (Address & Coordinate Resolution):** Single HTTP `206` Range request (`~350 B – 2 KB`) for exact street/unit numbers, postcodes, geocode placement types, and WGS84 coordinates.
- **Atomic Releases:** Binary and Zstd Parquet artifacts are published under immutable versioned prefixes (`max-age=31536000, immutable`) referenced by a short-cached `manifest.json` (`max-age=300`) so clients never mix mismatched indexes and byte offsets.
- **Coordinate Fidelity:** The `v4.0` binary index reconstructs source coordinates with `~0.40 m` median error (NZ `0.389 m`, AU `0.406 m`). This measures encoding and reconstruction fidelity, not the physical positional accuracy of the upstream LINZ or G-NAF source points. Full unquantized `Float64` coordinates are preserved in `{nz,au}-addresses.parquet`.

```mermaid
flowchart LR
  subgraph Storage["Atomic R2 Snapshot (manifest.json + immutable prefix)"]
    S1["Stage 1 Street Index\n(~2.0 MB NZ / ~11.2 MB AU)"]
    S2["Stage 2 numbers.bin\n(HTTP 206 Range ~350 B - 2 KB)"]
    PQ["Open Zstd Parquet\n(NZ ~49 MB / AU ~243 MB)"]
  end

  subgraph Clients["Layer 1: Local-First Client"]
    UI["Core / Svelte 5 / Web Components\n(mode=local)"]
  end

  subgraph Edge["Layer 2: Edge REST & MCP"]
    W["Cloudflare Worker\n/api/search · /api/reverse · /mcp"]
  end

  subgraph Analytics["Layer 3: Remote Analytics"]
    SQL["bun-polars · DuckDB · Python · hyparquet"]
  end

  UI -->|"1. Lazy load once"| S1
  UI -->|"2. Range fetch on select"| S2
  W -->|"Worker RAM + R2 Range"| S1
  W -->|"R2 Range"| S2
  SQL -->|"HTTP 206 row-group pruning"| PQ
```

---

## Packages

### Parent Packages (`@cosmkiwi/anz-address*` — Shared Implementation)
| Package | Description |
| --- | --- |
| [`@cosmkiwi/anz-address`](./packages/core) | Zero-dependency `v4.0` binary reader, query parser, fuzzy/typo fallback, reverse geocoder, and HTTP Range client (`country: "nz" \| "au" \| "anz"`). |
| [`@cosmkiwi/anz-address-svelte`](./packages/svelte) | Svelte 5 Single Smart Input autocomplete component (`<AddressComplete />`, default `mode="local"`). |
| [`@cosmkiwi/anz-address-elements`](./packages/web-component) | Zero-dependency vanilla Web Components (`<anz-address-search>`, `<nz-address-search>`, `<au-address-search>`) for React, Vue, Astro, and plain HTML. |
| [`@cosmkiwi/anz-address-pack`](./packages/packer) | Bun-only ETL CLI powered by [`@cosmkiwi/bun-polars`](https://github.com/CosmKiwi/bun-polars) (Rust Polars 2.x via `bun:ffi`) packing LINZ NZ CSV (`~3.2s`) and AU G-NAF PSV (`~27s`) into `v4.0` binary indexes + Zstd Parquet. |
| [`@cosmkiwi/nz-address-worker`](./packages/worker) | Config-driven Cloudflare Worker serving `/nz-address/*`, `/au-address/*`, and `/anz-address/*` (R2 Range mirror, Edge REST API, Reverse Geocoder, and MCP servers). |

### Thin Country Sibling Wrappers (~15 lines each, zero duplicated logic)
| New Zealand (`country="nz"`, `mode="local"`) | Australia (`country="au"`, `mode="local"`) |
| --- | --- |
| [`@cosmkiwi/nz-address`](./packages/wrappers/nz-address) | [`@cosmkiwi/au-address`](./packages/wrappers/au-address) |
| [`@cosmkiwi/nz-address-svelte`](./packages/wrappers/nz-address-svelte) | [`@cosmkiwi/au-address-svelte`](./packages/wrappers/au-address-svelte) |
| [`@cosmkiwi/nz-address-elements`](./packages/wrappers/nz-address-elements) | [`@cosmkiwi/au-address-elements`](./packages/wrappers/au-address-elements) |
| [`@cosmkiwi/nz-address-pack`](./packages/wrappers/nz-address-pack) | *(use `@cosmkiwi/anz-address-pack --country au`)* |

---

## Quick Start

All runtime packages (`*-address`, `*-svelte`, `*-elements`) are zero-dependency standard ESM + TypeScript declarations and work with **npm, pnpm, Yarn, or Bun** on **Node 18+** and all modern browsers.

### 1. Core JS / TS (`@cosmkiwi/anz-address`, `@cosmkiwi/nz-address`, `@cosmkiwi/au-address`)

```bash
bun add @cosmkiwi/anz-address
# or single-country wrapper: bun add @cosmkiwi/nz-address  |  bun add @cosmkiwi/au-address
```

```ts
import {
  AddressSearch,
  matchLeaves,
  resolveAddress,
} from "@cosmkiwi/anz-address";

// Trans-Tasman ("anz"), New Zealand ("nz"), or Australia ("au")
// Pass { dataUrl: "https://your-bucket.example/data" } to self-host static files
const client = new AddressSearch({ country: "anz", bias: "nz" });

// Stage 1: In-memory O(log N) corridor search (<0.5 ms)
const { parsed, corridors } = await client.search("100 George Street The Rocks");

// Stage 2: HTTP 206 Range fetch (~350 B - 2 KB)
const leaves = await client.loadNumbers(corridors[0]);
const { exact } = matchLeaves(leaves, parsed.numberPart!);
const address = resolveAddress(corridors[0], exact!);
// -> { fullAddress: "100 George Street, The Rocks NSW 2000", postcode: "2000", geocodeType: "PC", lat: -33.859456, lon: 151.209123, ... }

// Auto-routed reverse geocode (NZ or AU based on coordinates, 0 wasted reads)
const nearest = await client.reverseGeocode(-41.290659, 174.78167);
```

### 2. Svelte 5 (`@cosmkiwi/anz-address-svelte`, `@cosmkiwi/nz-address-svelte`, `@cosmkiwi/au-address-svelte`)

```svelte
<script lang="ts">
  import { AddressComplete, type ResolvedAddress } from "@cosmkiwi/anz-address-svelte";

  let value = $state("");
  function handleSelect(address: ResolvedAddress) {
    console.log(address.fullAddress, address.lat, address.lon);
  }
</script>

<!-- Local-first default (lazy-loads static index on focus + HTTP 206 Range; zero backend required) -->
<AddressComplete country="anz" bias="nz" bind:value onSelect={handleSelect} />

<!-- Or Edge Worker mode (0 KB client index download; omit apiUrl to use cosm.kiwi) -->
<AddressComplete country="au" mode="edge" bind:value onSelect={handleSelect} />
```

### 3. Vanilla HTML / React / Vue (`@cosmkiwi/anz-address-elements`)

```html
<!-- Local client default (add mode="edge" for 0 KB client download via Edge Worker) -->
<anz-address-search id="addr" country="anz" bias="nz"></anz-address-search>
<!-- Single-country tags also registered: <nz-address-search>, <au-address-search> -->
<script
  type="module"
  src="https://cosm.kiwi/nz-address/nz-address-search.bundle.js"
></script>
<script type="module">
  document.getElementById("addr").addEventListener("select", (e) => {
    console.log(e.detail); // { fullAddress, postcode, geocodeType, lat, lon, ... }
  });
</script>
```

---

## Edge REST API & MCP Servers

All three live routes expose identical REST & stateless JSON-RPC 2.0 MCP endpoints:

| Scope | Base URL | REST Search & Reverse | MCP Tools (`POST /mcp`) |
| --- | --- | --- | --- |
| **ANZ Combined** | `https://cosm.kiwi/anz-address` | `/api/search?q=...&bias=nz\|au` · `/api/reverse?lat=...&lon=...` | `anz_address_search`, `anz_address_geocode`, `anz_address_reverse_geocode` |
| **New Zealand** | `https://cosm.kiwi/nz-address` | `/api/search?q=...` · `/api/reverse?lat=...&lon=...` | `nz_address_search`, `nz_address_geocode`, `nz_address_reverse_geocode` |
| **Australia** | `https://cosm.kiwi/au-address` | `/api/search?q=...` · `/api/reverse?lat=...&lon=...` | `au_address_search`, `au_address_geocode`, `au_address_reverse_geocode` |

Every forward search / geocode response returns explicit `exactMatch`, `roadMatchType` (`exact` | `normalized` | `prefix` | `fuzzy` | `none`), and `numberMatchType` (`exact` | `prefix` | `nearest` | `none`) so AI agents and API callers can distinguish verbatim matches from suggestions.

---

## Open Zstd Parquet Datasets (3-URL Public Contract)

Both **NZ LINZ (`~48.8 MB` Zstd, 100% Stats NZ Meshblock Higher Geographies 2026)** and **AU G-NAF (`~243 MB` Zstd, 100% ABS Mesh Block 2026)** are published as analytics-ready Zstd Parquet files (`100,000`-row groups, pre-sorted for row-group pruning) with CORS and `Accept-Ranges: bytes` for direct remote HTTP `206` Range queries over HTTPS:

| Purpose | URL Pattern | Cache Policy |
| --- | --- | --- |
| **Latest NZ Parquet** | `https://cosm.kiwi/nz-address/data/nz-addresses.parquet` | `public, max-age=300` (atomically resolved via `manifest.json`) |
| **Latest AU Parquet** | `https://cosm.kiwi/au-address/data/au-addresses.parquet` | `public, max-age=300` (atomically resolved via `manifest.json`) |
| **Freshness & SHA-256 Metadata** | `https://cosm.kiwi/{nz,au}-address/data/manifest.json` | `public, max-age=300` |
| **Immutable Snapshot** | `https://cosm.kiwi/{nz,au}-address/data/{artifact_prefix}/{nz,au}-addresses.parquet` | `public, max-age=31536000, immutable` |

```ts
// @cosmkiwi/bun-polars — direct remote HTTP Range scan
import { LazyFrame } from "@cosmkiwi/bun-polars";

using nz = LazyFrame.scanParquet("https://cosm.kiwi/nz-address/data/nz-addresses.parquet");
using wellington = nz.sql(`SELECT COUNT(*) AS n FROM self WHERE territorial_authority = 'Wellington City'`).collect();

using au = LazyFrame.scanParquet("https://cosm.kiwi/au-address/data/au-addresses.parquet");
using act = au.sql(`SELECT COUNT(*) AS n FROM self WHERE state = 'ACT'`).collect();
```

---

## Known Limitations & Specification

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the full `v4.0` binary wire specification, coordinate reconstruction validation (`p50 = 0.389 m` NZ / `0.406 m` AU), and atomic R2 publication protocol.

- **NZ Postcodes & PO Boxes:** LINZ `layer-123113` does not include NZ postcodes or PO Boxes (`postcode` is omitted on NZ addresses).
- **AU Mail Sending:** Open G-NAF includes postcodes (`100%` populated) and `GEOCODE_TYPE_CODE`, but is subject to the Open G-NAF EULA mail-sending restriction below.

---

## Local Development

Contributing uses [Bun](https://bun.sh/) (`>= 1.4`) for workspace management, native `@cosmkiwi/bun-polars` packing, bundling, and tests.

```bash
bun install
bun run build
bun run typecheck
bun test
bun run validate:index
bun run test:hardening

# Pack local datasets
bun run packages/packer/src/cli.ts --country nz --input ./data/linz/nz-addresses.csv --out ./search_index/nz --parquet-out ./search_index/nz/nz-addresses.parquet
bun run packages/packer/src/cli.ts --country au --input ./data/gnaf --out ./search_index/au --parquet-out ./search_index/au/au-addresses.parquet
```

---

## Fair Use, Availability & Privacy

- **Public Endpoints (`cosm.kiwi/{anz,nz,au}-address/`):** Provided free on a **best-effort, fair-use basis** for evaluation, demos, open-source tooling, and light workloads — with **no commercial SLA** or uptime guarantee. For production or high-volume workloads, self-host the static binary/Parquet artifacts on your own R2/S3 bucket and deploy `packages/worker` directly.
- **Privacy & Logging:** The public Cloudflare Worker does not require accounts, cookies, or API keys and does not maintain a user or query history database. Standard Cloudflare Workers invocation logs are enabled for short-term operational debugging/abuse mitigation; because address searches and reverse-geocoding coordinates can contain personal or residential location data, avoid sending sensitive user queries to the public demo endpoint and use **Local Mode** (`mode="local"`) or a self-hosted Worker for privacy-sensitive production apps.

---

## Licensing & Data Attribution

- **Code:** [MIT License](./LICENSE)
- **New Zealand Address & Statistical Geography Data:** Contains data sourced from the **LINZ Data Service** (`NZ Addresses`, Layer ID `123113`, Crown Copyright) and **Stats NZ Geographic Data Service** (`Meshblock Higher Geographies 2026`, Layer ID `123519`), both licensed for reuse under **CC BY 4.0**. Attribution to the LINZ Data Service and Stats NZ under CC BY 4.0 must be retained when redistributing or using the NZ dataset.
- **Australian Address Data:** Incorporates or developed using **G-NAF © Geoscape Australia** licensed by the Commonwealth of Australia under the **Open Geo-coded National Address File (G-NAF) End User Licence Agreement** (based on CC BY 4.0).
  - **Mail-Sending Restriction:** The open G-NAF data must not be used for the generation of an address or the compilation of an address for the sending of mail unless the user has verified that each address to be used for the sending of mail is capable of receiving mail by reference to a secondary source of information.
  - **Privacy:** End users must only use the data in ways that are consistent with the **Australian Privacy Principles** issued under the *Privacy Act 1988 (Cth)*.
