import assert from "node:assert/strict";
import { test } from "node:test";
import { contentOf, convertBytes } from "../helpers.js";

// Made with plistlib from Python.
const SAMPLE = `YnBsaXN0MDDYAQIDBAUGBwgJChMUFRYXGFRuYW1lUWJTYTEwUmE5VWVtcHR5VGRhdGFTdWlkVG5vbmVbQW5uICYgPEJvYj6oCwwNDg8QERIQARP/
/////////xQAAAAAAAAAAIAAAAAAAAAAIz+5mZmZmZmaI0AIAAAAAAAAI3/wAAAAAAAACQgzQcWh2lKAAABqAGwA7QBuAGUAYQAKADIAINg13U/QTxA8YWJjYWJjYWJj
YWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJjgAOgCBkeICQnLTI2O0dQUltsdX6HiImSp6jn6QAAAAAAAAEBAAAAAAAAABkA
AAAAAAAAAAAAAAAAAADq`;

const ARCHIVE = `YnBsaXN0MDDUAQIDBAUGUlVZJGFyY2hpdmVyWCRvYmplY3RzVCR0b3BYJHZlcnNpb25fEA9OU0tleWVkQXJjaGl2ZXKvEBAHCCEnKC8yNjk6RUhJSktP
VSRudWxs2wkKCwwNDg8QERITFBUWFxgZGhscHR5WJGNsYXNzU2FnZVRib3JuVGJvc3NXZnJpZW5kc1JpZFRpbmZvVG5hbWVUbm9uZVVwaG90b1RzaXpl
gAIQKYAGgAGABIAOgAmAA4AATxAoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAKIfICM/+AAAAAAAAAnSIiMkJVgkY2xhc3Nl
c1okY2xhc3NuYW1loiUmVlBlcnNvblhOU09iamVjdFNBbm7SCSkqK1pOUy5vYmplY3RzgAWjLC0ugAOABoAB0iIjMDGiMSZXTlNBcnJhedIJMzQ1V05T
LnRpbWWAByM/0AAAAAAAANIiIzc4ojgmVk5TRGF0ZVZ1bnVzZWTTCTspPD1BV05TLmtleXOACqM+P0CAC4AMgAajQkNEgAOADYAD0iIjRkeiRyZcTlNE
aWN0aW9uYXJ5UWJRYRAH0glMTU5cTlMudXVpZGJ5dGVzgA9PEBAAAQIDBAUGBwgJCgsMDQ4P0iIjUFGiUSZWTlNVVUlE0VNUVHJvb3SAARIAAYagAAgA
EQAbACQAKQAyAEQAVwBdAHQAewB/AIQAiQCRAJQAmQCeAKMAqQCuALAAsgC0ALYAuAC6ALwAvgDAAOsA7gD3APgA/QEGAREBFAEbASQBKAEtATgBOgE+
AUABQgFEAUkBTAFUAVkBYQFjAWwBcQF0AXsBggGJAZEBkwGXAZkBmwGdAaEBowGlAacBrAGvAbwBvgHAAcIBxwHUAdYB6QHuAfEB+AH7AgACAgAAAAAA
AAIBAAAAAAAAAFYAAAAAAAAAAAAAAAAAAAIH`;

// A property list from its objects, where the last one is on top. Every reference has one byte.
function makePlist(objects) {
  const parts = [Buffer.from("bplist00")];
  const offsets = [];
  let at = 8;
  for (const object of objects) {
    offsets.push(at);
    parts.push(Buffer.from(object));
    at += object.length;
  }
  const trailer = Buffer.alloc(32);
  trailer[6] = 2;
  trailer[7] = 1;
  trailer.writeUInt32BE(objects.length, 12);
  trailer.writeUInt32BE(objects.length - 1, 20);
  trailer.writeUInt32BE(at, 28);
  const table = Buffer.concat(offsets.map((offset) => Buffer.from([offset >> 8, offset & 0xff])));
  return Buffer.concat([...parts, table, trailer]);
}

test("shows the same XML as plutil, with the keys in order", async (t) => {
  const lines = await contentOf(t, Buffer.from(SAMPLE, "base64"));
  assert.deepEqual(lines.join("\n").replaceAll("\t", "  ").split("\n"), [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>a10</key>",
    "  <date>2024-01-02T03:04:05Z</date>",
    "  <key>a9</key>",
    "  <string>línea",
    "2 𝕏</string>",
    "  <key>b</key>",
    "  <array>",
    "    <integer>1</integer>",
    "    <integer>-1</integer>",
    "    <integer>9223372036854775808</integer>",
    "    <real>0.10000000000000001</real>",
    "    <real>3</real>",
    "    <real>+infinity</real>",
    "    <true/>",
    "    <false/>",
    "  </array>",
    "  <key>data</key>",
    "  <data>",
    "  YWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJjYWJj",
    "  YWJjYWJjYWJj",
    "  </data>",
    "  <key>empty</key>",
    "  <dict/>",
    "  <key>name</key>",
    "  <string>Ann &amp; &lt;Bob&gt;</string>",
    "  <key>none</key>",
    "  <array/>",
    "  <key>uid</key>",
    "  <dict>",
    "    <key>CF$UID</key>",
    "    <integer>3</integer>",
    "  </dict>",
    "</dict>",
    "</plist>",
  ]);
});

test("writes real numbers like C", async (t) => {
  const real = (value) => {
    const bytes = Buffer.alloc(9, 0x23);
    bytes.writeDoubleBE(value, 1);
    return bytes;
  };
  const cases = {
    "-0.5": -0.5,
    100: 100,
    "1e+17": 1e17,
    64010633007109840: 64010633007109840,
    0.0001: 0.0001,
    "9.9999999999999995e-08": 1e-7,
    // Halfway between two numbers of 17 digits.
    0.61664199829101562: 0.616641998291015625,
    nan: Number.NaN,
  };
  const items = Object.values(cases).map(real);
  const lines = await contentOf(t, makePlist([...items, [0xa0 + items.length, ...items.keys()]]));
  assert.deepEqual(
    lines
      .slice(4, -2)
      .map((line) => line.trim().replace(/<\/?real>/g, ""))
      .sort(),
    [
      "-0.5",
      "100",
      "1e+17",
      "64010633007109840",
      "0.0001",
      "9.9999999999999995e-08",
      "0.61664199829101562",
      "nan",
    ].sort(),
  );
});

test("shows the objects of an archive one inside another", async (t) => {
  assert.deepEqual(await contentOf(t, Buffer.from(ARCHIVE, "base64")), [
    "== Archive of NSKeyedArchiver",
    "root: Person",
    "  age: 41",
    "  born: NSDate 2001-01-01T00:00:00.250Z",
    "  boss: Person, the same as root",
    "  friends: NSArray",
    "    - 'Ann'",
    "    - NSDate, the same as root/born",
    "    - Person, the same as root",
    "  id: NSUUID 00010203-0405-0607-0809-0A0B0C0D0E0F",
    "  info: NSDictionary",
    "    a: 7",
    "    b: 'Ann'",
    "    Key: NSDate, the same as root/born",
    "    Value: 'Ann'",
    "  name: 'Ann'",
    "  none: null",
    "  photo: data of 40 bytes 2c34ce1df23b838c",
    "  size: list",
    "    - 1.5",
    "    - true",
    "Objects that nothing uses: 1",
  ]);
});

test("says when an archive has numbers of objects that are not there", async (t) => {
  const text = (value) => [0x50 + value.length, ...Buffer.from(value)];
  const make = (object) =>
    makePlist([
      text("$archiver"),
      text("$objects"),
      text("$top"),
      text("x"),
      text("$class"),
      [0xa2, 3, 6],
      object,
      [0x80, 1],
      [0xd1, 3, 7],
      [0x80, 9],
      [0xd3, 0, 1, 2, 3, 5, 8],
    ]);
  assert.deepEqual((await contentOf(t, make([0xd1, 3, 7]))).slice(1), [
    "x: dictionary",
    "  x: dictionary, the same as x",
  ]);
  // An object that is not in the list, a class that is not one, and a number that leads to another.
  for (const object of [
    [0xd1, 3, 9],
    [0xd1, 4, 7],
    [0x80, 1],
  ]) {
    assert.equal((await convertBytes(t, make(object))).problem, "the archive in the property list is damaged");
  }
});

test("leaves the ones that are already text as they are", async (t) => {
  const xml = '<?xml version="1.0"?>\r\n<plist><!-- comment --><true/></plist>';
  const { text, problem } = await convertBytes(t, xml);
  assert.equal(problem, undefined);
  assert.equal(text, xml);
});

test("stops at lists that contain themselves or grow without end", async (t) => {
  assert.match((await convertBytes(t, makePlist([[0xa1, 0]]))).problem, /nested too deeply/);
  // Each list has the previous one 15 times.
  const bomb = [[0x51, 0x61]];
  for (let index = 0; index < 20; index++) bomb.push([0xae, ...Array(14).fill(index)]);
  assert.match((await convertBytes(t, makePlist(bomb), { outputLength: 1e6 })).problem, /too much text/);
});

test("says when one is damaged", async (t) => {
  for (const objects of [
    [[0x5f, 0x13, 255, 255, 255, 255, 255, 255, 255, 255]],
    [[0xa1, 9]],
    [[0xd1, 0, 0]],
    [[0xff]],
  ]) {
    assert.equal((await convertBytes(t, makePlist(objects))).problem, "the property list is damaged");
  }
});
