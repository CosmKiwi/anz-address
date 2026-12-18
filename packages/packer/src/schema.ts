import type { StringView } from "@cosmkiwi/bun-polars";

export type CountryCode = "NZ" | "AU";
export type LocalityFormat = "suburb_city" | "suburb_state_postcode";

export interface CountryProfile {
  country: CountryCode;
  source: string;
  license: string;
  localityFormat: LocalityFormat;
  lonMin: number;
  lonSpan: number;
  latMin: number;
  latSpan: number;
  attributionFileName: string;
  attributionText: string;
  defaultDataVersionSuffix: string;
}

/**
 * Standardized 5-bit (0..31) geocode placement codes aligned with
 * Australian G-NAF GEOCODE_TYPE_AUT (and shared with future NZ parcel/building inference).
 */
export const GEOCODE_TYPE_MAP: Record<number, string> = {
  1: "BAP", // Building Access Point
  2: "FDA", // Front Door Access
  3: "BC", // Building Centroid
  4: "UCM", // Unit Centroid Manual
  5: "UC", // Unit Centroid
  6: "PAPS", // Property Access Point Setback
  7: "EA", // Emergency Access
  8: "EAS", // Emergency Access Secondary
  9: "FCS", // Frontage Centre Setback
  10: "DF", // Driveway Frontage
  11: "PAP", // Property Access Point
  12: "FC", // Frontage Centre
  13: "PCM", // Property Centroid Manual
  14: "PC", // Property Centroid
  15: "TCP", // Telephone Connection Point
  16: "ICP", // Internet Connection Point
  17: "EM", // Electricity Meter
  18: "GM", // Gas Meter
  19: "WM", // Water Meter
  20: "LB", // Letterbox
  21: "ECP", // Electricity Connection Point
  22: "GCP", // Gas Connection Point
  23: "WCP", // Water Connection Point
  24: "SCP", // Sewerage Connection Point
  25: "CDF", // Centre-line Dropped Frontage
  26: "GG", // Gap Geocode
  27: "UNK", // Unknown
  28: "STL", // Street Locality
  29: "LOC", // Locality
  30: "BCM", // Building Centroid Manual
};

export const GEOCODE_CODE_BY_NAME: Record<string, number> = Object.fromEntries(
  Object.entries(GEOCODE_TYPE_MAP).map(([id, code]) => [code, Number(id)]),
);

export const LINZ_ATTRIBUTION = `LINZ & Stats NZ Data Attribution
================================
Contains data sourced from the LINZ Data Service licensed for reuse under CC BY 4.0.
- Layer: NZ Addresses (Layer ID: 123113)
- License: Creative Commons Attribution 4.0 International (CC BY 4.0)
- Copyright: Crown Copyright (Land Information New Zealand)

When statistical geographies are included in nz-addresses.parquet:
Contains data sourced from the Stats NZ Geographic Data Service licensed for reuse under CC BY 4.0.
- Layer: Meshblock Higher Geographies 2026 (Layer ID: 123519)
- License: Creative Commons Attribution 4.0 International (CC BY 4.0)

Reuse and Redistribution Notice:
You are free to use, reuse, and share this data within personal, civic, or
commercial applications, provided attribution to the LINZ Data Service and
Stats NZ under CC BY 4.0 is retained.
`;

export const GNAF_ATTRIBUTION = `G-NAF Data Attribution
======================
Incorporates or developed using G-NAF © Geoscape Australia licensed by the
Commonwealth of Australia under the Open Geo-coded National Address File (G-NAF)
End User Licence Agreement (CC BY 4.0 with mail-sending restriction).

Mail-Sending Restriction:
The open G-NAF data must not be used for the generation of an address or the
compilation of an address for the sending of mail unless the user has verified
that each address to be used for the sending of mail is capable of receiving
mail by reference to a secondary source of information.

Privacy:
End users must only use the data in ways that are consistent with the
Australian Privacy Principles issued under the Privacy Act 1988 (Cth).
`;

export const NZ_PROFILE: CountryProfile = {
  country: "NZ",
  source: "LINZ",
  license: "CC-BY-4.0",
  localityFormat: "suburb_city",
  lonMin: 166.0,
  lonSpan: 18.0, // 166..184° wrapped (includes Chatham Islands across 180°)
  latMin: -48.0,
  latSpan: 14.0,
  attributionFileName: "LINZ_ATTRIBUTION.txt",
  attributionText: LINZ_ATTRIBUTION,
  defaultDataVersionSuffix: "LINZ",
};

export const AU_PROFILE: CountryProfile = {
  country: "AU",
  source: "G-NAF",
  license: "CC-BY-4.0-GNAF-EULA",
  localityFormat: "suburb_state_postcode",
  lonMin: 96.0,
  lonSpan: 72.0, // 96..168° (includes mainland, Tasmania & external territories)
  latMin: -45.0,
  latSpan: 37.0,
  attributionFileName: "GNAF_ATTRIBUTION.txt",
  attributionText: GNAF_ATTRIBUTION,
  defaultDataVersionSuffix: "GNAF",
};

/**
 * Country-agnostic pre-sorted columnar address table consumed by `writeBinaryIndex()`.
 * Rows MUST be sorted by:
 *   (roadName, suburb, cityOrState, ta, roadType, roadSuffix, num, sfx, unit, lon, lat)
 */
export interface CanonicalAddressColumns {
  roadName: StringView;
  roadType: StringView;
  roadSuffix: StringView;
  suburb: StringView;
  cityOrState: StringView;
  ta: StringView;
  sfx: StringView;
  lon: Float64Array;
  lat: Float64Array;
  num: Uint16Array;
  unit: Uint16Array;
  postcode: Uint16Array;
  geocodeMeta: Uint8Array;
}

/**
 * Strips diacritics/macrons and lowercases for deterministic ASCII binary search.
 */
export function foldSearchKey(str: string): string {
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Converts ALL-CAPS street types (e.g. "STATE HIGHWAY", "PARADE") to Title Case.
 */
export function toTitleCase(str: string): string {
  return str
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
