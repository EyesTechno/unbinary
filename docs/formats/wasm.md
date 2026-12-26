# WebAssembly

For `.wasm` files.

```diff
 == Exports
 memory: memory 17 or more pages
-hasher_new: function () -> i32
+hasher_new: function (i32) -> i32
+hasher_reset: function (i32) -> ()

 == Functions
 hasher_update (i32, i32, i32) -> (): 1572 bytes
-hasher_new () -> i32: 259 bytes
+hasher_new (i32) -> i32: 271 bytes
```

## What it shows

- What the module imports and exports, with the types of functions, memories, tables and globals.
- One line for each function, with its name, type and size. The name comes from the module if it has names for debugging, or from the exports.
- The size of the memory, how many tables, globals and blocks of data there are, and the programs that made it.
- Each section with its size and checksum. If a function changes but not its size, `code` is what you see.

Functions do not have their number, because a new one would change the numbers of all the ones after it.

## What it does not show

- The instructions. For that there is `wasm2wat`, from [wabt](https://github.com/WebAssembly/wabt).
- The types of the globals and tables that the module exports or only uses itself.
- Components, which have another format around the modules.

## How it was checked

Compared line by line with `wasm-objdump` from wabt, on 101 different modules: 16 from the programs of one computer and 85 from 29 packages of npm, such as sql.js, esbuild, Pyodide and DuckDB.

| Result | Files |
| --- | --- |
| Equal | 98 |
| Only unbinary could read it | 2 |
| Neither could | 1 |

- The 2 have imports of a type, tags, that the script does not compare.
- The last one is `vsda_bg.wasm` from Visual Studio Code, which is not a normal module.
- `wasm-objdump` does not show the programs that made a module. Those come from the script.

To repeat it, see [verify](../../verify/README.md).
