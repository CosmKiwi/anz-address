# `@cosmkiwi/anz-address`

Zero-dependency Australia & New Zealand address search, geocoding, and reverse geocoding engine backed by **18.59M+ authoritative addresses** (**2.43M+ NZ LINZ** + **16.15M+ AU G-NAF**), static `v4.0` binary indexes, and HTTP `206 Partial Content` byte-range requests.

- **Live demos:** [ANZ](https://cosm.kiwi/anz-address/) · [NZ](https://cosm.kiwi/nz-address/) · [AU](https://cosm.kiwi/au-address/)
- **GitHub:** https://github.com/CosmKiwi/anz-address

## Install

```bash
bun add @cosmkiwi/anz-address
# Single-country wrappers: bun add @cosmkiwi/nz-address  |  bun add @cosmkiwi/au-address
```

## Quick Start

```ts
import {
  AddressSearch,
  matchLeaves,
  resolveAddress,
} from "@cosmkiwi/anz-address";

// country: "anz" (default) | "nz" | "au"
// Optional: bias ("nz" | "au"), dataUrl (string | { nz?, au? }), fetch (custom Range reader)
const client = new AddressSearch({ country: "anz", bias: "nz" });

// Stage 1: In-memory O(log N) corridor search (<0.5 ms)
const { parsed, corridors } = await client.search("100 George Street The Rocks");

// Stage 2: HTTP 206 Range fetch (~350 B – 2 KB)
const leaves = await client.loadNumbers(corridors[0]);
const { exact } = matchLeaves(leaves, parsed.numberPart!);
const address = resolveAddress(corridors[0], exact!);
// -> { fullAddress: "100 George Street, The Rocks NSW 2000", postcode: "2000", geocodeType: "PC", lat: -33.859456, lon: 151.209123, ... }

// Auto-routed reverse geocode (NZ or AU by coordinates, 0 wasted reads)
const nearest = await client.reverseGeocode(-41.290659, 174.78167);

// Programmatic dataset & attribution metadata
console.log(client.metadata);
```

## Features

- **Zero dependencies** — works in browsers, Node 18+, Bun, and Cloudflare Workers.
- **Backwards-compatible `v4.0` + `v3.0`–`v3.2` binary reader** — supports 5-digit high-rise unit numbers, 4-digit postcodes, G-NAF-aligned geocode placement types (`BC`, `PC`, `FCS`, `PAPS`, etc.), and `road_name_suffix`.
- **Single-box query parsing** — house numbers, units (`1205/180`, `Unit 2, 14B`), macrons (`Māngere`, `Ōtāhuhu`), NZ shorthands (`SH10`, `Mt`, `Saint`, `Pde`, `Tce`), Māori/English dual city aliases, and bounded Damerau-Levenshtein typo fallback.
- **Custom `fetch` support** — inject a local file, R2, S3, or test Range reader without overriding `globalThis.fetch`.

## UI Packages

- **Svelte 5:** [`@cosmkiwi/anz-address-svelte`](https://www.npmjs.com/package/@cosmkiwi/anz-address-svelte) (`@cosmkiwi/nz-address-svelte`, `@cosmkiwi/au-address-svelte`)
- **Vanilla Web Components (React / Vue / Astro / HTML):** [`@cosmkiwi/anz-address-elements`](https://www.npmjs.com/package/@cosmkiwi/anz-address-elements) (`@cosmkiwi/nz-address-elements`, `@cosmkiwi/au-address-elements`)

## Licensing & Attribution

- **Code:** MIT License
- **NZ Data:** Contains data sourced from the LINZ Data Service licensed for reuse under CC BY 4.0 (Layer ID `123113`, Crown Copyright).
- **AU Data:** Incorporates or developed using G-NAF © Geoscape Australia licensed by the Commonwealth of Australia under the Open Geo-coded National Address File (G-NAF) End User Licence Agreement (CC BY 4.0; must not be used for sending mail without secondary verification; subject to Australian Privacy Principles, *Privacy Act 1988 (Cth)*).
