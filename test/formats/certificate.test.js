import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { contentOf, convertBytes } from "../helpers.js";

// Made with openssl, for these tests.
const FULL = `MIICuDCCAl6gAwIBAgIDAP8BMAoGCCqGSM49BAMCMDkxCzAJBgNVBAYTAkVTMRQwEgYDVQQKDAtQZcOxYSwgUy5MLjEUMBIGA1UEAwwLZXhhbXBsZS5j
b20wHhcNMjQwMTMxMDAwMDAwWhcNNDkxMjMxMjM1OTU5WjA5MQswCQYDVQQGEwJFUzEUMBIGA1UECgwLUGXDsWEsIFMuTC4xFDASBgNVBAMMC2V4YW1w
bGUuY29tMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEgaN+B63dKfxsqKdlo/7xuuFNPzLHBA8DlJ8w4FHoqe7Ofk4yKLUI3K/5EQXQtZaxpetGV0D5
ckGpkDNugSXja6OCAVMwggFPMBIGA1UdEwEB/wQIMAYBAf8CAQAwDgYDVR0PAQH/BAQDAgKEMBgGA1UdJQQRMA8GCCsGAQUFBwMBBgMqAwQwHQYDVR0O
BBYEFI4xWBRbUYcivUCul+3FHdsk1rzSMGYGA1UdEQRfMF2CC2V4YW1wbGUuY29tgg0qLmV4YW1wbGUuY29thwTAAAIBhxAgAQ24AAAAAAAAAAAAAAAB
gQ1hQGV4YW1wbGUuY29thhRodHRwczovL2V4YW1wbGUuY29tL4gCKgMwLAYDVR0fBCUwIzAhoB+gHYYbaHR0cDovL2V4YW1wbGUuY29tL2xpc3QuY3Js
MDMGCCsGAQUFBwEBBCcwJTAjBggrBgEFBQcwAYYXaHR0cDovL2V4YW1wbGUuY29tL29jc3AwEwYDVR0gBAwwCjAIBgZngQwBAgEwEAYEKgMEBQQIDAZz
ZWNyZXQwCgYIKoZIzj0EAwIDSAAwRQIhALlNQJ0db8EJs2MHLAmK/K8zbWSaq5jC3mkvkvp9OKS+AiB8VHfmuDiBpqt3ir4Z9sFjmJmq++FOC36RyYvP
aWpW0g==`;
const SMALL = `MIHxMIGkoAMCAQICAQUwBQYDK2VwMBAxDjAMBgNVBAMMBXNtYWxsMCAXDTI0MDEzMTAwMDAwMFoYDzIwNTAwMTAxMDAwMDAwWjAQMQ4wDAYDVQQDDAVz
bWFsbDAqMAUGAytlcAMhAP/6JKX4on8F7hdrLiOvFcuJWDLTNP7pj/oIJi7glqrAoyEwHzAdBgNVHQ4EFgQUhAR0s7iihU5qEV4M1JrstcBGM2gwBQYD
K2VwA0EALV8hz65QK5ioueQzjLed1Bt5jRHBXd7z5j6MfAtF5ZnE9AvcrH3DRgMwEhoESKmeBns4XEKd6naCrQ5nSW64DQ==`;

const full = Buffer.from(FULL, "base64");
const small = Buffer.from(SMALL, "base64");
const pem = (label, content) => `-----BEGIN ${label}-----\n${content}\n-----END ${label}-----\n`;
const short = (content) => createHash("sha256").update(content).digest("hex").slice(0, 16);

const SMALL_LINES = [
  "== Certificate: CN=small",
  "Subject: CN=small",
  "Issuer: CN=small",
  "Serial number: 05",
  "Valid from: 2024-01-31T00:00:00Z",
  "Valid until: 2050-01-01T00:00:00Z",
  "Key: Ed25519, sha256 87d3046e1a904f60",
  "Signed with: Ed25519",
  "Subject key identifier: 840474b3b8a2854e6a115e0cd49aecb5c0463368",
  "Fingerprint: sha256 053f146e11e4eaea254cd8657314c975f8b14bf865567d7bd5ceb4da857d8ce7",
];

// One element of DER.
function der(tag, ...parts) {
  const content = Buffer.concat(parts.map((part) => Buffer.from(part)));
  const length = Buffer.from([0x82, content.length >> 8, content.length & 0xff]);
  return Buffer.concat([Buffer.from([tag]), length, content]);
}
const SIGNED_DATA = Buffer.from("06092a864886f70d010702", "hex");
const DATA = Buffer.from("06092a864886f70d010701", "hex");

test("shows what a certificate says", async (t) => {
  assert.deepEqual(await contentOf(t, full), [
    '== Certificate: C=ES, O="Peña, S.L.", CN=example.com',
    'Subject: C=ES, O="Peña, S.L.", CN=example.com',
    'Issuer: C=ES, O="Peña, S.L.", CN=example.com',
    "Serial number: 00ff01",
    "Valid from: 2024-01-31T00:00:00Z",
    "Valid until: 2049-12-31T23:59:59Z",
    "Key: EC P-256, sha256 b6003e77b17c3642",
    "Signed with: ECDSA with SHA-256",
    "Certificate authority (critical): yes, up to 0 below",
    "Key usage (critical): digital signature, certificate signing",
    "Purpose: server authentication",
    "Purpose: 1.2.3.4",
    "Subject key identifier: 8e3158145b518722bd40ae97edc51ddb24d6bcd2",
    "Name: DNS example.com",
    "Name: DNS *.example.com",
    "Name: IP 192.0.2.1",
    "Name: IP 2001:db8::1",
    "Name: email a@example.com",
    "Name: URL https://example.com/",
    "Name: of another type, 4 bytes 5797cbff9d280a1e",
    "Revocation list: URL http://example.com/list.crl",
    "Information: OCSP URL http://example.com/ocsp",
    "Policy: 2.23.140.1.2.1",
    "Extension 1.2.3.4.5: 8 bytes 61136042fd487e4b",
    "Fingerprint: sha256 787d1cea97eb1d3e11ee3a2dd020ab3116cae1e6be60863c0cfdd96565bbd2b1",
  ]);
  assert.deepEqual(await contentOf(t, small), SMALL_LINES);
});

test("reads several in text form, with the text around them", async (t) => {
  const file = `\n# The small one\n${pem("CERTIFICATE", SMALL)}\nAnother\n${pem("CERTIFICATE REQUEST", "YWJj")}`;
  const expected = ["# The small one", ...SMALL_LINES, "Another", "== CERTIFICATE REQUEST", `3 bytes ${short("abc")}`];
  assert.deepEqual(await contentOf(t, file), expected);
  assert.deepEqual(await contentOf(t, file.replaceAll("\n", "\r\n")), expected);
});

test("never shows a private key", async (t) => {
  const secret = "c2VjcmV0";
  const labels = [
    "PRIVATE KEY",
    "RSA PRIVATE KEY",
    "ENCRYPTED PRIVATE KEY",
    "OPENSSH PRIVATE KEY",
    "SSL SESSION PARAMETERS",
  ];
  for (const label of labels) {
    const { text } = await convertBytes(t, pem("CERTIFICATE", SMALL) + pem(label, secret));
    assert.ok(text.includes(`\n== ${label}\nNot shown: 8 bytes ${short(secret)}\n`), label);
    assert.ok(!text.includes(secret));
  }
  const others = [
    `privateExponent:\n    c2:Vj:${secret}\n${pem("RSA PRIVATE KEY", secret)}`,
    `priv:\n    ${secret}\n${pem("CERTIFICATE", SMALL)}`,
    // Without an end, or not at the start of the line.
    `-----BEGIN PRIVATE KEY-----\n${secret}\n`,
    `  -----BEGIN PRIVATE KEY-----\n  ${secret}\n`,
  ];
  for (const file of others) assert.ok(!(await convertBytes(t, file)).text.includes(secret), file);
});

test("reads signed data, also in BER", async (t) => {
  const start = [Buffer.from("0201013100", "hex"), der(0x30, DATA, der(0xa0, der(0x04, "hi")))];
  const other = der(0xa1, der(0x04, "x"));
  const parts = [...start, der(0xa0, small, other), der(0x31, der(0x30))];
  const expected = [
    "== Signed data",
    `Content: 6 bytes ${short(der(0x04, "hi"))}`,
    "Signatures: 1",
    ...SMALL_LINES,
    `Certificate of another type: ${other.length} bytes ${short(other)}`,
  ];
  assert.deepEqual(await contentOf(t, der(0x30, SIGNED_DATA, der(0xa0, der(0x30, ...parts)))), expected);

  const [open, close] = [Buffer.from([0x80]), Buffer.from([0, 0])];
  const ber = [[0x30], open, SIGNED_DATA, [0xa0], open, [0x30], open, ...parts, close, close, close];
  assert.deepEqual(await contentOf(t, Buffer.concat(ber.map((part) => Buffer.from(part)))), expected);
});

test("leaves other files that have a certificate inside to their own formats", async (t) => {
  const file = Buffer.alloc(2048);
  file.write("file.pem", 0);
  file.write("0000644\0", 100);
  file.write("00000000400\0", 124);
  file.write(
    `${file
      .subarray(0, 512)
      .reduce((sum, byte) => sum + byte, 8 * 32)
      .toString(8)
      .padStart(6, "0")}\0 `,
    148,
  );
  file.write(pem("CERTIFICATE", SMALL), 512);
  assert.match((await convertBytes(t, file)).text, /^== Files\nfile.pem 644 256 bytes /);
  assert.match(
    (await convertBytes(t, `<a>\n${pem("CERTIFICATE", SMALL)}</a>`)).text,
    /^<a>\n-----BEGIN CERTIFICATE-----\n/,
  );
});

test("says when one is damaged", async (t) => {
  for (const bytes of [
    full.subarray(0, 500),
    Buffer.from("3080308030803080", "hex"),
    Buffer.from([0x30, 0x84, 255, 255, 255, 255]),
  ]) {
    assert.match((await convertBytes(t, bytes)).problem, /damaged/);
  }
  assert.deepEqual(await contentOf(t, pem("CERTIFICATE", "YWJj")), ["== CERTIFICATE", `3 bytes ${short("abc")}`]);
  // Lists inside lists, without end.
  assert.match((await convertBytes(t, Buffer.alloc(100_000, "3080", "hex"))).problem, /damaged/);
});
