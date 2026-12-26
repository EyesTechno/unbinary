import assert from "node:assert/strict";
import { test } from "node:test";
import { contentOf, convertBytes } from "../helpers.js";

// Made with wat2wasm, for these tests.
const MODULE = `AGFzbQEAAAABFARgAn9+AGACf38Bf2AAAn9/YAAAAjgFA2VudgNsb2cAAANlbnYDbWVtAgMBAgNlbnYDdGFiAXAAAwNlbnYEYmFzZQN/AANlbnYBZwN8
AQMFBAECAwMGBgF/AEEFCwcfBQNydW4AAwVhZ2FpbgADA2FkZAABA21lbQIAAXgDAggBBAobBAcAIAAgAWoLBgBBAUECCwMAAQsGABACGhoLCwgBAEEA
CwJoaQAxBG5hbWUBFwQAA2xvZwEDYWRkAgN0d28EBXN0YXJ0AgsFAAABAAIAAwAEAAcEAQIBeA==`;
// With structures and lists as types. Made with wasm-as.
const NEWER = `AGFzbQEAAAABKwNOAlAAXwN/AHgBYwEAXncBUAEAXwR/AHgBYwEAfABgBGQAYwFuZG4BYwIDAgEDBwUBAWYAAAoGAQQA0HEL`;

test("shows what a module needs, gives and has inside", async (t) => {
  assert.deepEqual(await contentOf(t, Buffer.from(MODULE, "base64")), [
    "== Module",
    "Memory: 1 to 2 pages, shared",
    "Globals: 1",
    "Data blocks: 1",
    "Runs at the start: start",
    "",
    "== Imports",
    "env.log: function (i32, i64) -> ()",
    "env.mem: memory 1 to 2 pages, shared",
    "env.tab: table of funcref, 3 or more",
    "env.base: global i32",
    "env.g: global f64, can change",
    "",
    "== Exports",
    "run: function () -> ()",
    "again: function () -> ()",
    "add: function (i32, i32) -> i32",
    "mem: memory 1 to 2 pages, shared",
    "x: global",
    "",
    "== Functions",
    "add (i32, i32) -> i32: 7 bytes",
    "two () -> (i32, i32): 6 bytes",
    "again () -> (): 3 bytes",
    "start () -> (): 6 bytes",
    "",
    "== Sections",
    "types 20 bytes df74094ef13cf74f",
    "imports 56 bytes 2d11a80805543f52",
    "functions 5 bytes 9639e9a183236c16",
    "globals 6 bytes e1cda35aa38e0548",
    "exports 31 bytes 65952449c50aa1bc",
    "start 1 bytes e52d9c508c502347",
    "code 27 bytes 2b3c0aac31ecec05",
    "data 8 bytes 51cc311f53668456",
    "custom name 44 bytes 224bd101f665eb26",
  ]);
});

test("reads newer types", async (t) => {
  const type = "((ref type 0), (ref null type 1), anyref, (ref any)) -> (ref null type 2)";
  const lines = await contentOf(t, Buffer.from(NEWER, "base64"));
  assert.deepEqual(lines.slice(0, 6), ["== Module", "", "== Exports", `f: function ${type}`, "", "== Functions"]);
  assert.equal(lines[6], `f ${type}: 4 bytes`);
});

const START = Buffer.from("0061736d01000000", "hex");
const text = (value) => [value.length, ...Buffer.from(value)];

test("shows the programs that made it, and functions without a name", async (t) => {
  const producers = [
    ...text("producers"),
    1,
    ...text("language"),
    2,
    ...text("Rust"),
    ...text("1.80"),
    ...text("C"),
    0,
  ];
  const sections = [
    [0, producers.length, ...producers],
    [1, 4, 1, 0x60, 0, 0],
    [3, 2, 1, 0],
    [10, 4, 1, 2, 0, 0x0b],
    [20, 1, 5],
  ];
  const lines = await contentOf(t, Buffer.concat([START, Buffer.from(sections.flat())]));
  assert.deepEqual(lines.slice(0, 5), [
    "== Module",
    "Made with, language: Rust 1.80, C",
    "",
    "== Functions",
    "(no name) () -> (): 2 bytes",
  ]);
  assert.match(lines.at(-1), /^type 20 1 bytes /);
});

test("says when one is damaged or a component", async (t) => {
  const file = Buffer.from(MODULE, "base64");
  const damaged = [
    [2, 200],
    [3, 5, 0xff, 0xff, 0xff, 0xff, 0x0f],
    [2, 1, 9],
    [1, 12, ...Array(12).fill(0xff)],
  ];
  for (const bytes of [
    file.subarray(0, -9),
    ...damaged.map((section) => Buffer.concat([START, Buffer.from(section)])),
  ]) {
    assert.equal((await convertBytes(t, bytes)).problem, "the WebAssembly module is damaged");
  }
  assert.match((await convertBytes(t, Buffer.from("0061736d0d000100", "hex"))).problem, /can be a component/);
});
