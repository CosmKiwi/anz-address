export { NZAddressSearch } from "./client.js";
export {
  NZ_LOCALITY_ALIASES,
  STREET_TYPE_ABBREVIATIONS,
  boundedEditDistance,
  foldText,
  formatCorridorLocality,
  formatCorridorStreet,
  haversineMeters,
  isValidWgs84,
  isWithinNzBbox,
  matchLeaves,
  normalizeRoadQuery,
  parseAddressQuery,
  resolveAddress,
} from "./query.js";
export {
  BinaryIndexReader,
  validateBinaryBuffers,
  validateManifest,
} from "./reader.js";
export { fetchByteRange } from "./range.js";
export type {
  AddressLeaf,
  CorridorResult,
  DatasetMetadata,
  LeafMatchResult,
  LoadNumbersResult,
  LocalityFormat,
  MatchType,
  NZAddressOptions,
  NumberMatchType,
  ParsedAddressNumber,
  ParsedAddressQuery,
  ResolvedAddress,
  ReverseGeocodeMatch,
  ReverseGeocodeOptions,
  ReverseGeocodeResult,
  SearchCorridorsOptions,
  SmartSearchResult,
} from "./types.js";
