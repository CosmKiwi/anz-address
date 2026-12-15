# `@cosmkiwi/anz-address-svelte`

Svelte 5 Single Smart Input Australia & New Zealand address autocomplete component powered by [`@cosmkiwi/anz-address`](https://www.npmjs.com/package/@cosmkiwi/anz-address) — **18.59M+ addresses** (2.43M+ NZ LINZ + 16.15M+ AU G-NAF), local-first default (`mode="local"`) with optional `0 KB` Edge Worker mode (`mode="edge"`).

- **Live demos:** [ANZ](https://cosm.kiwi/anz-address/) · [NZ](https://cosm.kiwi/nz-address/) · [AU](https://cosm.kiwi/au-address/)
- **GitHub:** https://github.com/CosmKiwi/anz-address

## Install

```bash
bun add @cosmkiwi/anz-address-svelte
# Single-country wrappers: bun add @cosmkiwi/nz-address-svelte  |  bun add @cosmkiwi/au-address-svelte
```

Requires `svelte` `^5.0.0`.

## Usage

```svelte
<script lang="ts">
  import {
    AddressComplete,
    type ResolvedAddress,
  } from "@cosmkiwi/anz-address-svelte";

  let value = $state("");

  function handleSelect(address: ResolvedAddress) {
    console.log(address.fullAddress, address.lat, address.lon);
  }
</script>

<!-- Local-first default (lazy-loads static index on focus + HTTP 206 Range; zero backend required) -->
<AddressComplete country="anz" bias="nz" bind:value onSelect={handleSelect} />

<!-- Single-country local client -->
<AddressComplete country="nz" bind:value onSelect={handleSelect} />

<!-- Edge Worker mode (0 KB client index download) -->
<AddressComplete country="au" mode="edge" bind:value onSelect={handleSelect} />

<!-- Self-hosted Edge Worker (passing apiUrl automatically enables edge mode) -->
<AddressComplete apiUrl="https://your-worker.example.com/api" bind:value onSelect={handleSelect} />
```

## Props

| Prop | Type | Default | Description |
|---|---|---|---|
| `country` | `"nz" \| "au" \| "anz"` | `"anz"` (`"nz"` / `"au"` on wrappers) | Dataset(s) to query. |
| `bias` | `"nz" \| "au"` | — | Tie-breaker country preference in `"anz"` mode when both NZ & AU match equally. |
| `mode` | `"local" \| "edge"` | `"local"` *(or `"edge"` if `apiUrl` is set)* | `"local"` lazy-loads the static binary index on focus (`~2 MB` NZ / `~11.2 MB` AU) + HTTP 206 Range. `"edge"` downloads `0 KB` and queries the Cloudflare Worker `/api/search` endpoint. |
| `dataUrl` | `string \| { nz?: string; au?: string }` | Auto-selected by `country` | Base URL(s) for binary index files in `"local"` mode (alias: `cdnUrl`). |
| `apiUrl` | `string` | Auto-selected by `country` | Base URL for the Edge Worker API (setting `apiUrl` automatically enables `"edge"` mode). |
| `client` | `AddressSearch \| NZAddressSearch` | — | Optional shared client instance (`"local"` mode). |
| `value` | `string` (bindable) | `""` | Current input text. |
| `placeholder` | `string` | Country-aware default | Input placeholder. |
| `maxResults` | `number` | `8` | Max dropdown suggestions. |
| `minVerifyChars` | `number` | `3` | Min road-name chars before Range-verifying numbered queries. |
| `probeLimit` | `number` | `16` | Max candidate streets to Range-verify in parallel. |
| `showAttribution` | `boolean` | `true` | Show subtle LINZ CC BY 4.0 / G-NAF EULA attribution & `ⓘ` dataset version footer. Setting `false` only hides the visual footer and does not waive attribution obligations. |
| `onSelect` | `(address: ResolvedAddress) => void` | — | Fired when a verified address is selected. |
| `onTelemetry` | `(event: AddressTelemetry) => void` | — | Optional timing & byte-size telemetry hook. |

## Styling

Theme via CSS custom properties: `--nz-addr-bg`, `--nz-addr-fg`, `--nz-addr-border`, `--nz-addr-accent`, `--nz-addr-muted`, `--nz-addr-hover-bg`, `--nz-addr-radius`, `--nz-addr-font`.

## Licensing & Attribution

- **Code:** MIT License
- **NZ Data:** Contains data sourced from the LINZ Data Service licensed for reuse under CC BY 4.0 (Layer ID `123113`, Crown Copyright).
- **AU Data:** Incorporates or developed using G-NAF © Geoscape Australia licensed by the Commonwealth of Australia under the Open Geo-coded National Address File (G-NAF) End User Licence Agreement (CC BY 4.0; no mail-sending without secondary verification; subject to Australian Privacy Principles, *Privacy Act 1988 (Cth)*).
