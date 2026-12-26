# gettext MO

For the `.mo` and `.gmo` files with the translations of a program.

```diff
 msgid "Sites"
-msgstr "Sitios"
+msgstr "Sitios web"
```

## What it shows

- Every message as in a `.po` file, the same as `msgunfmt --no-wrap --force-po`: context, plurals and the header with the language and dates.
- Text in the encoding that the header says, such as ISO-8859-1.

## What it does not show

- Comments, the places in the code and messages without a translation. They are only in the `.po` file.
- The table that makes it faster to find a message. If only that changes, you see the checksum at the end.

If the `.po` file is in the repository too, its diff has more details. This one says if the `.mo` file matches it.

## How it was checked

Compared line by line with `msgunfmt` from GNU gettext 0.25, on the 1,440 different `.mo` files of the programs on one computer, such as git, glib, Python and Django: all 1,440 were equal. 20 of them have messages that change with the system.

To repeat it, see [verify](../../verify/README.md).
