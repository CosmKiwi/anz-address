# Client SDK, Svelte 5 & Web Components

`@cosmkiwi/anz-address` provides zero-dependency ESM packages for headless TypeScript/JavaScript, Svelte 5, and vanilla Web Components (React, Vue, Angular, Astro, plain HTML), plus thin single-country wrappers for New Zealand and Australia.

## Package Matrix

| Package | Exports / Tags | Default `country` | Default `mode` |
| :--- | :--- | :--- | :--- |
| `@cosmkiwi/anz-address` | `AddressSearch`, `NZAddressSearch`, `AUAddressSearch`, `matchLeaves`, `resolveAddress` | `"anz"` (or pinned per class) | `"local"` |
| `@cosmkiwi/anz-address-svelte` | `<AddressComplete />` | `"anz"` | `"local"` |
| `@cosmkiwi/anz-address-elements` | `<anz-address-search>`, `<nz-address-search>`, `<au-address-search>` | `"anz"` / `"nz"` / `"au"` | `"local"` |
| `@cosmkiwi/nz-address{,-svelte,-elements}` | Thin NZ wrappers | `"nz"` | `"local"` |
| `@cosmkiwi/au-address{,-svelte,-elements}` | Thin AU wrappers | `"au"` | `"local"` |

## Choosing `mode="local"` vs `mode="edge"`

- **`mode="local"` (default):** Lazy-loads the Stage 1 street index on input focus (`~2.0 MB` NZ, `~11.2 MB` AU, `~13.2 MB` combined ANZ), searches locally in `< 0.5 ms`, and fetches a single HTTP `206` Range slice (`~350 B – 2 KB`) on address selection. Ideal for NZ-only forms, offline/PWA apps, and zero-backend deployments.
- **`mode="edge"`:** `0 KB` client index download — queries the Cloudflare Edge Worker (`/api/search`). Recommended for public AU or combined ANZ web forms. Passing `apiUrl` automatically implies `mode="edge"`.

## Headless Core Client (`@cosmkiwi/anz-address`)

```ts
import { AddressSearch } from "@cosmkiwi/anz-address";

const client = new AddressSearch({
  country: "anz", // "nz" | "au" | "anz"
  bias: "nz",     // tie-breaker when country="anz"
  // Optional overrides:
  // dataUrl: { nz: "https://my-cdn/nz", au: "https://my-cdn/au" },
  // fetch: customFetch, // inject custom fetch for tests or private R2/S3
});

await client.init();

// Smart forward search (Stage 1 corridor + Stage 2 HTTP 206 Range resolution)
const { results } = await client.searchSmart("55 Cable Street Wellington", 5);
console.log(results[0]);
// { fullAddress: "55 Cable Street, Te Aro, Wellington", lat: -41.290659, lon: 174.781671, ... }

// Reverse geocode (auto-routed by country bounding box in "anz" mode)
const rev = await client.reverseGeocode(-33.8612, 151.209, {
  maxResults: 3,
  maxDistanceMeters: 500,
});
console.log(rev.matches[0]);
```

## Svelte 5 (`@cosmkiwi/anz-address-svelte`)

```svelte
<script lang="ts">
  import { AddressComplete } from "@cosmkiwi/anz-address-svelte";
  import type { ResolvedAddress } from "@cosmkiwi/anz-address";

  let selected = $state<ResolvedAddress | null>(null);
</script>

<!-- Trans-Tasman Edge Mode (0 KB client download, NZ tie-breaker) -->
<AddressComplete
  country="anz"
  mode="edge"
  bias="nz"
  onSelect={(addr) => (selected = addr)}
/>

<!-- NZ Local Mode (zero backend, lazy-loads ~2.0 MB index on focus) -->
<AddressComplete
  country="nz"
  mode="local"
  onSelect={(addr) => (selected = addr)}
/>
```

## Web Components (`@cosmkiwi/anz-address-elements`)

Works in plain HTML, React, Vue, Angular, and Astro with Shadow DOM isolation:

```html
<anz-address-search id="addr" country="anz" mode="edge" bias="au"></anz-address-search>
<!-- Single-country tags also registered: <nz-address-search>, <au-address-search> -->

<script
  type="module"
  src="https://cosm.kiwi/nz-address/nz-address-search.bundle.js"
></script>
<script>
  document.getElementById("addr").addEventListener("address-select", (e) => {
    console.log(e.detail); // ResolvedAddress
  });
</script>
```

### Shared Component Props & Attributes

| Svelte Prop | HTML Attribute | Values / Default | Notes |
| :--- | :--- | :--- | :--- |
| `country` | `country` | `"anz" \| "nz" \| "au"` | Defaults to `"anz"` on parent, pinned on country wrappers |
| `mode` | `mode` | `"local" \| "edge"` (default `"local"`) | Setting `apiUrl` implies `"edge"` |
| `bias` | `bias` | `"nz" \| "au"` | Tie-breaker when `country="anz"` |
| `dataUrl` (`cdnUrl`) | `data-url` (`cdn-url`) | `string \| { nz, au }` | Static binary index / manifest base URL (`mode="local"`) |
| `apiUrl` | `api-url` | `string` | Edge Worker API base including `/api` (e.g. `https://cosm.kiwi/anz-address/api`) |
| `showAttribution` | `show-attribution` | `boolean` (default `true`) | Hiding the visual footer does not remove CC BY 4.0 / G-NAF EULA attribution obligations |
