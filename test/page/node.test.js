import assert from "node:assert/strict";
import { Buffer as Real, isUtf8 as realIsUtf8 } from "node:buffer";
import * as realCrypto from "node:crypto";
import { posix as realPosix } from "node:path";
import { test } from "node:test";
import * as realZlib from "node:zlib";
import { Buffer, isUtf8 } from "../../page/node/buffer.js";
import * as crypto from "../../page/node/crypto.js";
import { posix } from "../../page/node/path.js";
import * as zlib from "../../page/node/zlib.js";
import { makeRandom } from "../helpers.js";

// The page has its own copy of what the formats use from Node.js. Each one gets the same input as the real one here,
// also wrong input, and has to give the same.

const random = makeRandom(7);
const randomBytes = (size, kinds = 256) => Real.from(Array.from({ length: size }, () => random(kinds)));

function outcome(run) {
  try {
    const value = run();
    return value instanceof Uint8Array ? Real.from(value).toString("hex") : value;
  } catch (error) {
    if (error.code === "ERR_BUFFER_TOO_LARGE") return "too large";
    return error instanceof RangeError ? "out of range" : "damaged";
  }
}
const same = (mine, real, about) => assert.deepEqual(outcome(mine), outcome(real), about);

test("Buffer changes between text and bytes in the same way", () => {
  for (let round = 0; round < 3000; round++) {
    const bytes = randomBytes(random(40));
    const [from, to] = [random(45), random(45)];
    for (const encoding of ["utf8", "latin1", "utf16le", "hex", "base64"]) {
      same(
        () => Buffer.from(bytes).toString(encoding),
        () => bytes.toString(encoding),
        encoding,
      );
      same(
        () => Buffer.from(bytes).toString(encoding, from, to),
        () => bytes.toString(encoding, from, to),
        `${encoding} ${from} ${to}`,
      );
    }
    const text = bytes.toString(["utf8", "latin1", "hex", "base64", "utf16le"][random(5)]);
    for (const encoding of ["utf8", "latin1"])
      same(
        () => Buffer.from(text, encoding),
        () => Real.from(text, encoding),
        encoding,
      );
    // With letters over U+00FF, Node.js only looks at half of each one here.
    const narrow = bytes.toString(["latin1", "base64", "hex"][random(3)]);
    for (const encoding of ["hex", "base64"])
      same(
        () => Buffer.from(narrow, encoding),
        () => Real.from(narrow, encoding),
        encoding,
      );
    assert.equal(Buffer.byteLength(text), Real.byteLength(text));
    assert.equal(isUtf8(Buffer.from(text)), true);
    assert.equal(isUtf8(bytes), realIsUtf8(bytes));
  }
  const long = randomBytes(50_000);
  for (const encoding of ["utf8", "latin1", "utf16le"])
    assert.equal(Buffer.from(long).toString(encoding), long.toString(encoding));
});

test("Buffer reads the same numbers, and fails outside of the data", () => {
  const readers = [
    "readUInt8",
    "readUInt16LE",
    "readUInt16BE",
    "readUInt32LE",
    "readUInt32BE",
    "readInt16LE",
    "readInt16BE",
    "readInt32LE",
    "readInt32BE",
    "readBigUInt64LE",
    "readBigUInt64BE",
    "readBigInt64BE",
    "readFloatBE",
    "readDoubleBE",
    "readDoubleLE",
  ];
  for (let round = 0; round < 500; round++) {
    const bytes = randomBytes(random(20));
    const mine = Buffer.from(bytes);
    for (const reader of readers) {
      same(
        () => mine[reader](),
        () => bytes[reader](),
      );
      for (const at of [-1, 0.5, Number.NaN, random(20)])
        same(
          () => mine[reader](at),
          () => bytes[reader](at),
          `${reader} ${at}`,
        );
    }
    for (let size = 0; size <= 7; size++)
      same(
        () => mine.readUIntBE(2, size),
        () => bytes.readUIntBE(2, size),
        size,
      );
    same(
      () => (Buffer.from(bytes).writeInt32LE(-round, 3), 0),
      () => (Real.from(bytes).writeInt32LE(-round, 3), 0),
    );
  }
  const [mine, real] = [Buffer.alloc(8), Real.alloc(8)];
  for (const bytes of [mine, real]) {
    bytes.writeInt32LE(-123456, 1);
    bytes.writeUInt16BE(0xfffe, 6);
  }
  same(
    () => mine,
    () => real,
  );
  same(
    () => Buffer.alloc(3, 9),
    () => Real.alloc(3, 9),
  );
});

test("Buffer finds, cuts and joins the same", () => {
  for (let round = 0; round < 3000; round++) {
    const bytes = randomBytes(random(12), 3);
    const wanted = randomBytes(random(4), 3);
    const mine = Buffer.from(bytes);
    const from = random(16) - 3;
    for (const method of ["indexOf", "includes"]) {
      for (const value of [wanted, wanted.toString("latin1"), random(3)]) {
        same(
          () => mine[method](value),
          () => bytes[method](value),
          method,
        );
        same(
          () => mine[method](value, from),
          () => bytes[method](value, from),
          `${method} ${bytes.toString("hex")} ${from}`,
        );
      }
    }
    if (wanted.length > 0)
      same(
        () => mine.lastIndexOf(wanted),
        () => bytes.lastIndexOf(wanted),
      );
    same(
      () => mine.slice(1, from),
      () => bytes.subarray(1, from),
    );
    same(
      () => Buffer.concat([mine, wanted, mine]),
      () => Real.concat([bytes, wanted, bytes]),
    );
    assert.equal(mine.equals(wanted), bytes.equals(wanted));
    const targets = [Buffer.alloc(6), Real.alloc(6)];
    const start = Math.min(1, bytes.length);
    assert.equal(mine.copy(targets[0], 2, start, 7), bytes.copy(targets[1], 2, start, 7));
    same(
      () => targets[0],
      () => targets[1],
    );
    same(
      () => Buffer.from(bytes).swap16(),
      () => Real.from(bytes).swap16(),
    );
  }
  const bytes = Buffer.from("abcd");
  bytes.slice(1, 2)[0] = 0x58;
  assert.equal(bytes.toString(), "aXcd");
});

test("zlib unpacks the same, also what is cut or damaged", () => {
  const { constants } = realZlib;
  const kinds = [
    ["inflateRawSync", (data, options) => realZlib.deflateRawSync(data, options)],
    ["inflateSync", (data, options) => realZlib.deflateSync(data, options)],
    ["gunzipSync", (data, options) => realZlib.gzipSync(data, options)],
  ];
  const counts = { whole: 0, damaged: 0, "too large": 0 };
  for (let round = 0; round < 6000; round++) {
    const size = random(round % 50 === 0 ? 70_000 : 400);
    const data = randomBytes(size, [2, 20, 256][random(3)]);
    const options = {
      level: random(10),
      strategy: [constants.Z_DEFAULT_STRATEGY, constants.Z_FIXED, constants.Z_HUFFMAN_ONLY, constants.Z_RLE][random(4)],
    };
    const [name, pack] = kinds[random(3)];
    let packed = pack(data, options);
    const change = random(5);
    if (change === 1) packed = packed.subarray(0, random(packed.length + 1));
    else if (change === 2) for (let count = random(3); count >= 0; count--) packed[random(packed.length)] = random(256);
    else if (change === 3) packed = Real.concat([packed, randomBytes(random(5), 3)]);
    else if (change === 4 && name === "gunzipSync") packed = Real.concat([packed, pack(data, options)]);
    // What is both too large and damaged can say any of the two.
    const limits = { maxOutputLength: change === 0 && random(3) > 0 ? Math.max(1, size - 1 + random(3)) : 1e6 };
    const settings = [limits];
    if (name === "inflateSync") settings.push({ ...limits, finishFlush: constants.Z_SYNC_FLUSH });
    for (const setting of settings) {
      const real = outcome(() => realZlib[name](packed, setting));
      counts[real in counts ? real : "whole"]++;
      assert.equal(
        outcome(() => zlib[name](packed, setting)),
        real,
        `${name} ${round}`,
      );
    }
  }
  for (const count of Object.values(counts)) assert.ok(count > 200, JSON.stringify(counts));
  assert.equal(zlib.constants.Z_SYNC_FLUSH, constants.Z_SYNC_FLUSH);
});

test("zlib reads the headers of gzip, with names and comments", () => {
  const packed = realZlib.gzipSync("hello");
  const header = Real.from([0x1f, 0x8b, 8, 31, 0, 0, 0, 0, 0, 3, 2, 0, 7, 7, ...Real.from("name\0about\0")]);
  const sum = realZlib.crc32(header) & 0xffff;
  const whole = Real.concat([header, Real.from([sum & 255, sum >> 8]), packed.subarray(10)]);
  assert.equal(zlib.gunzipSync(whole).toString(), "hello");
  for (let end = 0; end < whole.length; end++)
    same(
      () => zlib.gunzipSync(whole.subarray(0, end)),
      () => realZlib.gunzipSync(whole.subarray(0, end)),
    );
  for (let at = 0; at < whole.length; at++) {
    const wrong = Real.from(whole);
    wrong[at] ^= 1 << random(8);
    same(
      () => zlib.gunzipSync(wrong),
      () => realZlib.gunzipSync(wrong),
      `byte ${at}`,
    );
  }
});

test("checksums are the same, in one piece or several", () => {
  for (let size = 0; size < 300; size++) {
    const bytes = randomBytes(size);
    assert.equal(zlib.crc32(bytes), realZlib.crc32(bytes));
    for (const name of ["sha256", "sha384", "sha512", "md5"]) {
      const at = random(size + 1);
      const mine = crypto.createHash(name).update(bytes.subarray(0, at)).update(bytes.subarray(at)).digest("hex");
      assert.equal(mine, realCrypto.createHash(name).update(bytes).digest("hex"), `${name} ${size}`);
    }
  }
  assert.equal(
    crypto.createHash("sha256").update("añ").digest("hex"),
    realCrypto.createHash("sha256").update("añ").digest("hex"),
  );
});

test("AES is the same", () => {
  for (let round = 0; round < 200; round++) {
    const [key, vector, data] = [randomBytes(round % 2 ? 16 : 32), randomBytes(16), randomBytes(16 * random(6))];
    for (const method of ["createCipheriv", "createDecipheriv"]) {
      const run = (library) => {
        const cipher = library[method](`aes-${key.length * 8}-cbc`, key, vector).setAutoPadding(false);
        return Real.concat([cipher.update(data), cipher.final()]);
      };
      assert.deepEqual(run(crypto), run(realCrypto));
    }
  }
});

test("paths are the same", () => {
  const names = ["", "/", ".", "..", "a", "b/", "/c", "../d", "e//f", "a/../..", "./g"];
  for (const first of names) {
    for (const method of ["dirname", "basename"])
      assert.equal(posix[method](first), realPosix[method](first), `${method} ${first}`);
    for (const second of names)
      for (const third of names)
        assert.equal(
          posix.join(first, second, third),
          realPosix.join(first, second, third),
          `${first} ${second} ${third}`,
        );
  }
});
