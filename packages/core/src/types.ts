export type LocalityFormat = "suburb_city" | "suburb_state_postcode";

export interface DatasetMetadata {
  schemaVersion: string;
  datasetVersion: string;
  artifactPrefix?: string;
  country: string;
  source: string;
  license: string;
  createdAt?: string;
  addressCount: number;
}

export interface CorridorResult {
  id: number;
  roadName: string;
  roadType: string;
  suburb: string;
  cityOrTa: string;
  /** Optional Stage 1 primary 4-digit postcode hint from suburbs.bin (v4.0+). */
  primaryPostcode?: string;
  /** Optional ISO country code from manifest (e.g. "NZ", "AU"). */
  country?: string;
  /** Optional display format for locality (default "suburb_city"). */
  localityFormat?: LocalityFormat;
  leafCount: number;
  leafOffset: number;
  maxNum: number;
  centroidLon: number;
  centroidLat: number;
}

export interface AddressLeaf {
  label: string;
  unit: number;
  num: number;
  suffix: string;
  /** Authoritative per-address 4-digit postcode (v4.0+, omitted when 0 / unavailable). */
  postcode?: string;
  /** G-NAF-aligned geocode placement type code (e.g. "BC", "PC", "PAP", v4.0+). */
  geocodeType?: string;
  /** Geocode reliability code 1..6 (v4.0+, omitted when 0 / unavailable). */
  geocodeReliability?: number;
  lon: number;
  lat: number;
}

export interface ParsedAddressNumber {
  raw: string;
  unit?: number;
  num: number;
  suffix?: string;
}

export interface ParsedAddressQuery {
  raw: string;
  numberPart: ParsedAddressNumber | null;
  roadQuery: string;
}

export interface LeafMatchResult {
  exact: AddressLeaf | null;
  matches: AddressLeaf[];
  isNearestFallback: boolean;
}

export interface ResolvedAddress {
  fullAddress: string;
  streetAddress: string;
  suburb: string;
  cityOrTa: string;
  postcode?: string;
  geocodeType?: string;
  geocodeReliability?: number;
  corridor: CorridorResult;
  leaf: AddressLeaf;
  lon: number;
  lat: number;
}

export interface ReverseGeocodeMatch {
  address: ResolvedAddress;
  distanceMeters: number;
}

export interface ReverseGeocodeOptions {
  /** Maximum number of nearest addresses to return (default 5). */
  maxResults?: number;
  /** Number of nearest corridor centroids to Range-fetch (default 5). */
  probeCorridors?: number;
  /** Optional maximum distance cutoff in metres (default 5000). */
  maxDistanceMeters?: number;
}

export interface ReverseGeocodeResult {
  lat: number;
  lon: number;
  matches: ReverseGeocodeMatch[];
  outOfCoverage?: boolean;
  telemetry: {
    stage1Ms: number;
    stage2Ms: number;
    rangeBytes: number;
    corridorsProbed: number;
  };
}

export interface SearchCorridorsOptions {
  maxResults?: number;
  minMaxNum?: number;
  /** Enable typo and mid-string fallback when exact prefix search finds 0 matches (default true). */
  fuzzyFallback?: boolean;
}

export type MatchType = "exact" | "normalized" | "prefix" | "fuzzy" | "none";
export type NumberMatchType = "exact" | "prefix" | "nearest" | "none";

export interface SmartSearchResult {
  parsed: ParsedAddressQuery;
  corridors: CorridorResult[];
  matchType: MatchType;
  durationMs: number;
}

export interface LoadNumbersResult {
  leaves: AddressLeaf[];
  byteLength: number;
  fromCache: boolean;
  durationMs: number;
}

export type AddressCountry = "nz" | "au" | "anz";
export type BiasCountry = "nz" | "au";

export interface AnzDataUrls {
  nz?: string;
  au?: string;
}

export interface AddressSearchOptions {
  /** Target country dataset(s): `"nz"`, `"au"`, or `"anz"` (both NZ & AU). */
  country?: AddressCountry;
  /** Optional tie-breaker country preference when `country="anz"` and both match equally. */
  bias?: BiasCountry;
  /**
   * Base URL(s) where the binary index files and manifest are hosted.
   * Accepts a single URL string (for `"nz"` or `"au"`) or `{ nz?, au? }` (for `"anz"`).
   */
  dataUrl?: string | AnzDataUrls;
  /** Backwards-compatible alias for `dataUrl`. */
  cdnUrl?: string;
  /** Optional custom `fetch` implementation for Range/manifest requests (useful for tests or custom storage backends). */
  fetch?: typeof fetch;
  /**
   * Provide preloaded ArrayBuffers directly (useful for Node, Bun, or offline test harnesses).
   */
  buffers?: {
    roadNames: ArrayBuffer;
    corridors: ArrayBuffer;
    suburbs: ArrayBuffer;
    strings: ArrayBuffer;
    manifest: any;
    numbers?: ArrayBuffer;
  };
}

/** Backwards-compatible alias for `AddressSearchOptions`. */
export type NZAddressOptions = AddressSearchOptions;
