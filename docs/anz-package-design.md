# ANZ Address — Parent Engine & Country Wrapper Architecture

This document specifies the `v0.4.0` package architecture, unified component API, and repository migration plan (`CosmKiwi/nz-address` → `CosmKiwi/anz-address`).

---

## 1. Design Goals

1. **Single Source of Truth:** 100% of the binary reader, query parser, reverse geocoder, Svelte 5 UI, Web Component, Worker, and Rust/Polars packer live in the `@cosmkiwi/anz-address*` parent packages.
2. **Thin Country Sibling Wrappers:** `@cosmkiwi/nz-address*` and `@cosmkiwi/au-address*` are ~15-line re-export wrappers that pin `country="nz"` or `country="au"` with zero duplicated logic.
3. **Local-First by Default (`mode="local"`):** Every package (`anz`, `nz`, `au`) defaults to `mode="local"` (lazy-loading the static binary index on input `focus` + HTTP `206 Partial Content` Range requests) so apps work purely off static object storage (R2/S3/CDN) with zero edge compute dependency. Switching to `mode="edge"` (`0 KB` client download) is a single prop/attribute opt-in.
4. **100% Backwards Compatibility:** Existing `@cosmkiwi/nz-address*` consumers (`NZAddressSearch`, `<nz-address-search>`, `cdnUrl`) continue working unchanged.

---

## 2. Package Hierarchy

### Parent Packages (Full Implementation)
| Package | Exports / Custom Element | Default `country` | Default `mode` |
|---|---|---|---|
| `@cosmkiwi/anz-address` | `AddressSearch`, `BinaryIndexReader`, `parseAddressQuery`, `matchLeaves`, `resolveAddress` | `"anz"` | `"local"` |
| `@cosmkiwi/anz-address-svelte` | `<AddressComplete />` | `"anz"` | `"local"` |
| `@cosmkiwi/anz-address-elements` | `<anz-address-search>` | `"anz"` | `"local"` |
| `@cosmkiwi/anz-address-pack` | `anz-address-pack` CLI (`--country nz \| au`) | `"nz"` | — |

### Thin Sibling Wrappers (~15 lines each)
| Package | Exports / Custom Element | Pinned `country` | Default `mode` |
|---|---|---|---|
| `@cosmkiwi/nz-address` | Re-exports `AddressSearch` (aliased as `NZAddressSearch`) | `"nz"` | `"local"` |
| `@cosmkiwi/nz-address-svelte` | `<AddressComplete />` wrapper | `"nz"` | `"local"` |
| `@cosmkiwi/nz-address-elements` | `<nz-address-search>` subclass | `"nz"` | `"local"` |
| `@cosmkiwi/nz-address-pack` | Re-export / bin alias to `@cosmkiwi/anz-address-pack` | `"nz"` | — |
| `@cosmkiwi/au-address` | Re-exports `AddressSearch` (aliased as `AUAddressSearch`) | `"au"` | `"local"` |
| `@cosmkiwi/au-address-svelte` | `<AddressComplete />` wrapper | `"au"` | `"local"` |
| `@cosmkiwi/au-address-elements` | `<au-address-search>` subclass | `"au"` | `"local"` |

---

## 3. Unified Component Parameters

All Svelte 5 (`<AddressComplete />`) and Web Component (`<anz-address-search>`, `<nz-address-search>`, `<au-address-search>`) variants expose the exact same parameter surface:

| Svelte Prop | HTML Attribute | Type | Default | Description |
|---|---|---|---|---|
| `country` | `country` | `"nz" \| "au" \| "anz"` | Package default | Dataset(s) to query |
| `mode` | `mode` | `"local" \| "edge"` | `"local"` *(auto-switches to `"edge"` if `apiUrl` is set)* | `"local"` lazy-loads static `.bin` index on focus (`~2 MB` NZ / `~11.2 MB` AU) + HTTP 206 Range; `"edge"` = `0 KB` client download via Worker `/api/search` |
| `bias` | `bias` | `"nz" \| "au"` | `undefined` | Tie-breaker country preference in `"anz"` mode when both NZ and AU match equally (e.g. `"100 George Street"`) |
| `dataUrl` | `data-url` | `string \| { nz?: string; au?: string }` | Auto-selected by `country` | Base URL for static binary index files (`manifest.json`, `*.bin`) in `"local"` mode |
| `cdnUrl` | `cdn-url` | `string` | *(alias of `dataUrl`)* | Backwards-compatible alias for `dataUrl` |
| `apiUrl` | `api-url` | `string` | Auto-selected by `country` | Base URL for Edge Worker API (`/nz-address/api`, `/au-address/api`, `/anz-address/api`) in `"edge"` mode |
| `showAttribution` | `show-attribution` | `boolean` | `true` | Displays subtle `ⓘ` footer auto-detecting LINZ CC BY 4.0 and/or G-NAF EULA attribution |
| `value` | `value` | `string` | `""` | Bound input text value |
| `placeholder` | `placeholder` | `string` | Country-aware default | Input placeholder |
| `maxResults` | `max-results` | `number` | `8` | Max dropdown suggestions |
| `minVerifyChars` | `min-verify-chars` | `number` | `3` | Min street chars before Range verification on numbered queries |
| `probeLimit` | `probe-limit` | `number` | `16` | Max candidate corridors verified in parallel |
| `disabled`, `id`, `name` | `disabled`, `id`, `name` | `boolean` / `string` | — | Standard HTML form controls |
| `onSelect` | `select` event | `(addr: ResolvedAddress) => void` | — | Emits resolved address with `country`, `lat`, `lon`, `postcode`, `geocodeType` |
| `onTelemetry` | `telemetry` event | `(t: AddressTelemetry) => void` | — | Emits Stage 1 / Stage 2 / Edge timing and byte-range telemetry |

---

## 4. Multi-Country Execution Semantics (`country="anz"`)

- **Local Mode (`country="anz"`, `mode="local"`):**
  - Lazily initializes both NZ (`~2 MB`) and AU (`~11.2 MB`) `BinaryIndexReader` instances on first input focus (`0 KB` on page load).
  - Runs Stage 1 searches in parallel (`< 1 ms` combined), ranks by match quality (`exact` > `normalized` > `prefix` > `fuzzy`), breaks ties using `bias`, and Range-fetches only the winning corridors from their respective `dataUrl.nz` / `dataUrl.au`.
  - `reverseGeocode(lat, lon)` routes directly to NZ or AU by coordinate bounding box (`0` wasted cross-country Range reads).
- **Edge Mode (`country="anz"`, `mode="edge"`):**
  - Queries `GET ${apiUrl}/search?q=...&limit=...(&bias=nz|au)` on the Cloudflare Edge Worker (`0 KB` client binary download).

---

## 5. Repository Rename & npm OIDC Migration Checklist

1. Rename GitHub repository `CosmKiwi/nz-address` → `CosmKiwi/anz-address` (GitHub automatically redirects all existing `nz-address` git/web URLs).
2. Update `repository.url` and `homepage` in root & workspace `package.json` files.
3. Update npmjs.com **Trusted Publisher → Repository** (`anz-address`) for the 4 existing `@cosmkiwi/nz-address*` packages.
4. Perform one-time initial publish (or npm Trusted Publisher creation) for the new `@cosmkiwi/anz-address*` and `@cosmkiwi/au-address*` packages, then let `.github/workflows/release.yml` publish all packages in topological order via keyless OIDC.
