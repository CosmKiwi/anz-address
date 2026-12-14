import type {
  AddressLeaf,
  CorridorResult,
  LeafMatchResult,
  ParsedAddressNumber,
  ParsedAddressQuery,
  ResolvedAddress,
} from "./types.js";

/**
 * Strips diacritics/macrons and lowercases for deterministic ASCII matching.
 */
export function foldText(str: string): string {
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export const STREET_TYPE_ABBREVIATIONS: Record<string, string> = {
  rd: "road",
  st: "street",
  ave: "avenue",
  av: "avenue",
  dr: "drive",
  pde: "parade",
  pl: "place",
  cres: "crescent",
  cr: "crescent",
  tce: "terrace",
  ter: "terrace",
  ln: "lane",
  ct: "court",
  cl: "close",
  gr: "grove",
  grv: "grove",
  sq: "square",
  hwy: "highway",
  sh: "state highway",
  blvd: "boulevard",
  esp: "esplanade",
  espl: "esplanade",
  hts: "heights",
  pkwy: "parkway",
  qy: "quay",
  vw: "view",
  vws: "views",
  wk: "walk",
  wy: "way",
  gdns: "gardens",
  pt: "point",
  mt: "mount",
};

/**
 * Dual Māori/English and historic NZ city/locality aliases (folded ASCII keys).
 */
export const NZ_LOCALITY_ALIASES: Array<[string, string]> = [
  ["te whanganui-a-tara", "wellington"],
  ["te whanganui a tara", "wellington"],
  ["poneke", "wellington"],
  ["tamaki makaurau", "auckland"],
  ["otautahi", "christchurch"],
  ["kirikiriroa", "hamilton"],
  ["otepoti", "dunedin"],
  ["wanganui", "whanganui"],
  ["pito-one", "petone"],
  ["ahuriri", "napier"],
  ["ngamotu", "new plymouth"],
  ["whakatu", "nelson"],
  ["waiharakeke", "blenheim"],
  ["waihopai", "invercargill"],
  ["rakiura", "stewart island"],
  ["taupo-nui-a-tia", "taupo"],
];

/**
 * Normalizes NZ highway shorthands (SH1 / State Highway 1), road name prefixes
 * (Mt -> Mount, Pt -> Point, Saint -> St), and dual Māori/English locality names.
 */
export function normalizeRoadQuery(input: string): string {
  let q = foldText(input.replace(/,/g, " ").replace(/\s+/g, " "));
  if (!q) return "";

  // Replace historic road/city spelling anywhere; replace other dual city names
  // only when they appear as a trailing locality token (so e.g. "Poneke Drive" still works).
  if (q.includes("wanganui")) {
    q = q.split("wanganui").join("whanganui");
  }
  for (const [alias, canonical] of NZ_LOCALITY_ALIASES) {
    if (alias === "wanganui") continue;
    const suffix = ` ${alias}`;
    if (q.endsWith(suffix)) {
      q = `${q.slice(0, -suffix.length)} ${canonical}`;
    } else if (q.includes(` ${alias} `)) {
      q = q.split(` ${alias} `).join(` ${canonical} `);
    }
  }

  // LINZ stores State Highways as road_name="<num>" + road_name_type="State Highway"
  // Normalize "sh1 ...", "sh 1 ...", "state highway 1 ..." -> "1 state highway ..."
  q = q.replace(
    /^(?:sh|state\s+highway)\s*(\d+[a-z]?)(?=$|\s)/,
    "$1 state highway",
  );

  // LINZ stores "Mount ..." (not "Mt ...") and "Point ..." (not "Pt ...")
  q = q.replace(/^mt\s+/, "mount ");
  q = q.replace(/^pt\s+/, "point ");

  // LINZ stores "St Johns" (not "Saint Johns")
  q = q.replace(/^saint\s+/, "st ");

  return q.replace(/\s+/g, " ").trim();
}

/**
 * Bounded Damerau-Levenshtein distance (supports insertions, deletions,
 * substitutions, and adjacent transpositions). Returns maxDist + 1 if exceeded.
 */
export function boundedEditDistance(
  a: string,
  b: string,
  maxDist: number,
): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  if (a === b) return 0;

  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0),
  );
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    let rowMin = maxDist + 1;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost,
      );
      if (
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }

  return dp[m][n];
}

/**
 * Validates that (lat, lon) are finite WGS84 coordinates.
 */
export function isValidWgs84(lat: unknown, lon: unknown): boolean {
  return (
    typeof lat === "number" &&
    typeof lon === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

/**
 * Coarse New Zealand bounding-box eligibility filter (including Chatham Islands across 180°).
 * Used to short-circuit obviously out-of-region coordinates before R2/Range reads.
 */
export function isWithinNzBbox(lat: number, lon: number): boolean {
  const wrappedLon = lon < 0 ? lon + 360 : lon;
  return lat >= -48.5 && lat <= -33.5 && wrappedLon >= 165.5 && wrappedLon <= 184.5;
}

/**
 * Great-circle Haversine distance in metres between two WGS84 coordinates.
 */
export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371000;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const a =
    sinLat * sinLat +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * sinLon * sinLon;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Parses a natural NZ address input (number-first, unit/number, or street-first).
 */
export function parseAddressQuery(input: string): ParsedAddressQuery {
  const raw = input;
  const trimmed = input.trim();
  if (!trimmed) {
    return { raw, numberPart: null, roadQuery: "" };
  }

  // Case 1: "Unit 2, 14B ..." or "Flat 1205 180 ..."
  const unitWordMatch = trimmed.match(
    /^(?:unit|flat|apt|apartment|suite)\s+(\d{1,5})[\s,/-]+(\d{1,5})([a-zA-Z])?(?:-\d{1,5})?(?:[\s,]+(.*))?$/i,
  );
  if (unitWordMatch) {
    const unit = Number.parseInt(unitWordMatch[1], 10);
    const num = Number.parseInt(unitWordMatch[2], 10);
    const suffix = unitWordMatch[3]?.toUpperCase();
    const roadQuery = (unitWordMatch[4] || "").trim();
    return {
      raw,
      numberPart: {
        raw: `${unit}/${num}${suffix || ""}`,
        unit,
        num,
        suffix,
      },
      roadQuery,
    };
  }

  // Case 2: "2/14B ...", "1205/180 ...", "14B ...", "14-16 ...", or "14"
  const leadingNumMatch = trimmed.match(
    /^(?:(\d{1,5})\s*\/\s*)?(\d{1,5})([a-zA-Z])?(?:-\d{1,5})?(?:$|[\s,]+(.*))$/,
  );
  if (leadingNumMatch) {
    const unit = leadingNumMatch[1]
      ? Number.parseInt(leadingNumMatch[1], 10)
      : undefined;
    const num = Number.parseInt(leadingNumMatch[2], 10);
    const suffix = leadingNumMatch[3]?.toUpperCase();
    const roadQuery = (leadingNumMatch[4] || "").trim();
    const rawNum = `${unit !== undefined ? `${unit}/` : ""}${num}${suffix || ""}`;
    return {
      raw,
      numberPart: { raw: rawNum, unit, num, suffix },
      roadQuery,
    };
  }

  // Case 3: Street-first query
  return {
    raw,
    numberPart: null,
    roadQuery: trimmed,
  };
}

/**
 * Matches a user's number input against a corridor's unpacked address leaves.
 */
export function matchLeaves(
  leaves: AddressLeaf[],
  numberQuery: string | ParsedAddressNumber,
  limit = 12,
): LeafMatchResult {
  if (leaves.length === 0) {
    return { exact: null, matches: [], isNearestFallback: false };
  }

  let parsed: ParsedAddressNumber | null = null;
  let normalizedRaw = "";

  if (typeof numberQuery === "string") {
    normalizedRaw = numberQuery.trim().toUpperCase();
    if (!normalizedRaw) {
      return {
        exact: null,
        matches: leaves.slice(0, limit),
        isNearestFallback: false,
      };
    }
    const q = parseAddressQuery(normalizedRaw);
    parsed = q.numberPart;
  } else {
    parsed = numberQuery;
    normalizedRaw = numberQuery.raw.trim().toUpperCase();
  }

  let exact: AddressLeaf | null = null;
  const exactNumMatches: AddressLeaf[] = [];
  const prefixMatches: AddressLeaf[] = [];

  for (const leaf of leaves) {
    const labelUpper = leaf.label.toUpperCase();
    if (labelUpper === normalizedRaw) {
      exact = leaf;
      continue;
    }

    if (parsed) {
      const sameNum = leaf.num === parsed.num;
      const unitMatches =
        parsed.unit === undefined || leaf.unit === parsed.unit;
      const suffixMatches =
        parsed.suffix === undefined || leaf.suffix === parsed.suffix;

      if (sameNum && unitMatches && suffixMatches) {
        exactNumMatches.push(leaf);
        continue;
      }

      if (
        parsed.unit === undefined &&
        parsed.suffix === undefined &&
        String(leaf.num).startsWith(String(parsed.num))
      ) {
        prefixMatches.push(leaf);
        continue;
      }
    } else if (labelUpper.startsWith(normalizedRaw)) {
      prefixMatches.push(leaf);
    }
  }

  const combined: AddressLeaf[] = [];
  const seenLabels = new Set<string>();
  const pushUnique = (leaf: AddressLeaf) => {
    const key = leaf.label.toUpperCase();
    if (!seenLabels.has(key)) {
      seenLabels.add(key);
      combined.push(leaf);
    }
  };

  if (exact) pushUnique(exact);
  for (const l of exactNumMatches) pushUnique(l);
  for (const l of prefixMatches) pushUnique(l);

  if (combined.length > 0) {
    return {
      exact,
      matches: combined.slice(0, limit),
      isNearestFallback: false,
    };
  }

  if (parsed) {
    const targetNum = parsed.num;
    const nearest = [...leaves]
      .sort(
        (a, b) =>
          Math.abs(a.num - targetNum) - Math.abs(b.num - targetNum) ||
          a.num - b.num,
      )
      .slice(0, Math.min(limit, 8));
    return {
      exact: null,
      matches: nearest,
      isNearestFallback: true,
    };
  }

  return {
    exact: null,
    matches: leaves.slice(0, limit),
    isNearestFallback: true,
  };
}

export function formatCorridorStreet(corridor: CorridorResult): string {
  if (corridor.roadType === "State Highway") {
    return `State Highway ${corridor.roadName}`;
  }
  return corridor.roadType
    ? `${corridor.roadName} ${corridor.roadType}`
    : corridor.roadName;
}

export function formatCorridorLocality(
  corridor: CorridorResult,
  postcodeOverride?: string,
): string {
  const postcode = postcodeOverride ?? corridor.primaryPostcode;
  let base = "";
  if (corridor.localityFormat === "suburb_state_postcode") {
    base = [corridor.suburb, corridor.cityOrTa].filter(Boolean).join(" ");
  } else if (corridor.suburb && corridor.cityOrTa) {
    if (corridor.suburb.toLowerCase() === corridor.cityOrTa.toLowerCase()) {
      base = corridor.suburb;
    } else {
      base = `${corridor.suburb}, ${corridor.cityOrTa}`;
    }
  } else {
    base = corridor.suburb || corridor.cityOrTa || "";
  }
  return postcode ? (base ? `${base} ${postcode}` : postcode) : base;
}

export function resolveAddress(
  corridor: CorridorResult,
  leaf: AddressLeaf,
): ResolvedAddress {
  const street = formatCorridorStreet(corridor);
  const streetAddress = `${leaf.label} ${street}`.trim();
  const postcode = leaf.postcode ?? corridor.primaryPostcode;
  const locality = formatCorridorLocality(corridor, postcode);
  const fullAddress = locality
    ? `${streetAddress}, ${locality}`
    : streetAddress;

  return {
    fullAddress,
    streetAddress,
    suburb: corridor.suburb,
    cityOrTa: corridor.cityOrTa,
    ...(postcode ? { postcode } : {}),
    ...(leaf.geocodeType ? { geocodeType: leaf.geocodeType } : {}),
    ...(leaf.geocodeReliability !== undefined
      ? { geocodeReliability: leaf.geocodeReliability }
      : {}),
    corridor,
    leaf,
    lon: leaf.lon,
    lat: leaf.lat,
  };
}
