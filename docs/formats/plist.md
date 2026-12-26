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
- Binary files of `NSKeyedArchiver` as the objects that they have, one inside another, instead of a long list with numbers:

  ```diff
   root: Person
     born: NSDate 1990-05-04T00:00:00.000Z
  -  name: 'Ann'
  +  name: 'Anna'
     friends: NSArray
       - Person, the same as root/boss
  ```

## What it does not show

- Fractions of a second in dates, because the XML has no place for them.
- What is inside `<data>`, even if it is another property list.
- Archives of `NSKeyedArchiver` that are XML, or inside the `<data>` of another file, as objects. You see them as they are.
- The parent classes of an object, and what is in objects that nothing uses. A line says how many there are.

## How it was checked

Compared line by line with `plutil`, and by value with `plistlib` from Python 3.13, on 2,000 binary files chosen at random from the 9,851 in macOS 27.2 and the applications of one computer: all 2,000 were equal.

For archives, compared line by line with a script that uses `plistlib`, on the 655 that come with macOS and the same applications, most of them `.nib` files: all were equal. Both follow the same rules, so there was another check. A program in Swift made 300 archives of random lists, dictionaries, dates and other values with `NSKeyedArchiver` itself, and wrote down what it put in each one: all 300 were equal too.

To repeat it, see [verify](../../verify/README.md).
