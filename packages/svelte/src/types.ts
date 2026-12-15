import type {
  AddressCountry,
  AddressSearch,
  AnzDataUrls,
  BiasCountry,
  NZAddressSearch,
  ResolvedAddress,
} from "@cosmkiwi/anz-address";

export type AddressSearchMode = "local" | "edge";

export interface AddressTelemetry {
  stage: "init" | "corridor-search" | "range-fetch" | "edge-search";
  durationMs: number;
  byteLength?: number;
  fromCache?: boolean;
  resultCount?: number;
  query?: string;
}

export interface AddressCompleteProps {
  /** Target country dataset(s): `"nz"`, `"au"`, or `"anz"` (default `"anz"` on `@cosmkiwi/anz-address-svelte`). */
  country?: AddressCountry;
  /** Optional tie-breaker country preference when `country="anz"` and both NZ & AU match equally. */
  bias?: BiasCountry;
  /**
   * Search execution mode:
   * - `"local"` (default): lazy-loads static binary street index on focus and uses HTTP 206 Range requests.
   * - `"edge"`: 0 KB client index download; queries the Cloudflare Edge Worker `/api/search` endpoint.
   * Automatically defaults to `"edge"` if `apiUrl` is provided.
   */
  mode?: AddressSearchMode;
  /** Base URL for the Edge Worker API (auto-selected by `country` when omitted). Implies `mode="edge"` when set. */
  apiUrl?: string;
  /** Base URL(s) where the binary index files and manifest are hosted (used in `"local"` mode). */
  dataUrl?: string | AnzDataUrls;
  /** Backwards-compatible alias for `dataUrl`. */
  cdnUrl?: string;
  /** Optional pre-configured AddressSearch / NZAddressSearch instance (used in `"local"` mode). */
  client?: AddressSearch | NZAddressSearch;
  /** Bound text value of the input. */
  value?: string;
  /** Input placeholder text (auto-selected by `country` when omitted). */
  placeholder?: string;
  /** Maximum corridor or number suggestions to display. */
  maxResults?: number;
  /** Minimum road-name characters before firing Range verification for numbered queries (default 3). */
  minVerifyChars?: number;
  /** Maximum candidate corridors to Range-verify in parallel for numbered queries (default 16). */
  probeLimit?: number;
  /** Disable the input. */
  disabled?: boolean;
  /** Optional HTML id for the input element. */
  id?: string;
  /** Optional HTML name for form submission. */
  name?: string;
  /**
   * Show subtle attribution & dataset version info footer in the dropdown (default true).
   * Setting this to `false` only hides the built-in visual footer — applications must still
   * satisfy LINZ CC BY 4.0 and/or G-NAF EULA attribution obligations.
   */
  showAttribution?: boolean;
  /** Fired when a full address (with exact lat/lon) is selected. */
  onSelect?: (address: ResolvedAddress) => void;
  /** Optional telemetry callback for benchmarking latency & Range bytes. */
  onTelemetry?: (event: AddressTelemetry) => void;
}
