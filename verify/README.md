# Compare with other readers

Each script reads files with unbinary and with another program, and compares every line. They need Python, and the ones for Office need a package: `pip install python-docx openpyxl python-pptx odfpy`.

```bash
find ~/documents -name '*.docx' | python verify/word.py
```

It lists the files that are not equal and ends with a total. The results for each format are in [docs/formats](../docs/formats).

The scripts open the files with those programs, so use them only with files you trust.
