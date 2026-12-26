# Property list

For the `.plist` and `.webloc` files of macOS and iOS.

```diff
 	<key>CFBundleShortVersionString</key>
-	<string>1.4</string>
+	<string>1.5</string>
```

## What it shows

- Binary files as XML, the same as `plutil -convert xml1`, with the keys in order. It works on every system.
- Files that are already XML as they are.

## What it does not show

- Fractions of a second in dates, because the XML has no place for them.
- What is inside `<data>`, even if it is another property list.
- The objects of `NSKeyedArchiver` in a readable way: you see its tables and references.

## How it was checked

Compared line by line with `plutil`, and by value with `plistlib` from Python 3.13, on 2,000 binary files chosen at random from the 9,851 in macOS 27.2 and the applications of one computer: all 2,000 were equal.

To repeat it, see [verify](../../verify/README.md).
