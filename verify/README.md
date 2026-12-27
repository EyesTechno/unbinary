# Compare with other readers

Each script reads files with unbinary and with another program, and compares every line. They need Python and these packages:

```bash
pip install python-docx openpyxl python-pptx odfpy cryptography fonttools brotli pillow exifread pypng xlrd olefile pikepdf
```

Some use other programs: `mo.py` needs `msgunfmt` from gettext, `wasm.py` needs `wasm-objdump` from [wabt](https://github.com/WebAssembly/wabt), `pdf.py` needs `pdftotext` from [Poppler](https://poppler.freedesktop.org), and `plist.py` and `rtf.py` only work on macOS. `excel-old.py`, `powerpoint-old.py` and `word-old.py` need Java 21 and the `.jar` files of [Apache POI](https://poi.apache.org), in a folder whose path is in the variable `POI`.

To compare all the files of a type:

```bash
find ~/documents -name '*.docx' | python verify/word.py
```

It lists the files that are not equal and ends with a total. The results for each format are in [docs/formats](../docs/formats).

The scripts open the files with those programs, so use them only with files you trust.
