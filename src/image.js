import { checksum } from "./checksum.js";

// What several formats of images can have inside: EXIF, XMP and color profiles.

const LONG = 64;
const SIZES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];

const TAGS = {
  0x0b: "ProcessingSoftware",
  0x100: "ImageWidth",
  0x101: "ImageLength",
  0x102: "BitsPerSample",
  0x103: "Compression",
  0x106: "PhotometricInterpretation",
  0x10e: "ImageDescription",
  0x10f: "Make",
  0x110: "Model",
  0x112: "Orientation",
  0x115: "SamplesPerPixel",
  0x11a: "XResolution",
  0x11b: "YResolution",
  0x11c: "PlanarConfiguration",
  0x128: "ResolutionUnit",
  0x12d: "TransferFunction",
  0x131: "Software",
  0x132: "DateTime",
  0x13b: "Artist",
  0x13c: "HostComputer",
  0x13e: "WhitePoint",
  0x13f: "PrimaryChromaticities",
  0x211: "YCbCrCoefficients",
  0x213: "YCbCrPositioning",
  0x214: "ReferenceBlackWhite",
  0x4746: "Rating",
  0x4749: "RatingPercent",
  0x8298: "Copyright",
  0x829a: "ExposureTime",
  0x829d: "FNumber",
  0x8822: "ExposureProgram",
  0x8824: "SpectralSensitivity",
  0x8827: "PhotographicSensitivity",
  0x8830: "SensitivityType",
  0x8831: "StandardOutputSensitivity",
  0x8832: "RecommendedExposureIndex",
  0x9000: "ExifVersion",
  0x9003: "DateTimeOriginal",
  0x9004: "DateTimeDigitized",
  0x9010: "OffsetTime",
  0x9011: "OffsetTimeOriginal",
  0x9012: "OffsetTimeDigitized",
  0x9101: "ComponentsConfiguration",
  0x9102: "CompressedBitsPerPixel",
  0x9201: "ShutterSpeedValue",
  0x9202: "ApertureValue",
  0x9203: "BrightnessValue",
  0x9204: "ExposureBiasValue",
  0x9205: "MaxApertureValue",
  0x9206: "SubjectDistance",
  0x9207: "MeteringMode",
  0x9208: "LightSource",
  0x9209: "Flash",
  0x920a: "FocalLength",
  0x9214: "SubjectArea",
  0x927c: "MakerNote",
  0x9286: "UserComment",
  0x9290: "SubSecTime",
  0x9291: "SubSecTimeOriginal",
  0x9292: "SubSecTimeDigitized",
  0x9c9b: "XPTitle",
  0x9c9c: "XPComment",
  0x9c9d: "XPAuthor",
  0x9c9e: "XPKeywords",
  0x9c9f: "XPSubject",
  0xa000: "FlashpixVersion",
  0xa001: "ColorSpace",
  0xa002: "PixelXDimension",
  0xa003: "PixelYDimension",
  0xa004: "RelatedSoundFile",
  0xa20e: "FocalPlaneXResolution",
  0xa20f: "FocalPlaneYResolution",
  0xa210: "FocalPlaneResolutionUnit",
  0xa214: "SubjectLocation",
  0xa217: "SensingMethod",
  0xa300: "FileSource",
  0xa301: "SceneType",
  0xa302: "CFAPattern",
  0xa401: "CustomRendered",
  0xa402: "ExposureMode",
  0xa403: "WhiteBalance",
  0xa404: "DigitalZoomRatio",
  0xa405: "FocalLengthIn35mmFilm",
  0xa406: "SceneCaptureType",
  0xa407: "GainControl",
  0xa408: "Contrast",
  0xa409: "Saturation",
  0xa40a: "Sharpness",
  0xa40c: "SubjectDistanceRange",
  0xa420: "ImageUniqueID",
  0xa430: "CameraOwnerName",
  0xa431: "BodySerialNumber",
  0xa432: "LensSpecification",
  0xa433: "LensMake",
  0xa434: "LensModel",
  0xa435: "LensSerialNumber",
  0xa460: "CompositeImage",
  0xa500: "Gamma",
  0x111: "StripOffsets",
  0x116: "RowsPerStrip",
  0x117: "StripByteCounts",
  0x8828: "OECF",
  0x8833: "ISOSpeed",
  0x8834: "ISOSpeedLatitudeyyy",
  0x8835: "ISOSpeedLatitudezzz",
  0xa20b: "FlashEnergy",
  0xa20c: "SpatialFrequencyResponse",
  0xa215: "ExposureIndex",
  0xa40b: "DeviceSettingDescription",
  0xc4a5: "PrintImageMatching",
};

const GPS_TAGS = [
  "GPSVersionID",
  "GPSLatitudeRef",
  "GPSLatitude",
  "GPSLongitudeRef",
  "GPSLongitude",
  "GPSAltitudeRef",
  "GPSAltitude",
  "GPSTimeStamp",
  "GPSSatellites",
  "GPSStatus",
  "GPSMeasureMode",
  "GPSDOP",
  "GPSSpeedRef",
  "GPSSpeed",
  "GPSTrackRef",
  "GPSTrack",
  "GPSImgDirectionRef",
  "GPSImgDirection",
  "GPSMapDatum",
  "GPSDestLatitudeRef",
  "GPSDestLatitude",
  "GPSDestLongitudeRef",
  "GPSDestLongitude",
  "GPSDestBearingRef",
  "GPSDestBearing",
  "GPSDestDistanceRef",
  "GPSDestDistance",
  "GPSProcessingMethod",
  "GPSAreaInformation",
  "GPSDateStamp",
  "GPSDifferential",
  "GPSHPositioningError",
];

const COMPATIBILITY_TAGS = {
  1: "InteroperabilityIndex",
  2: "InteroperabilityVersion",
  0x1000: "RelatedImageFileFormat",
  0x1001: "RelatedImageWidth",
  0x1002: "RelatedImageLength",
};

// Entries that say where another list starts.
const LISTS = { 0x8769: TAGS, 0x8825: GPS_TAGS, 0xa005: COMPATIBILITY_TAGS };

// `bytes` start with "II" or "MM". Damaged parts get one line, because the image can still be fine.
export function* exifLines(bytes) {
  yield "";
  yield "== EXIF";
  const order = bytes.toString("latin1", 0, 2);
  if (bytes.length < 8 || (order !== "II" && order !== "MM")) {
    yield `Damaged: ${checksum(bytes)}`;
    return;
  }
  const exif = new Exif(bytes, order === "II");
  const next = yield* exif.list(exif.uint32(4), TAGS);
  if (next !== 0) yield* exif.list(next, TAGS, "Thumbnail ");
}

const ENTRY_BYTES = 12;
// Where the small copy of the image is, and its size.
const THUMBNAIL_START = 0x201;
const THUMBNAIL_SIZE = 0x202;

class Exif {
  #bytes;
  #isLittle;
  #seen = new Set();

  constructor(bytes, isLittle) {
    this.#bytes = bytes;
    this.#isLittle = isLittle;
  }

  #uint16(at) {
    return this.#isLittle ? this.#bytes.readUInt16LE(at) : this.#bytes.readUInt16BE(at);
  }

  uint32(at) {
    return this.#isLittle ? this.#bytes.readUInt32LE(at) : this.#bytes.readUInt32BE(at);
  }

  // Yields a line for each entry, and returns where the next list starts, or 0.
  *list(start, names, prefix = "") {
    const bytes = this.#bytes;
    if (this.#seen.has(start) || start + 2 > bytes.length) {
      yield `${prefix}Damaged list`;
      return 0;
    }
    this.#seen.add(start);
    const end = start + 2 + this.#uint16(start) * ENTRY_BYTES;
    const thumbnail = {};
    for (let at = start + 2; at < end; at += ENTRY_BYTES) {
      if (at + ENTRY_BYTES > bytes.length) {
        yield `${prefix}Damaged list`;
        return 0;
      }
      const { tag, type, size, from } = this.#entry(at);
      const isPlace = type === 4 || type === 13;
      if (Object.hasOwn(LISTS, tag) && isPlace) yield* this.list(this.uint32(at + 8), LISTS[tag], prefix);
      else if (prefix && (tag === THUMBNAIL_START || tag === THUMBNAIL_SIZE) && size === 4) {
        thumbnail[tag] = this.uint32(from);
      } else yield this.#showEntry(`${prefix}${names[tag] ?? unknownTag(tag)}`, type, from, size);
    }
    const { [THUMBNAIL_START]: from, [THUMBNAIL_SIZE]: size } = thumbnail;
    if (from !== undefined && size !== undefined) yield `Thumbnail: ${checksum(bytes.subarray(from, from + size))}`;
    return end + 4 <= bytes.length ? this.uint32(end) : 0;
  }

  // A value of up to 4 bytes is in the entry itself, and the others are in the place that it says.
  #entry(at) {
    const type = this.#uint16(at + 2);
    const size = (SIZES[type] ?? 0) * this.uint32(at + 4);
    return { tag: this.#uint16(at), type, size, from: size > 4 ? this.uint32(at + 8) : at + 8 };
  }

  #showEntry(name, type, from, size) {
    if (!SIZES[type] || from + size > this.#bytes.length) return `${name}: damaged`;
    return `${name}: ${showValue(this.#bytes.subarray(from, from + size), type, this.#isLittle, name)}`;
  }
}

const unknownTag = (tag) => `Tag 0x${tag.toString(16).padStart(4, "0")}`;

function showValue(bytes, type, little, name) {
  // Windows writes these as bytes, always in this encoding.
  if (type === 1 && /^XP[A-Z]/.test(name)) return quote(bytes.toString("utf16le").replace(/\0+$/, ""));
  if (type === 2) return quote(bytes.toString().replace(/\0+$/, ""));
  if (type === 7) {
    const text = bytes
      .toString("latin1")
      .replace(/^ASCII\0\0\0/, "")
      .replace(/\0+$/, "");
    if (/^[\x20-\x7e]+$/.test(text)) return quote(text);
  }
  if (bytes.length > LONG) return checksum(bytes);
  if (type === 7 || (type === 1 && bytes.length > 4)) return bytes.toString("hex") || "empty";

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const read = {
    1: (at) => view.getUint8(at),
    3: (at) => view.getUint16(at, little),
    4: (at) => view.getUint32(at, little),
    5: (at) => fraction(view.getUint32(at, little), view.getUint32(at + 4, little)),
    6: (at) => view.getInt8(at),
    8: (at) => view.getInt16(at, little),
    9: (at) => view.getInt32(at, little),
    10: (at) => fraction(view.getInt32(at, little), view.getInt32(at + 4, little)),
    11: (at) => view.getFloat32(at, little),
    12: (at) => view.getFloat64(at, little),
  }[type];
  const values = [];
  for (let at = 0; at < bytes.length; at += SIZES[type]) values.push(read(at));
  return values.join(", ") || "empty";
}

const fraction = (top, bottom) => (bottom === 1 ? `${top}` : `${top}/${bottom}`);
const quote = (text) => `'${text}'`;

// XMP is XML, so it is shown as it is, without the empty space that programs leave at the end to edit it.
export function* xmpLines(bytes) {
  yield "";
  yield "== XMP";
  for (const line of bytes.toString().split(/\r\n?|\n/)) {
    if (line.trim()) yield line.trimEnd();
  }
}

// The name of a color profile, such as "sRGB IEC61966-2.1", and its checksum.
export function describeProfile(bytes) {
  const name = profileName(bytes);
  return `${name === undefined ? "" : `${quote(name)}, `}${checksum(bytes)}`;
}

function profileName(bytes) {
  if (bytes.length < 132) return undefined;
  const count = Math.min(bytes.readUInt32BE(128), 200);
  for (let at = 132; at + 12 <= bytes.length && at < 132 + count * 12; at += 12) {
    if (bytes.toString("latin1", at, at + 4) !== "desc") continue;
    const from = bytes.readUInt32BE(at + 4);
    const value = bytes.subarray(from, from + bytes.readUInt32BE(at + 8));
    const type = value.toString("latin1", 0, 4);
    if (type === "desc" && value.length > 12) {
      return value.toString("latin1", 12, 12 + value.readUInt32BE(8)).replace(/\0.*/s, "");
    }
    if (type !== "mluc" || value.length < 28) return undefined;
    // The first language.
    const start = value.readUInt32BE(24);
    const text = Buffer.from(value.subarray(start, start + value.readUInt32BE(20)));
    return text.length % 2 === 0 ? text.swap16().toString("utf16le").replace(/\0.*/s, "") : undefined;
  }
  return undefined;
}
