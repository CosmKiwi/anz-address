import type { Env } from "./env.js";

export type DatasetCountry = "NZ" | "AU";

export interface DatasetBbox {
  latMin: number;
  latMax: number;
  lonMin: number;
  lonMax: number;
  wrapAntimeridian: boolean;
}

export interface DemoPreset {
  label: string;
  lat: number;
  lon: number;
}

export interface DatasetConfig {
  country: DatasetCountry;
  basePath: string;
  r2Prefix: string;
  bundlePrefix: string;
  parquetFile: string;
  attributionFile: string;
  allowedDataFiles: ReadonlySet<string>;
  bbox: DatasetBbox;
  mcpServerName: string;
  mcpToolPrefix: string;
  mcpCountryLabel: string;
  mcpSourceLabel: string;
  mcpExampleLat: number;
  mcpExampleLon: number;
  demo: {
    title: string;
    heading: string;
    tagline: string;
    placeholder: string;
    defaultReverseLat: number;
    defaultReverseLon: number;
    presets: DemoPreset[];
    mcpExactQuery: string;
    mcpTypoQuery: string;
    mcpPrefixQuery: string;
    parquetSampleWhere: string;
    footerAttribution: string;
    tier1Mode: "local" | "edge";
    tier1Subtitle: string;
  };
}

const COMMON_BIN_FILES = [
  "road_names.bin",
  "corridors.bin",
  "suburbs.bin",
  "strings.bin",
  "numbers.bin",
  "manifest.json",
];

export function isWithinDatasetBbox(
  lat: number,
  lon: number,
  bbox: DatasetBbox,
): boolean {
  const normLon = bbox.wrapAntimeridian && lon < 0 ? lon + 360 : lon;
  return (
    lat >= bbox.latMin &&
    lat <= bbox.latMax &&
    normLon >= bbox.lonMin &&
    normLon <= bbox.lonMax
  );
}

export function buildDatasetConfigs(env: Partial<Env>): Record<"nz" | "au", DatasetConfig> {
  const nzBasePath = (env.BASE_PATH ?? "/nz-address").replace(/\/$/, "");
  const nzR2Prefix = (env.R2_PREFIX ?? "v1").replace(/^\/|\/$/g, "");
  const auBasePath = "/au-address";
  const auR2Prefix = "au/v1";

  const nz: DatasetConfig = {
    country: "NZ",
    basePath: nzBasePath,
    r2Prefix: nzR2Prefix,
    bundlePrefix: nzR2Prefix,
    parquetFile: "nz-addresses.parquet",
    attributionFile: "LINZ_ATTRIBUTION.txt",
    allowedDataFiles: new Set([
      ...COMMON_BIN_FILES,
      "LINZ_ATTRIBUTION.txt",
      "nz-addresses.parquet",
    ]),
    bbox: {
      latMin: -48.5,
      latMax: -33.5,
      lonMin: 165.5,
      lonMax: 184.5,
      wrapAntimeridian: true,
    },
    mcpServerName: "nz-address-mcp",
    mcpToolPrefix: "nz_address",
    mcpCountryLabel: "New Zealand",
    mcpSourceLabel: "LINZ",
    mcpExampleLat: -41.290659,
    mcpExampleLon: 174.78167,
    demo: {
      title: "NZ Address — Local-First, Edge & MCP | cosm.kiwi",
      heading: "@cosmkiwi/nz-address",
      tagline:
        "Zero-API-key New Zealand address infrastructure — 2.43M+ LINZ addresses packed into static binary files (~2.0 MB street index + <code>numbers.bin</code>) and open Zstd Parquet on Cloudflare R2.",
      placeholder: "Enter a New Zealand address...",
      defaultReverseLat: -41.290659,
      defaultReverseLon: 174.78167,
      presets: [
        { label: "Te Papa", lat: -41.290659, lon: 174.78167 },
        { label: "Parliament", lat: -41.2784, lon: 174.7767 },
        { label: "Sky Tower", lat: -36.8485, lon: 174.7633 },
        { label: "Sydney (0 R2 reads)", lat: -33.8688, lon: 151.2093 },
      ],
      mcpExactQuery: "55 Cable Street Wellington",
      mcpTypoQuery: "55 Cabl Street Wellington",
      mcpPrefixQuery: "55 Cable St",
      parquetSampleWhere: `territorial_authority = 'Wellington City'`,
      footerAttribution:
        "Code: MIT License · Address Data: LINZ Data Service (NZ Addresses, Layer 123113), CC BY 4.0 Crown Copyright.",
      tier1Mode: "local",
      tier1Subtitle:
        "<code>&lt;nz-address-search&gt;</code> lazy-loads the ~2.0 MB index once, searches locally in &lt;0.5 ms, and Range-fetches ~600 B on select.",
    },
  };

  const au: DatasetConfig = {
    country: "AU",
    basePath: auBasePath,
    r2Prefix: auR2Prefix,
    bundlePrefix: nzR2Prefix,
    parquetFile: "au-addresses.parquet",
    attributionFile: "GNAF_ATTRIBUTION.txt",
    allowedDataFiles: new Set([
      ...COMMON_BIN_FILES,
      "GNAF_ATTRIBUTION.txt",
      "au-addresses.parquet",
    ]),
    bbox: {
      latMin: -45.5,
      latMax: -7.5,
      lonMin: 95.5,
      lonMax: 168.5,
      wrapAntimeridian: false,
    },
    mcpServerName: "au-address-mcp",
    mcpToolPrefix: "au_address",
    mcpCountryLabel: "Australia",
    mcpSourceLabel: "G-NAF",
    mcpExampleLat: -33.859456,
    mcpExampleLon: 151.209123,
    demo: {
      title: "AU Address — Edge, MCP & Open G-NAF Parquet | cosm.kiwi",
      heading: "@cosmkiwi/au-address",
      tagline:
        "Zero-API-key Australian address infrastructure — 16.15M+ G-NAF principal addresses packed into static v4.0 binary files (~11.2 MB Edge index + <code>numbers.bin</code>) and open Zstd Parquet (with ABS Mesh Block 2026) on Cloudflare R2.",
      placeholder: "Enter an Australian address...",
      defaultReverseLat: -33.859456,
      defaultReverseLon: 151.209123,
      presets: [
        { label: "The Rocks, Sydney", lat: -33.859456, lon: 151.209123 },
        { label: "Parliament, Canberra", lat: -35.3082, lon: 149.1244 },
        { label: "Flinders St, Melbourne", lat: -37.8183, lon: 144.9671 },
        { label: "Auckland (0 R2 reads)", lat: -36.8485, lon: 174.7633 },
      ],
      mcpExactQuery: "100 George Street The Rocks",
      mcpTypoQuery: "100 Georg Street The Rocks",
      mcpPrefixQuery: "100 St Georges Tce Perth",
      parquetSampleWhere: `state = 'NSW' AND locality = 'SYDNEY'`,
      footerAttribution:
        "Code: MIT License · Incorporates or developed using G-NAF © Geoscape Australia licensed by the Commonwealth of Australia under the Open G-NAF EULA (CC BY 4.0 with mail-sending restriction).",
      tier1Mode: "local",
      tier1Subtitle:
        "<code>&lt;nz-address-search&gt;</code> lazy-loads the ~11.2 MB AU index on focus (~4.5 MB gzip), searches 16.15M addresses locally in &lt;0.5 ms, and Range-fetches ~350 B on select. <em>(For AU web forms, Tier 2 Edge Mode is recommended.)</em>",
    },
  };

  return { nz, au };
}

export function resolveDatasetForPath(
  pathname: string,
  env: Partial<Env>,
): { dataset: DatasetConfig; subPath: string; needsTrailingSlashRedirect: boolean } {
  const configs = buildDatasetConfigs(env);
  for (const dataset of [configs.au, configs.nz]) {
    if (dataset.basePath && pathname === dataset.basePath) {
      return { dataset, subPath: "/", needsTrailingSlashRedirect: true };
    }
    if (dataset.basePath && pathname.startsWith(`${dataset.basePath}/`)) {
      return {
        dataset,
        subPath: pathname.slice(dataset.basePath.length),
        needsTrailingSlashRedirect: false,
      };
    }
  }
  // Fallback for direct Worker / localhost dev invocations without basePath prefix
  return { dataset: configs.nz, subPath: pathname, needsTrailingSlashRedirect: false };
}
