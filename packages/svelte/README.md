# @cosmkiwi/nz-address-svelte

Svelte 5 Single Smart Input New Zealand address autocomplete component powered by [`@cosmkiwi/nz-address`](https://www.npmjs.com/package/@cosmkiwi/nz-address) — 2.43M+ LINZ addresses, `< 0.5 ms` local corridor search, and HTTP `206` Range requests with zero API keys.

* **Live demo:** https://cosm.kiwi/nz-address/
* **GitHub:** https://github.com/CosmKiwi/nz-address

## Install

```bash
bun add @cosmkiwi/nz-address-svelte
# or: npm install @cosmkiwi/nz-address-svelte
```

Requires `svelte` `^5.0.0`.

## Usage

```svelte
<script lang="ts">
  import {
    AddressComplete,
    type ResolvedAddress,
  } from "@cosmkiwi/nz-address-svelte";

  let value = $state("");

  function handleSelect(address: ResolvedAddress) {
    console.log(address.fullAddress, address.lat, address.lon);
  }
</script>

<!-- Local client (~1.9 MB one-time index + HTTP 206 Range) -->
<AddressComplete bind:value onSelect={handleSelect} />

<!-- Edge Worker mode (0 KB client index download, queries Cloudflare Worker API) -->
<AddressComplete mode="edge" bind:value onSelect={handleSelect} />

<!-- Self-hosted Edge Worker (passing apiUrl automatically enables edge mode) -->
<AddressComplete apiUrl="https://your-worker.example.com/api" bind:value onSelect={handleSelect} />
```

## Props

| Prop | Type | Default | Description |
|---|---|---|---|
| `value` | `string` (bindable) | `""` | Current input text. |
| `mode` | `"local" \| "edge"` | `"local"` (or `"edge"` if `apiUrl` is set) | `"local"` downloads the ~1.9 MB binary street index once and uses HTTP 206 Range requests. `"edge"` downloads 0 KB and queries the Cloudflare Worker `/api/search` endpoint. |
| `apiUrl` | `string` | `https://cosm.kiwi/nz-address/api` | Base URL for the Edge Worker API (setting `apiUrl` automatically enables `"edge"` mode). |
| `cdnUrl` | `string` | `https://cosm.kiwi/nz-address/data` | Base URL for binary index files in `"local"` mode (set to self-host). |
| `client` | `NZAddressSearch` | — | Optional shared `NZAddressSearch` instance (`"local"` mode). |
| `placeholder` | `string` | `"Enter a New Zealand address..."` | Input placeholder. |
| `maxResults` | `number` | `8` | Max dropdown suggestions. |
| `minVerifyChars` | `number` | `3` | Min road-name chars before Range-verifying numbered queries. |
| `probeLimit` | `number` | `16` | Max candidate streets to Range-verify in parallel. |
| `showAttribution` | `boolean` | `true` | Show subtle LINZ CC BY 4.0 attribution & `ⓘ` dataset version footer in the dropdown. Setting `false` only hides the visual footer — it does not exempt your app from LINZ CC BY 4.0 attribution requirements (use `client.metadata` if rendering your own attribution UI). |
| `onSelect` | `(address: ResolvedAddress) => void` | — | Fired when a verified address is selected. |
| `onTelemetry` | `(event: AddressTelemetry) => void` | — | Optional timing & byte-size telemetry hook. |

## Styling

Theme via CSS custom properties: `--nz-addr-bg`, `--nz-addr-fg`, `--nz-addr-border`, `--nz-addr-accent`, `--nz-addr-muted`, `--nz-addr-hover-bg`, `--nz-addr-radius`, `--nz-addr-font`.

## Licensing & LINZ Attribution

* **Code:** MIT License
* **Address Data:** Land Information New Zealand (LINZ) Data Service (`NZ Addresses`, Layer ID `123113`), **CC BY 4.0** Crown Copyright.
