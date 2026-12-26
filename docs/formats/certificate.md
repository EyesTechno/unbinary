# Certificate

For `.cer`, `.crt`, `.der`, `.pem`, `.p7b` and `.p7c` files, as text (PEM) or binary (DER).

```diff
 == Certificate: CN=example.com
 Subject: CN=example.com
 Issuer: C=US, O=Let's Encrypt, CN=R11
-Valid until: 2026-03-01T10:00:00Z
+Valid until: 2026-05-30T10:00:00Z
 Key: RSA 2048 bits, exponent 65537, sha256 131f2bebab5912b5
 Name: DNS example.com
+Name: DNS www.example.com
```

## What it shows

- Subject, issuer, serial number, dates, type and size of the key, and the SHA-256 fingerprint. The key has its own checksum, to see if a renewed certificate keeps it.
- One line for each name, purpose and other extension. Those it does not know are a number and a checksum.
- Each certificate of a file with several, and the text around them.
- For `.p7b` files, how many signatures and revocation lists there are, and a checksum of the signed content.

## What it does not show

- **Private keys.** You see their type and a checksum. If a file has one, the text around it is a checksum too.
- What is in certificate requests, revocation lists and parameters: only a checksum.
- The notes of policies, the parameters of signatures, and who made each signature of a `.p7b` file.
- If a certificate is valid. It does not check signatures or dates.
- `.p12` and `.pfx` files, because they have a password.

## How it was checked

Compared line by line with the [cryptography](https://cryptography.io) package for Python, version 51.0.1, on the certificates of macOS 27.2 and the programs of one computer: 383 different binary files and 64 in text form, such as the ones that Python uses for its tests.

| Result | Binary | Text |
| --- | --- | --- |
| Equal | 368 | 60 |
| Different | 2 | 0 |
| Only unbinary could read it | 9 | 4 |
| Neither could, because they are not certificates | 4 | 0 |

- The 2 different ones have an RSA-PSS key, which that package writes as a normal RSA key before its checksum is made.
- 8 of the 9 have a type of key that the package does not know, and unbinary shows its number. The other files that only unbinary could read have a damaged extension or certificate, or a name of a type that the script does not compare.
- For signed data, the certificates of the 27 different signatures in the `.jar` files of the same computer were the same, in the same order, and the number of signatures was the same as in `openssl cms -print`.

To repeat it, see [verify](../../verify/README.md).
