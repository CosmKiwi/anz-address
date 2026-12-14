import type { NZAddressSearch, ResolvedAddress } from "@cosmkiwi/nz-address";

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
  /**
   * Search execution mode:
   * - `"local"` (default): downloads the ~1.9 MB binary street index once and uses HTTP 206 Range requests.
   * - `"edge"`: 0 KB client index download; queries the Cloudflare Edge Worker `/api/search` endpoint.
   * Automatically defaults to `"edge"` if `apiUrl` is provided.
   */
  mode?: AddressSearchMode;
  /** Base URL for the Edge Worker API (default `"https://cosm.kiwi/nz-address/api"`). Implies `mode="edge"` when set. */
  apiUrl?: string;
  /** Base URL where the 5 binary index files and manifest are hosted (used in `"local"` mode). */
  cdnUrl?: string;
  /** Optional pre-configured NZAddressSearch instance (used in `"local"` mode). */
  client?: NZAddressSearch;
  /** Bound text value of the input. */
  value?: string;
  /** Input placeholder text. */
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
   * Show subtle LINZ attribution & dataset version info footer in the dropdown (default true).
   * Setting this to `false` only hides the built-in visual footer — applications must still
   * satisfy LINZ CC BY 4.0 attribution obligations (e.g. via your app footer or `client.metadata`).
   */
  showAttribution?: boolean;
  /** Fired when a full address (with exact lat/lon) is selected. */
  onSelect?: (address: ResolvedAddress) => void;
  /** Optional telemetry callback for benchmarking latency & Range bytes. */
  onTelemetry?: (event: AddressTelemetry) => void;
}
