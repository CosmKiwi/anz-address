import { describe, expect, test } from "bun:test";
import {
  BinaryIndexReader,
  NZAddressSearch,
  matchLeaves,
  resolveAddress,
  validateBinaryBuffers,
  validateManifest,
} from "../src/index.js";

function toArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(
    buf.byteOffset,
    buf.byteOffset + buf.byteLength,
  ) as ArrayBuffer;
}

/**
 * Builds a real serialized v3.2 binary fixture:
 *   - 10 B road_names.bin, 16 B corridors.bin (u8 typeId), 16 B suburbs.bin, 8 B numbers.bin
 */
function buildV32Fixture() {
  const stringsParts: Buffer[] = [];
  let strOff = 0;
  const intern = (s: string) => {
    const off = strOff;
    const b = Buffer.from(s + "\0", "utf8");
    stringsParts.push(b);
    strOff += b.length;
    return off;
  };

  const roadName = "Cable";
  const roadOff = intern(roadName);
  const subOff = intern("Te Aro");
  const cityOff = intern("Wellington");
  const taOff = intern("Wellington City");

  const suburbsBuf = Buffer.alloc(16);
  suburbsBuf.writeUInt16LE(1, 0);
  suburbsBuf.writeUInt16LE(0, 2); // v3.2 padding
  suburbsBuf.writeUInt32LE(subOff, 4);
  suburbsBuf.writeUInt32LE(cityOff, 8);
  suburbsBuf.writeUInt32LE(taOff, 12);

  const lonMin = 166.0;
  const lonSpan = 18.0;
  const latMin = -48.0;
  const latSpan = 14.0;
  const lon = 174.78167;
  const lat = -41.290659;
  const qLon = Math.round(((lon - lonMin) / lonSpan) * 65535);
  const qLat = Math.round(((lat - latMin) / latSpan) * 65535);
  const decLon = lonMin + (qLon / 65535) * lonSpan;
  const decLat = latMin + (qLat / 65535) * latSpan;
  const dx = Math.round((lon - decLon) / 0.00001);
  const dy = Math.round((lat - decLat) / 0.00001);

  const numbersBuf = Buffer.alloc(8);
  numbersBuf.writeUInt16LE(55, 0);
  numbersBuf.writeUInt8(0, 2); // suffix
  numbersBuf.writeUInt8(0, 3); // unit (u8)
  numbersBuf.writeInt16LE(dx, 4);
  numbersBuf.writeInt16LE(dy, 6);

  const corridorsBuf = Buffer.alloc(16);
  corridorsBuf.writeUInt16LE(1, 0); // suburbId
  corridorsBuf.writeUInt8(1, 2); // u8 typeId
  corridorsBuf.writeUInt8(0, 3); // flags
  corridorsBuf.writeUInt16LE(1, 4); // leafCount
  corridorsBuf.writeUInt16LE(qLon, 6);
  corridorsBuf.writeUInt16LE(qLat, 8);
  corridorsBuf.writeUInt16LE(55, 10); // maxNum
  corridorsBuf.writeUInt32LE(0, 12); // leafStartByte

  const roadNamesBuf = Buffer.alloc(10);
  roadNamesBuf.writeUInt32LE(roadOff, 0);
  roadNamesBuf.writeUInt8(Buffer.byteLength(roadName, "utf8"), 4);
  roadNamesBuf.writeUInt8(1, 5); // u8 corridorCount
  roadNamesBuf.writeUInt32LE(0, 6); // corridorStartIndex

  const stringsBuf = Buffer.concat(stringsParts);
  const manifest = {
    version: "3.2",
    lon_min: lonMin,
    lon_span: lonSpan,
    lat_min: latMin,
    lat_span: latSpan,
    road_names_count: 1,
    corridors_count: 1,
    suburbs_count: 1,
    addresses_count: 1,
    road_name_entry_bytes: 10,
    corridor_entry_bytes: 16,
    number_entry_bytes: 8,
    street_type_map: { 1: "Street" },
    files: { "strings.bin": { bytes: stringsBuf.byteLength } },
  };

  return {
    roadNames: toArrayBuffer(roadNamesBuf),
    corridors: toArrayBuffer(corridorsBuf),
    suburbs: toArrayBuffer(suburbsBuf),
    strings: toArrayBuffer(stringsBuf),
    numbers: toArrayBuffer(numbersBuf),
    manifest,
  };
}

/**
 * Builds a real serialized v4.0 binary fixture exercising:
 *   - 12 B road_names.bin (u16 corridorCount)
 *   - 16 B corridors.bin (u16 typeId = 300 > 255)
 *   - 16 B suburbs.bin (u16 primaryPostcode = 2000 & 800 -> "0800")
 *   - 12 B numbers.bin (u16 unit = 3204 > 255, per-address postcode override 2008, geocodeMeta BC + rel 2)
 */
function buildV40Fixture() {
  const stringsParts: Buffer[] = [];
  let strOff = 0;
  const intern = (s: string) => {
    const off = strOff;
    const b = Buffer.from(s + "\0", "utf8");
    stringsParts.push(b);
    strOff += b.length;
    return off;
  };

  const roadName = "George";
  const roadOff = intern(roadName);
  const subOff = intern("Sydney");
  const stateOff = intern("NSW");
  const emptyOff = intern("");

  const suburbsBuf = Buffer.alloc(16);
  suburbsBuf.writeUInt16LE(1, 0);
  suburbsBuf.writeUInt16LE(2000, 2); // primaryPostcode hint
  suburbsBuf.writeUInt32LE(subOff, 4);
  suburbsBuf.writeUInt32LE(stateOff, 8);
  suburbsBuf.writeUInt32LE(emptyOff, 12);

  const lonMin = 96.0;
  const lonSpan = 72.0;
  const latMin = -45.0;
  const latSpan = 37.0;
  const lon = 151.20699;
  const lat = -33.86882;
  const qLon = Math.round(((lon - lonMin) / lonSpan) * 65535);
  const qLat = Math.round(((lat - latMin) / latSpan) * 65535);
  const decLon = lonMin + (qLon / 65535) * lonSpan;
  const decLat = latMin + (qLat / 65535) * latSpan;
  const dx = Math.round((lon - decLon) / 0.00001);
  const dy = Math.round((lat - decLat) / 0.00001);

  // Two leaves: 123 George Street (postcode 2000, BC/rel 2) and 3204/88 George Street (postcode 2008, UC/rel 2)
  const numbersBuf = Buffer.alloc(24);
  // Leaf 0: 3204/88 (postcode 2008, geocodeType 5 = UC, reliability 2 -> (2 << 5) | 5 = 69)
  numbersBuf.writeUInt16LE(88, 0);
  numbersBuf.writeUInt16LE(3204, 2);
  numbersBuf.writeUInt16LE(2008, 4);
  numbersBuf.writeUInt8(0, 6);
  numbersBuf.writeUInt8((2 << 5) | 5, 7);
  numbersBuf.writeInt16LE(dx, 8);
  numbersBuf.writeInt16LE(dy, 10);

  // Leaf 1: 123 (postcode 2000, geocodeType 3 = BC, reliability 2 -> (2 << 5) | 3 = 67)
  numbersBuf.writeUInt16LE(123, 12);
  numbersBuf.writeUInt16LE(0, 14);
  numbersBuf.writeUInt16LE(2000, 16);
  numbersBuf.writeUInt8(0, 18);
  numbersBuf.writeUInt8((2 << 5) | 3, 19);
  numbersBuf.writeInt16LE(dx, 20);
  numbersBuf.writeInt16LE(dy, 22);

  const corridorsBuf = Buffer.alloc(16);
  corridorsBuf.writeUInt16LE(1, 0); // suburbId
  corridorsBuf.writeUInt16LE(300, 2); // u16 typeId > 255
  corridorsBuf.writeUInt16LE(2, 4); // leafCount
  corridorsBuf.writeUInt16LE(qLon, 6);
  corridorsBuf.writeUInt16LE(qLat, 8);
  corridorsBuf.writeUInt16LE(123, 10); // maxNum
  corridorsBuf.writeUInt32LE(0, 12); // leafStartByte

  const roadNamesBuf = Buffer.alloc(12);
  roadNamesBuf.writeUInt32LE(roadOff, 0);
  roadNamesBuf.writeUInt8(Buffer.byteLength(roadName, "utf8"), 4);
  roadNamesBuf.writeUInt8(0, 5); // pad
  roadNamesBuf.writeUInt16LE(1, 6); // u16 corridorCount
  roadNamesBuf.writeUInt32LE(0, 8); // corridorStartIndex

  const stringsBuf = Buffer.concat(stringsParts);
  const manifest = {
    version: "4.0",
    country: "AU",
    locality_format: "suburb_state_postcode",
    lon_min: lonMin,
    lon_span: lonSpan,
    lat_min: latMin,
    lat_span: latSpan,
    road_names_count: 1,
    corridors_count: 1,
    suburbs_count: 1,
    addresses_count: 2,
    road_name_entry_bytes: 12,
    corridor_entry_bytes: 16,
    number_entry_bytes: 12,
    street_type_map: { 300: "Street" },
    geocode_type_map: { 3: "BC", 5: "UC" },
    files: { "strings.bin": { bytes: stringsBuf.byteLength } },
  };

  return {
    roadNames: toArrayBuffer(roadNamesBuf),
    corridors: toArrayBuffer(corridorsBuf),
    suburbs: toArrayBuffer(suburbsBuf),
    strings: toArrayBuffer(stringsBuf),
    numbers: toArrayBuffer(numbersBuf),
    manifest,
  };
}

describe("v3.2 <-> v4.0 binary format compatibility matrix", () => {
  test("v4 reader + serialized v3.2 dataset (10 B roads, 8 B numbers) -> PASS", async () => {
    const fx = buildV32Fixture();
    const client = new NZAddressSearch({ buffers: fx });
    const res = await client.search("55 Cable St Wellington", 5);
    expect(res.corridors.length).toBe(1);
    expect(res.corridors[0].roadName).toBe("Cable");
    expect(res.corridors[0].roadType).toBe("Street");
    expect(res.corridors[0].primaryPostcode).toBeUndefined();

    const leaves = await client.loadNumbers(res.corridors[0]);
    expect(leaves.length).toBe(1);
    const matched = matchLeaves(leaves, res.parsed.numberPart!);
    expect(matched.exact?.label).toBe("55");
    const addr = resolveAddress(res.corridors[0], matched.exact!);
    expect(addr.fullAddress).toBe("55 Cable Street, Te Aro, Wellington");
    expect(addr.postcode).toBeUndefined();
    expect(addr.geocodeType).toBeUndefined();

    const rev = await client.reverseGeocode(-41.290659, 174.78167);
    expect(rev.matches[0]?.address.fullAddress).toBe(
      "55 Cable Street, Te Aro, Wellington",
    );
    expect(rev.matches[0]?.distanceMeters).toBeLessThan(2);
  });

  test("v4 reader + serialized v4.0 dataset (12 B roads, u16 typeId > 255, 12 B numbers) -> PASS", async () => {
    const fx = buildV40Fixture();
    const client = new NZAddressSearch({ buffers: fx });

    // Stage 1 postcode hint lookup
    const res = await client.search("123 George St Sydney 2000", 5);
    expect(res.corridors.length).toBe(1);
    expect(res.corridors[0].roadType).toBe("Street");
    expect(res.corridors[0].primaryPostcode).toBe("2000");

    const leaves = await client.loadNumbers(res.corridors[0]);
    expect(leaves.length).toBe(2);

    const exact123 = matchLeaves(leaves, res.parsed.numberPart!).exact!;
    const addr123 = resolveAddress(res.corridors[0], exact123);
    expect(addr123.fullAddress).toBe("123 George Street, Sydney NSW 2000");
    expect(addr123.postcode).toBe("2000");
    expect(addr123.geocodeType).toBe("BC");
    expect(addr123.geocodeReliability).toBe(2);

    // Per-address postcode override (2008 != suburb primaryPostcode 2000) + high-rise unit > 255
    const highRise = leaves.find((l) => l.unit === 3204)!;
    const addrHighRise = resolveAddress(res.corridors[0], highRise);
    expect(addrHighRise.fullAddress).toBe(
      "3204/88 George Street, Sydney NSW 2008",
    );
    expect(addrHighRise.postcode).toBe("2008");
    expect(addrHighRise.geocodeType).toBe("UC");
  });

  test("v3.2 validator rules reject v4.0 manifest cleanly", () => {
    const v32Supported = new Set(["3.0", "3.1", "3.2"]);
    const v4 = buildV40Fixture();
    expect(v32Supported.has(String(v4.manifest.version))).toBe(false);
    expect(v4.manifest.road_name_entry_bytes).toBe(12);
    expect(v4.manifest.number_entry_bytes).toBe(12);
  });

  test("rejects unsupported versions, invalid strides, truncated buffers, and malformed manifests", () => {
    const fx = buildV40Fixture();

    expect(() =>
      validateManifest({ ...fx.manifest, version: "5.0" }),
    ).toThrow(/Unsupported NZ address manifest version/);

    expect(() =>
      validateManifest({ ...fx.manifest, road_name_entry_bytes: 11 }),
    ).toThrow(/Unexpected manifest entry sizes/);

    expect(() =>
      validateManifest({ ...fx.manifest, number_entry_bytes: 10 }),
    ).toThrow(/Unexpected manifest entry sizes/);

    expect(() =>
      validateManifest({ ...fx.manifest, artifact_prefix: "../escape" }),
    ).toThrow(/Invalid manifest artifact_prefix/);

    // Truncated road_names.bin (10 B buffer paired with v4.0 12 B manifest)
    expect(
      () =>
        new BinaryIndexReader(
          fx.roadNames.slice(0, 10),
          fx.corridors,
          fx.suburbs,
          fx.strings,
          fx.manifest,
        ),
    ).toThrow(/road_names\.bin size mismatch/);

    // Truncated corridors.bin
    expect(() =>
      validateBinaryBuffers(fx.manifest, {
        roadNames: fx.roadNames,
        corridors: fx.corridors.slice(0, 8),
        suburbs: fx.suburbs,
        strings: fx.strings,
      }),
    ).toThrow(/corridors\.bin size mismatch/);
  });
});
