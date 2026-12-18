/**
 * Pure-TypeScript GeoJSON Polygon / MultiPolygon -> ISO WKB (2D, little-endian) encoder
 * plus packed-binary buffer builder for `@cosmkiwi/bun-polars` `DataFrame.fromColumns()`.
 *
 * Zero external GIS dependencies (no GDAL / Python / Shapely required).
 */

export type GeoJsonPosition = readonly number[];
export type GeoJsonLinearRing = readonly GeoJsonPosition[];
export type GeoJsonPolygonCoords = readonly GeoJsonLinearRing[];
export type GeoJsonMultiPolygonCoords = readonly GeoJsonPolygonCoords[];

export interface GeoJsonPolygon {
  type: "Polygon";
  coordinates: GeoJsonPolygonCoords;
}

export interface GeoJsonMultiPolygon {
  type: "MultiPolygon";
  coordinates: GeoJsonMultiPolygonCoords;
}

export type GeoJsonPolygonal = GeoJsonPolygon | GeoJsonMultiPolygon;

const WKB_LITTLE_ENDIAN = 1;
const WKB_POLYGON = 3;
const WKB_MULTIPOLYGON = 6;

function polygonByteLength(rings: GeoJsonPolygonCoords): number {
  let bytes = 1 + 4 + 4; // byteOrder + type + numRings
  for (let r = 0; r < rings.length; r++) {
    bytes += 4 + rings[r].length * 16; // numPoints + (x, y) float64 pairs
  }
  return bytes;
}

function writePolygon(
  view: DataView,
  offset: number,
  rings: GeoJsonPolygonCoords,
): number {
  view.setUint8(offset, WKB_LITTLE_ENDIAN);
  offset += 1;
  view.setUint32(offset, WKB_POLYGON, true);
  offset += 4;
  view.setUint32(offset, rings.length, true);
  offset += 4;

  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    view.setUint32(offset, ring.length, true);
    offset += 4;
    for (let p = 0; p < ring.length; p++) {
      const pt = ring[p];
      view.setFloat64(offset, pt[0], true);
      view.setFloat64(offset + 8, pt[1], true);
      offset += 16;
    }
  }
  return offset;
}

/**
 * Encodes a GeoJSON `Polygon` or `MultiPolygon` into 2D little-endian ISO WKB bytes.
 * Returns `null` if the geometry is null/empty or unsupported.
 */
export function geoJsonToWkb(geom: GeoJsonPolygonal | null | undefined): Uint8Array | null {
  if (!geom || !Array.isArray(geom.coordinates) || geom.coordinates.length === 0) {
    return null;
  }

  if (geom.type === "Polygon") {
    const totalBytes = polygonByteLength(geom.coordinates);
    const out = new Uint8Array(totalBytes);
    const view = new DataView(out.buffer);
    writePolygon(view, 0, geom.coordinates);
    return out;
  }

  if (geom.type === "MultiPolygon") {
    let totalBytes = 1 + 4 + 4; // byteOrder + type + numPolygons
    for (let i = 0; i < geom.coordinates.length; i++) {
      totalBytes += polygonByteLength(geom.coordinates[i]);
    }
    const out = new Uint8Array(totalBytes);
    const view = new DataView(out.buffer);
    let offset = 0;
    view.setUint8(offset, WKB_LITTLE_ENDIAN);
    offset += 1;
    view.setUint32(offset, WKB_MULTIPOLYGON, true);
    offset += 4;
    view.setUint32(offset, geom.coordinates.length, true);
    offset += 4;

    for (let i = 0; i < geom.coordinates.length; i++) {
      offset = writePolygon(view, offset, geom.coordinates[i]);
    }
    return out;
  }

  return null;
}

/**
 * Packs an array of WKB `Uint8Array` buffers into a `PackedBinaryColumnInput`
 * (`{ offsets, data, isUtf8: false }`) for zero-overhead ingestion into `@cosmkiwi/bun-polars`.
 */
export function packWkbColumn(wkbs: readonly Uint8Array[]): {
  offsets: Uint32Array;
  data: Uint8Array;
  isUtf8: false;
} {
  const offsets = new Uint32Array(wkbs.length + 1);
  let total = 0;
  for (let i = 0; i < wkbs.length; i++) {
    total += wkbs[i].byteLength;
    offsets[i + 1] = total;
  }
  const data = new Uint8Array(total);
  for (let i = 0; i < wkbs.length; i++) {
    const w = wkbs[i];
    if (w.byteLength > 0) data.set(w, offsets[i]);
  }
  return { offsets, data, isUtf8: false };
}
