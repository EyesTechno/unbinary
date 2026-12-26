// The part of node:crypto that the formats use. The one of browsers gives its answers later, and the formats need them
// at once. It is only to describe files and to open PDFs without a password: nothing secret goes through here.
import { Buffer } from "./buffer.js";

const primes = [];
for (let number = 2; primes.length < 80; number++) if (primes.every((prime) => number % prime !== 0)) primes.push(number);

// The first 64 bits after the point of the square or cube root of a number.
function rootBits(number, power) {
  const wanted = BigInt(number) << BigInt(64 * power);
  let [low, high] = [0n, 1n << 70n];
  while (low < high) {
    const middle = (low + high + 1n) >> 1n;
    if (middle ** BigInt(power) <= wanted) low = middle;
    else high = middle - 1n;
  }
  return low & 0xffff_ffff_ffff_ffffn;
}

const highHalf = (value) => Number(value >> 32n) | 0;
const lowHalf = (value) => Number(value & 0xffff_ffffn) | 0;

const CUBES = primes.map((prime) => rootBits(prime, 3));
const K_256 = Int32Array.from(CUBES, highHalf);
const SQUARES = primes.slice(0, 16).map((prime) => rootBits(prime, 2));

// Each one has the size of its blocks, how it starts and what it does with a block.
const HASHES = {
  sha256: { block: 64, size: 32, start: SQUARES.slice(0, 8).map(highHalf), mix: mix256 },
  sha384: { block: 128, size: 48, start: SQUARES.slice(8).flatMap((value) => [highHalf(value), lowHalf(value)]), mix: mix512 },
  sha512: { block: 128, size: 64, start: SQUARES.slice(0, 8).flatMap((value) => [highHalf(value), lowHalf(value)]), mix: mix512 },
  md5: { block: 64, size: 16, start: [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476], mix: mixMd5, isLittle: true },
};

export function createHash(name) {
  const { block, size, start, mix, isLittle = false } = HASHES[name];
  const state = Int32Array.from(start);
  const rest = new Uint8Array(block);
  let held = 0;
  let total = 0;

  const add = (bytes) => {
    let at = 0;
    total += bytes.length;
    if (held > 0) {
      at = Math.min(bytes.length, block - held);
      rest.set(bytes.subarray(0, at), held);
      held += at;
      if (held < block) return;
      mix(state, rest, 0);
      held = 0;
    }
    for (; at + block <= bytes.length; at += block) mix(state, bytes, at);
    rest.set(bytes.subarray(at));
    held = bytes.length - at;
  };

  const hash = {
    update(value) {
      add(typeof value === "string" ? Buffer.from(value) : value);
      return hash;
    },
    digest(encoding) {
      const bits = total * 8;
      const field = block / 8;
      const end = new Uint8Array(((held + field < block ? block : block * 2) - held));
      end[0] = 0x80;
      const view = new DataView(end.buffer);
      if (isLittle) {
        view.setUint32(end.length - 8, bits % 2 ** 32, true);
        view.setUint32(end.length - 4, Math.floor(bits / 2 ** 32), true);
      } else {
        view.setUint32(end.length - 4, bits % 2 ** 32);
        view.setUint32(end.length - 8, Math.floor(bits / 2 ** 32));
      }
      add(end);
      const result = new Buffer(state.length * 4);
      const output = new DataView(result.buffer);
      state.forEach((value, index) => output.setInt32(index * 4, value, isLittle));
      const digest = result.subarray(0, size);
      return encoding ? digest.toString(encoding) : digest;
    },
  };
  return hash;
}

const W = new Int32Array(64);

function mix256(state, bytes, from) {
  for (let i = 0, at = from; i < 16; i++, at += 4) W[i] = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3];
  for (let i = 16; i < 64; i++) {
    const x = W[i - 15];
    const y = W[i - 2];
    const one = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
    const two = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
    W[i] = (W[i - 16] + one + W[i - 7] + two) | 0;
  }
  let a = state[0], b = state[1], c = state[2], d = state[3], e = state[4], f = state[5], g = state[6], h = state[7];
  for (let i = 0; i < 64; i++) {
    const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const t1 = (h + s1 + ((e & f) ^ (~e & g)) + K_256[i] + W[i]) | 0;
    const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g;
    g = f;
    f = e;
    e = (d + t1) | 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) | 0;
  }
  state[0] += a;
  state[1] += b;
  state[2] += c;
  state[3] += d;
  state[4] += e;
  state[5] += f;
  state[6] += g;
  state[7] += h;
}

const MASK = 0xffff_ffff_ffff_ffffn;
const turn = (value, bits) => ((value >> bits) | (value << (64n - bits))) & MASK;

// Only for the key of some PDFs, so it does not need to be fast.
function mix512(state, bytes, from) {
  const view = new DataView(bytes.buffer, bytes.byteOffset + from, 128);
  const words = Array.from({ length: 16 }, (_, index) => view.getBigUint64(index * 8));
  for (let i = 16; i < 80; i++) {
    const [x, y] = [words[i - 15], words[i - 2]];
    words[i] = (words[i - 16] + (turn(x, 1n) ^ turn(x, 8n) ^ (x >> 7n)) + words[i - 7] + (turn(y, 19n) ^ turn(y, 61n) ^ (y >> 6n))) & MASK;
  }
  const start = Array.from({ length: 8 }, (_, index) => (BigInt(state[index * 2] >>> 0) << 32n) | BigInt(state[index * 2 + 1] >>> 0));
  let [a, b, c, d, e, f, g, h] = start;
  for (let i = 0; i < 80; i++) {
    const t1 = h + (turn(e, 14n) ^ turn(e, 18n) ^ turn(e, 41n)) + ((e & f) ^ (~e & MASK & g)) + CUBES[i] + words[i];
    const t2 = (turn(a, 28n) ^ turn(a, 34n) ^ turn(a, 39n)) + ((a & b) ^ (a & c) ^ (b & c));
    [h, g, f, e, d, c, b, a] = [g, f, e, (d + t1) & MASK, c, b, a, (t1 + t2) & MASK];
  }
  [a, b, c, d, e, f, g, h].forEach((value, index) => {
    const sum = (start[index] + value) & MASK;
    state[index * 2] = highHalf(sum);
    state[index * 2 + 1] = lowHalf(sum);
  });
}

const SINES = Int32Array.from({ length: 64 }, (_, index) => Math.floor(Math.abs(Math.sin(index + 1)) * 2 ** 32));
const TURNS = [[7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]];

function mixMd5(state, bytes, from) {
  let [a, b, c, d] = state;
  for (let i = 0; i < 64; i++) {
    const round = i >> 4;
    const [mixed, word] = [
      () => [(b & c) | (~b & d), i],
      () => [(d & b) | (~d & c), 5 * i + 1],
      () => [b ^ c ^ d, 3 * i + 5],
      () => [c ^ (b | ~d), 7 * i],
    ][round]();
    const at = from + (word & 15) * 4;
    const value = bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24);
    const sum = (a + mixed + SINES[i] + value) | 0;
    const bits = TURNS[round][i & 3];
    [a, d, c, b] = [d, c, b, (b + ((sum << bits) | (sum >>> (32 - bits)))) | 0];
  }
  state[0] += a;
  state[1] += b;
  state[2] += c;
  state[3] += d;
}

// AES, with the operations on bytes of its specification (FIPS 197).
const double = (byte) => ((byte << 1) ^ (byte & 128 ? 0x11b : 0)) & 255;
const BOX = new Uint8Array(256);
const BACK = new Uint8Array(256);
for (let p = 1, q = 1, isFirst = true; isFirst || p !== 1; isFirst = false) {
  p ^= double(p);
  q ^= q << 1;
  q ^= q << 2;
  q ^= q << 4;
  q &= 255;
  if (q & 128) q ^= 9;
  const mixed = q ^ (q << 1) ^ (q << 2) ^ (q << 3) ^ (q << 4);
  BOX[p] = (mixed ^ (mixed >> 8) ^ 0x63) & 255;
}
BOX[0] = 0x63;
BOX.forEach((value, index) => (BACK[value] = index));
const times = (byte, factor) => {
  let result = 0;
  for (let value = byte, left = factor; left > 0; value = double(value), left >>= 1) if (left & 1) result ^= value;
  return result;
};
const [BY_9, BY_11, BY_13, BY_14] = [9, 11, 13, 14].map((factor) => Uint8Array.from({ length: 256 }, (_, byte) => times(byte, factor)));

function expandKey(key) {
  const rounds = key.length / 4 + 6;
  const keys = new Uint8Array((rounds + 1) * 16);
  keys.set(key);
  for (let at = key.length, constant = 1; at < keys.length; at += 4) {
    let word = keys.slice(at - 4, at);
    if (at % key.length === 0) {
      word = Uint8Array.of(BOX[word[1]] ^ constant, BOX[word[2]], BOX[word[3]], BOX[word[0]]);
      constant = double(constant);
    } else if (key.length === 32 && at % 32 === 16) word = word.map((byte) => BOX[byte]);
    for (let index = 0; index < 4; index++) keys[at + index] = keys[at + index - key.length] ^ word[index];
  }
  return { keys, rounds };
}

function encryptBlock({ keys, rounds }, block) {
  const old = new Uint8Array(16);
  for (let index = 0; index < 16; index++) block[index] ^= keys[index];
  for (let round = 1; round <= rounds; round++) {
    old.set(block);
    for (let column = 0; column < 16; column += 4) {
      const [a, b, c, d] = [0, 5, 10, 15].map((step) => BOX[old[(column + step) & 15]]);
      const all = a ^ b ^ c ^ d;
      const isLast = round === rounds;
      block[column] = isLast ? a : a ^ all ^ double(a ^ b);
      block[column + 1] = isLast ? b : b ^ all ^ double(b ^ c);
      block[column + 2] = isLast ? c : c ^ all ^ double(c ^ d);
      block[column + 3] = isLast ? d : d ^ all ^ double(d ^ a);
    }
    for (let index = 0; index < 16; index++) block[index] ^= keys[round * 16 + index];
  }
}

function decryptBlock({ keys, rounds }, block, old) {
  for (let index = 0; index < 16; index++) block[index] ^= keys[rounds * 16 + index];
  for (let round = rounds - 1; round >= 0; round--) {
    for (let index = 0; index < 16; index++) old[(index + 4 * (index & 3)) & 15] = BACK[block[index]] ^ keys[round * 16 + ((index + 4 * (index & 3)) & 15)];
    if (round === 0) {
      block.set(old);
      return;
    }
    for (let column = 0; column < 16; column += 4) {
      const a = old[column], b = old[column + 1], c = old[column + 2], d = old[column + 3];
      block[column] = BY_14[a] ^ BY_11[b] ^ BY_13[c] ^ BY_9[d];
      block[column + 1] = BY_9[a] ^ BY_14[b] ^ BY_11[c] ^ BY_13[d];
      block[column + 2] = BY_13[a] ^ BY_9[b] ^ BY_14[c] ^ BY_11[d];
      block[column + 3] = BY_11[a] ^ BY_13[b] ^ BY_9[c] ^ BY_14[d];
    }
  }
}

// Only for whole blocks in one piece and without padding, which is how the formats use it.
function makeCipher(change) {
  return (name, key, vector) => {
    const expanded = expandKey(key);
    const cipher = {
      setAutoPadding: () => cipher,
      update(bytes) {
        const result = Buffer.from(bytes);
        const [before, block, old] = [Uint8Array.from(vector), new Uint8Array(16), new Uint8Array(16)];
        for (let at = 0; at < result.length; at += 16) change(expanded, result.subarray(at, at + 16), before, block, old);
        return result;
      },
      final: () => new Buffer(0),
    };
    return cipher;
  };
}

export const createCipheriv = makeCipher((keys, part, before) => {
  for (let index = 0; index < 16; index++) part[index] ^= before[index];
  encryptBlock(keys, part);
  before.set(part);
});

export const createDecipheriv = makeCipher((keys, part, before, block, old) => {
  block.set(part);
  decryptBlock(keys, block, old);
  for (let index = 0; index < 16; index++) {
    const byte = part[index];
    part[index] = block[index] ^ before[index];
    before[index] = byte;
  }
});
