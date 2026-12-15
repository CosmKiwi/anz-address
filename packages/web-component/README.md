# `@cosmkiwi/anz-address-elements`

Zero-dependency vanilla Web Components (`<anz-address-search>`, `<nz-address-search>`, `<au-address-search>`) for Australia & New Zealand address autocomplete — works in **React, Vue, Angular, Astro, and plain HTML**. Powered by [`@cosmkiwi/anz-address`](https://www.npmjs.com/package/@cosmkiwi/anz-address) (**18.59M+ addresses**, zero API keys).

- **Live demos:** [ANZ](https://cosm.kiwi/anz-address/) · [NZ](https://cosm.kiwi/nz-address/) · [AU](https://cosm.kiwi/au-address/)
- **GitHub:** https://github.com/CosmKiwi/anz-address

## Install

```bash
bun add @cosmkiwi/anz-address-elements
# Single-country wrappers: bun add @cosmkiwi/nz-address-elements  |  bun add @cosmkiwi/au-address-elements
```

Or drop the standalone browser bundle straight into plain HTML:

```html
<!-- Local-first default (lazy-loads static index on focus + HTTP 206 Range) -->
<anz-address-search id="addr" country="anz" bias="nz"></anz-address-search>
<!-- Also registers <nz-address-search> and <au-address-search> -->

<!-- Or Edge Worker mode (0 KB client index download) -->
<!-- <au-address-search id="addr" mode="edge"></au-address-search> -->
<script type="module" src="https://cosm.kiwi/nz-address/nz-address-search.bundle.js"></script>
<script type="module">
  document.getElementById("addr").addEventListener("select", (e) => {
    console.log(e.detail); // { fullAddress, postcode, geocodeType, lat, lon, ... }
  });
</script>
```

## Attributes & Events

- **Attributes:** `country` (`"nz" | "au" | "anz"`), `bias` (`"nz" | "au"`), `mode` (`"local" | "edge"`, defaults to `"local"`, or `"edge"` if `api-url` is set), `data-url` (alias `cdn-url`), `api-url`, `placeholder`, `value`, `max-results` (default `8`), `min-verify-chars` (default `3`), `probe-limit` (default `16`), `show-attribution` (default `true`; setting `"false"` only hides the visual footer and does not waive LINZ CC BY 4.0 / G-NAF EULA attribution obligations), `disabled`.
- **Events:**
  - `select` — `CustomEvent<ResolvedAddress>` fired when a verified address is chosen.
  - `telemetry` — `CustomEvent<AddressTelemetryEventDetail>` with Stage 1 ms & Stage 2 Range bytes.
- **Theming:** Uses Shadow DOM with CSS custom properties (`--nz-addr-bg`, `--nz-addr-fg`, `--nz-addr-border`, `--nz-addr-accent`, `--nz-addr-muted`, `--nz-addr-hover-bg`, `--nz-addr-radius`, `--nz-addr-font`).

## Licensing & Attribution

- **Code:** MIT License
- **NZ Data:** Contains data sourced from the LINZ Data Service licensed for reuse under CC BY 4.0 (Layer ID `123113`, Crown Copyright).
- **AU Data:** Incorporates or developed using G-NAF © Geoscape Australia licensed by the Commonwealth of Australia under the Open Geo-coded National Address File (G-NAF) End User Licence Agreement (CC BY 4.0; no mail-sending without secondary verification; subject to Australian Privacy Principles, *Privacy Act 1988 (Cth)*).
