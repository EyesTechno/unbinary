import { createCipheriv, createDecipheriv, createHash } from "node:crypto";
import { Unreadable } from "./limits.js";
import { Stream, Text } from "./pdf-objects.js";

// Many files have an empty password: anyone can open them, but they ask not to print or copy. Without the right one,
// nothing can be read.

const PADDING = Buffer.from("28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a", "hex");

const md5 = (...parts) => createHash("md5").update(Buffer.concat(parts)).digest();
const uint32 = (value) => {
  const bytes = Buffer.alloc(4);
  bytes.writeInt32LE(value | 0);
  return bytes;
};

// `find` follows the names inside a value.
export function openLock(values, id, find) {
  const [version, revision] = [values.get("V") ?? 0, values.get("R") ?? 0];
  if (values.get("Filter")?.name !== "Standard" || ![1, 2, 4, 5].includes(version)) throw encrypted();
  const bytesOf = (key) => (values.get(key) instanceof Text ? values.get(key).bytes : Buffer.alloc(0));
  const [owner, user, permissions] = [bytesOf("O"), bytesOf("U"), uint32(values.get("P") ?? 0)];
  const hidesDetails = values.get("EncryptMetadata") !== false;

  const methodOf = (key) => {
    if (version < 4) return "V2";
    const name = values.get(key)?.name ?? "Identity";
    if (name === "Identity") return "None";
    return find(values.get("CF"), name, "CFM")?.name ?? "None";
  };
  const methods = { text: methodOf("StrF"), stream: methodOf("StmF") };

  let key;
  if (version === 5) {
    key = newKey(revision, user, bytesOf("UE")) ?? newKey(revision, owner, bytesOf("OE"), user.subarray(0, 48));
    if (!key) throw encrypted();
  } else {
    const size = version === 1 ? 5 : Math.min(16, Math.max(5, (version === 4 ? 128 : (values.get("Length") ?? 40)) >> 3));
    key = md5(PADDING, owner.subarray(0, 32), permissions, id, revision >= 4 && !hidesDetails ? uint32(-1) : Buffer.alloc(0));
    if (revision >= 3) for (let count = 0; count < 50; count++) key = md5(key.subarray(0, size));
    key = key.subarray(0, size);
    if (!isRight(key, revision, user, id)) throw encrypted();
  }

  const decrypt = (data, method, number, generation) => {
    if (method === "None") return data;
    if (method === "AESV3") return aes(key, data);
    const place = Buffer.from([number & 255, (number >> 8) & 255, (number >> 16) & 255, generation & 255, (generation >> 8) & 255]);
    const own = md5(key, place, Buffer.from(method === "AESV2" ? "sAlT" : "")).subarray(0, Math.min(16, key.length + 5));
    return method === "AESV2" ? aes(own, data) : rc4(own, data);
  };

  const open = (value, number, generation) => {
    if (value instanceof Text) return new Text(decrypt(value.bytes, methods.text, number, generation));
    if (Array.isArray(value)) return value.map((item) => open(item, number, generation));
    if (value instanceof Map) return new Map([...value].map(([name, item]) => [name, open(item, number, generation)]));
    if (value instanceof Stream) {
      const type = value.dict.get("Type")?.name;
      if (type === "XRef") return value;
      const filter = value.dict.get("Filter");
      const isOwn = (Array.isArray(filter) ? filter[0] : filter)?.name === "Crypt" || (type === "Metadata" && !hidesDetails);
      return new Stream(open(value.dict, number, generation), isOwn ? value.data : decrypt(value.data, methods.stream, number, generation));
    }
    return value;
  };
  return { open, permissions: values.get("P") ?? -1 };
}

function isRight(key, revision, user, id) {
  if (revision < 3) return rc4(key, PADDING).equals(user.subarray(0, 32));
  let check = rc4(key, md5(PADDING, id));
  for (let count = 1; count <= 19; count++) check = rc4(key.map((byte) => byte ^ count), check);
  return check.equals(user.subarray(0, 16));
}

// There is a password to read and another one to change the file, and any of the two can be empty.
function newKey(revision, check, locked, user = Buffer.alloc(0)) {
  const hash = (salt) => (revision >= 6 ? longHash(salt, user) : createHash("sha256").update(salt).update(user).digest());
  if (check.length < 48 || locked.length < 32 || !hash(check.subarray(32, 40)).equals(check.subarray(0, 32))) return undefined;
  const decipher = createDecipheriv("aes-256-cbc", hash(check.subarray(40, 48)), Buffer.alloc(16)).setAutoPadding(false);
  return Buffer.concat([decipher.update(locked.subarray(0, 32)), decipher.final()]);
}

// The one of ISO 32000-2, for an empty password.
function longHash(salt, user) {
  let key = createHash("sha256").update(salt).update(user).digest();
  for (let round = 0, last = 0; round < 64 || last > round - 32; round++) {
    const input = Buffer.concat(Array(64).fill([key, user]).flat());
    const cipher = createCipheriv("aes-128-cbc", key.subarray(0, 16), key.subarray(16, 32)).setAutoPadding(false);
    const output = cipher.update(input);
    const kind = output.subarray(0, 16).reduce((sum, byte) => sum + byte, 0) % 3;
    key = createHash(["sha256", "sha384", "sha512"][kind]).update(output).digest();
    last = output.at(-1);
  }
  return key.subarray(0, 32);
}

function aes(key, data) {
  const size = data.length - (data.length % 16);
  if (size < 32) return Buffer.alloc(0);
  const decipher = createDecipheriv(`aes-${key.length * 8}-cbc`, key, data.subarray(0, 16)).setAutoPadding(false);
  const text = decipher.update(data.subarray(16, size));
  const padding = text.at(-1);
  return padding >= 1 && padding <= 16 ? text.subarray(0, -padding) : text;
}

function rc4(key, data) {
  const state = Uint8Array.from({ length: 256 }, (_, index) => index);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + state[i] + key[i % key.length]) & 255;
    [state[i], state[j]] = [state[j], state[i]];
  }
  const result = Buffer.alloc(data.length);
  for (let at = 0, i = 0, j = 0; at < data.length; at++) {
    i = (i + 1) & 255;
    j = (j + state[i]) & 255;
    [state[i], state[j]] = [state[j], state[i]];
    result[at] = data[at] ^ state[(state[i] + state[j]) & 255];
  }
  return result;
}

const encrypted = () => new Unreadable("it is encrypted");
