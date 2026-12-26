import { checksum, sha256, shorten } from "../src/checksum.js";
import { LIMITS, Unreadable } from "../src/limits.js";

const PEM_START = /^-----BEGIN ([A-Z\d .#-]+)-----[ \t]*\r?$/m;
const SIGNED_DATA = "1.2.840.113549.1.7.2";

const NAMES = {
  "2.5.4.3": "CN",
  "2.5.4.4": "SN",
  "2.5.4.5": "serialNumber",
  "2.5.4.6": "C",
  "2.5.4.7": "L",
  "2.5.4.8": "ST",
  "2.5.4.9": "street",
  "2.5.4.10": "O",
  "2.5.4.11": "OU",
  "2.5.4.12": "title",
  "2.5.4.15": "businessCategory",
  "2.5.4.17": "postalCode",
  "2.5.4.42": "GN",
  "2.5.4.97": "organizationIdentifier",
  "0.9.2342.19200300.100.1.1": "UID",
  "0.9.2342.19200300.100.1.25": "DC",
  "1.2.840.113549.1.9.1": "emailAddress",
  "1.3.6.1.4.1.311.60.2.1.1": "jurisdictionL",
  "1.3.6.1.4.1.311.60.2.1.2": "jurisdictionST",
  "1.3.6.1.4.1.311.60.2.1.3": "jurisdictionC",
};

const ALGORITHMS = {
  "1.2.840.113549.1.1.1": "RSA",
  "1.2.840.113549.1.1.2": "RSA with MD2",
  "1.2.840.113549.1.1.4": "RSA with MD5",
  "1.2.840.113549.1.1.5": "RSA with SHA-1",
  "1.2.840.113549.1.1.10": "RSA-PSS",
  "1.2.840.113549.1.1.11": "RSA with SHA-256",
  "1.2.840.113549.1.1.12": "RSA with SHA-384",
  "1.2.840.113549.1.1.13": "RSA with SHA-512",
  "1.2.840.113549.1.1.14": "RSA with SHA-224",
  "1.2.840.10040.4.1": "DSA",
  "1.2.840.10040.4.3": "DSA with SHA-1",
  "2.16.840.1.101.3.4.3.2": "DSA with SHA-256",
  "1.2.840.10045.2.1": "EC",
  "1.2.840.10045.4.1": "ECDSA with SHA-1",
  "1.2.840.10045.4.3.1": "ECDSA with SHA-224",
  "1.2.840.10045.4.3.2": "ECDSA with SHA-256",
  "1.2.840.10045.4.3.3": "ECDSA with SHA-384",
  "1.2.840.10045.4.3.4": "ECDSA with SHA-512",
  "1.3.101.110": "X25519",
  "1.3.101.111": "X448",
  "1.3.101.112": "Ed25519",
  "1.3.101.113": "Ed448",
  "2.16.840.1.101.3.4.3.17": "ML-DSA-44",
  "2.16.840.1.101.3.4.3.18": "ML-DSA-65",
  "2.16.840.1.101.3.4.3.19": "ML-DSA-87",
};

const CURVES = {
  "1.2.840.10045.3.1.7": "P-256",
  "1.3.132.0.34": "P-384",
  "1.3.132.0.35": "P-521",
  "1.3.132.0.10": "secp256k1",
};

const KEY_USES = [
  "digital signature",
  "content commitment",
  "key encipherment",
  "data encipherment",
  "key agreement",
  "certificate signing",
  "CRL signing",
  "encipher only",
  "decipher only",
];

const PURPOSES = {
  "2.5.29.37.0": "any",
  "1.3.6.1.5.5.7.3.1": "server authentication",
  "1.3.6.1.5.5.7.3.2": "client authentication",
  "1.3.6.1.5.5.7.3.3": "code signing",
  "1.3.6.1.5.5.7.3.4": "email protection",
  "1.3.6.1.5.5.7.3.8": "time stamping",
  "1.3.6.1.5.5.7.3.9": "OCSP signing",
};

const ACCESS = { "1.3.6.1.5.5.7.48.1": "OCSP", "1.3.6.1.5.5.7.48.2": "issuer" };

// Each reader returns the texts to show, or undefined if there is something that it would leave out.
const EXTENSIONS = {
  "2.5.29.14": ["Subject key identifier", (value) => [value.content.toString("hex")]],
  "2.5.29.15": ["Key usage", (value) => [bitNames(value, KEY_USES)]],
  "2.5.29.17": ["Name", (value) => childrenOf(value).map(generalName)],
  "2.5.29.19": ["Certificate authority", basicConstraints],
  "2.5.29.31": ["Revocation list", revocationLists],
  "2.5.29.32": ["Policy", policies],
  "2.5.29.35": ["Authority key identifier", authorityKey],
  "2.5.29.37": ["Purpose", (value) => childrenOf(value).map((item) => named(PURPOSES, oid(item)))],
  "1.3.6.1.5.5.7.1.1": ["Information", accessMethods],
};

export default {
  id: "certificate",
  title: "Certificate",
  extensions: ["cer", "crt", "der", "pem", "p7b", "p7c"],

  matches({ bytes }) {
    if (bytes[0] === 0x30) return isCertificate(bytes) || isSignedData(bytes);
    // Programs, databases and XML can have certificates too, but there the rest matters more.
    return bytes.includes("-----BEGIN ") && bytes[0] !== 0x3c && !bytes.includes(0);
  },

  *lines({ bytes }) {
    if (bytes[0] !== 0x30) yield* pemLines(bytes.toString());
    else if (isSignedData(bytes)) yield* signedDataLines(bytes);
    else yield* certificateLines(bytes);
  },
};

// Text around the blocks is shown too, because it often says what each certificate is.
function* pemLines(text) {
  const parts = [];
  for (let rest = text; rest;) {
    const start = PEM_START.exec(rest);
    if (!start) {
      parts.push({ text: rest });
      break;
    }
    if (start.index > 0) parts.push({ text: rest.slice(0, start.index) });
    const [line, label] = start;
    const from = start.index + line.length;
    const end = rest.indexOf(`-----END ${label}-----`, from);
    parts.push({ label, content: rest.slice(from, end === -1 ? undefined : end) });
    rest = end === -1 ? "" : rest.slice(end + `-----END ${label}-----`.length);
  }

  // Some programs write a private key as text too, before the block, so then no text is shown.
  const hasSecret = parts.some(({ label, text: around }) => isPrivate(label ?? around));
  for (const { text: around, label, content } of parts) {
    if (label) yield* blockLines(label, content);
    else if (around.trim() && hasSecret) {
      yield `Text that is not shown, because it can have the private key: ${checksum(Buffer.from(around))}`;
    } else if (around.trim()) yield* around.replace(/^\s*\n|\s+$/g, "").split(/\r?\n/);
  }
}

// A session of TLS has its key inside. The last two are how openssl writes the numbers of a private key.
const isPrivate = (text) => /PRIVATE|SECRET|SESSION|privateExponent|^priv:/m.test(text);

function* blockLines(label, content) {
  const packed = content.replace(/\s+/g, "");
  if (isPrivate(label)) {
    yield `== ${label}`;
    yield `Not shown: ${checksum(Buffer.from(packed))}`;
    return;
  }
  const bytes = Buffer.from(packed, "base64");
  if (/^(X509 |TRUSTED )?CERTIFICATE$/.test(label) && isCertificate(bytes)) yield* certificateLines(bytes);
  else if (/^(PKCS7|PKCS #7 SIGNED DATA|CMS)$/.test(label) && isSignedData(bytes)) yield* signedDataLines(bytes);
  else {
    yield `== ${label}`;
    yield checksum(bytes);
  }
}

function isCertificate(bytes) {
  return works(() => {
    const [body, , signature] = childrenOf(read(bytes, 0));
    const { validity, key } = bodyParts(body);
    return signature.tag === 0x03 && childrenOf(validity).length === 2 && childrenOf(key).length === 2;
  });
}

const isSignedData = (bytes) => works(() => oid(childrenOf(read(bytes, 0))[0]) === SIGNED_DATA);

function works(check) {
  try {
    return check();
  } catch (error) {
    if (error instanceof Unreadable) return false;
    throw error;
  }
}

function* signedDataLines(bytes) {
  const [, wrapper] = childrenOf(read(bytes, 0));
  const parts = childrenOf(childrenOf(wrapper)[0]);
  const content = childrenOf(parts[2])[1];
  const itemsOf = (tag) =>
    parts
      .slice(3)
      .filter((part) => part.tag === tag)
      .flatMap(childrenOf);
  const lists = itemsOf(0xa1).length;
  yield "== Signed data";
  if (content) yield `Content: ${checksum(content.content)}`;
  yield `Signatures: ${itemsOf(0x31).length}`;
  if (lists > 0) yield `Revocation lists: ${lists}`;
  for (const { tag, raw } of itemsOf(0xa0)) {
    if (tag === 0x30 && isCertificate(raw)) yield* certificateLines(raw);
    else yield `Certificate of another type: ${checksum(raw)}`;
  }
}

function bodyParts(body) {
  const parts = childrenOf(body);
  if (parts[0]?.tag === 0xa0) parts.shift();
  const [serial, , issuer, validity, subject, key, ...others] = parts;
  if (serial?.tag !== 0x02 || [issuer, validity, subject, key].some((part) => part?.tag !== 0x30)) throw damaged();
  const extensions = others.find(({ tag }) => tag === 0xa3);
  return {
    serial,
    issuer,
    validity,
    subject,
    key,
    extensions: extensions ? childrenOf(childrenOf(extensions)[0]) : [],
  };
}

function* certificateLines(bytes) {
  const certificate = read(bytes, 0);
  const [body, algorithm] = childrenOf(certificate);
  const { serial, issuer, validity, subject, key, extensions } = bodyParts(body);
  const [from, to] = childrenOf(validity).map(time);
  const title = distinguishedName(subject);

  yield `== Certificate: ${title}`;
  yield `Subject: ${title}`;
  yield `Issuer: ${distinguishedName(issuer)}`;
  yield `Serial number: ${serial.content.toString("hex")}`;
  yield `Valid from: ${from}`;
  yield `Valid until: ${to}`;
  yield `Key: ${describeKey(key)}, sha256 ${shorten(sha256(key.raw))}`;
  yield `Signed with: ${named(ALGORITHMS, oid(childrenOf(algorithm)[0]))}`;
  for (const extension of extensions) yield* extensionLines(childrenOf(extension));
  yield `Fingerprint: sha256 ${sha256(certificate.raw)}`;
}

function* extensionLines(parts) {
  const id = oid(parts[0]);
  const critical = parts[1]?.tag === 0x01 && parts[1].content[0] ? " (critical)" : "";
  const { content } = parts.at(-1);
  const [label, show] = Object.hasOwn(EXTENSIONS, id) ? EXTENSIONS[id] : [`Extension ${id}`];
  let texts;
  works(() => {
    texts = show?.(read(content, 0));
  });
  for (const text of texts ?? [checksum(content)]) yield `${label}${critical}: ${text}`;
}

function describeKey(key) {
  const [algorithm, bits] = childrenOf(key);
  const [type, parameters] = childrenOf(algorithm);
  const name = named(ALGORITHMS, oid(type));
  const size = (number) => `${integer(number).toString(2).length} bits`;
  if (name === "RSA" || name === "RSA-PSS") {
    const [modulus, exponent] = childrenOf(read(bits.content, 1));
    return `${name} ${size(modulus)}, exponent ${integer(exponent)}`;
  }
  if (name === "EC") return `EC ${parameters?.tag === 0x06 ? named(CURVES, oid(parameters)) : "with its own curve"}`;
  if (name === "DSA" && parameters?.tag === 0x30) return `DSA ${size(childrenOf(parameters)[0])}`;
  return name;
}

function distinguishedName(name) {
  const groups = childrenOf(name).map((group) =>
    childrenOf(group)
      .map((pair) => {
        const [type, value] = childrenOf(pair);
        const text = string(value);
        return `${named(NAMES, oid(type))}=${/[,+="]|^\s|\s$|^$/.test(text) ? JSON.stringify(text) : text}`;
      })
      .join(" + "),
  );
  return groups.join(", ") || "(empty)";
}

function generalName({ tag, content, raw }) {
  const text = content.toString();
  if (tag === 0x81) return `email ${text}`;
  if (tag === 0x82) return `DNS ${text}`;
  if (tag === 0x86) return `URL ${text}`;
  if (tag === 0xa4) return `directory ${distinguishedName(read(content, 0))}`;
  if (tag === 0x87 && content.length === 4) return `IP ${content.join(".")}`;
  if (tag === 0x87 && content.length === 16) {
    const groups = content.toString("hex").match(/.{4}/g).join(":");
    return `IP ${new URL(`http://[${groups}]`).hostname.slice(1, -1)}`;
  }
  return `of another type, ${checksum(raw)}`;
}

function basicConstraints(value) {
  const parts = childrenOf(value);
  const isAuthority = parts[0]?.tag === 0x01 && parts[0].content[0] !== 0;
  const length = parts.find(({ tag }) => tag === 0x02);
  return [`${isAuthority ? "yes" : "no"}${length ? `, up to ${integer(length)} below` : ""}`];
}

function revocationLists(value) {
  const names = childrenOf(value).map((point) => {
    const [name, ...others] = childrenOf(point);
    const full = name?.tag === 0xa0 && others.length === 0 ? childrenOf(name) : [];
    return full.length === 1 && full[0].tag === 0xa0 ? childrenOf(full[0]).map(generalName) : undefined;
  });
  return names.includes(undefined) ? undefined : names.flat();
}

function policies(value) {
  const all = childrenOf(value).map(childrenOf);
  return all.map(([id, qualifiers]) => oid(id) + (qualifiers ? ", with notes" : ""));
}

function authorityKey(value) {
  const parts = childrenOf(value);
  return parts.length === 1 && parts[0].tag === 0x80 ? [parts[0].content.toString("hex")] : undefined;
}

function accessMethods(value) {
  return childrenOf(value).map((item) => {
    const [method, place] = childrenOf(item);
    return `${named(ACCESS, oid(method))} ${generalName(place)}`;
  });
}

function bitNames({ tag, content }, names) {
  if (tag !== 0x03) throw damaged();
  const isSet = (index) => (content[1 + (index >> 3)] ?? 0) & (0x80 >> (index & 7));
  return names.filter((_, index) => isSet(index)).join(", ") || "none";
}

const named = (names, id) => (Object.hasOwn(names, id) ? names[id] : id);
const integer = ({ content }) => BigInt.asIntN(content.length * 8, BigInt(`0x${content.toString("hex") || 0}`));

function string({ tag, content }) {
  if (tag === 0x1e || tag === 0x1c) {
    const size = tag === 0x1e ? 2 : 4;
    let text = "";
    for (let at = 0; at + size <= content.length; at += size) {
      const code = content.readUIntBE(at, size);
      text += size === 2 ? String.fromCharCode(code) : String.fromCodePoint(Math.min(code, 0x10ffff));
    }
    return text;
  }
  if (tag === 0x14) return content.toString("latin1");
  if ([0x0c, 0x12, 0x13, 0x16, 0x1a].includes(tag)) return content.toString();
  return `#${content.toString("hex")}`;
}

function time({ tag, content }) {
  const text = content.toString("latin1");
  const match = /^(\d{2}|\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?Z$/.exec(text);
  if (!match || match[1].length !== (tag === 0x17 ? 2 : 4)) return text;
  const [, year, month, day, hour, minute, second = "00"] = match;
  return `${tag === 0x17 ? centuryOf(year) : ""}${year}-${month}-${day}T${hour}:${minute}:${second}Z`;
}

// Of a year with two digits.
const centuryOf = (year) => (Number(year) >= 50 ? "19" : "20");

function oid(element) {
  if (element?.tag !== 0x06 || element.content.length === 0) throw damaged();
  const numbers = [];
  let value = 0n;
  for (const byte of element.content) {
    value = (value << 7n) | BigInt(byte & 0x7f);
    if (byte & 0x80) continue;
    numbers.push(value);
    value = 0n;
  }
  const first = numbers[0] < 80n ? numbers[0] / 40n : 2n;
  return [first, numbers[0] - first * 40n, ...numbers.slice(1)].join(".");
}

// One element of DER: its tag, what it holds and all its bytes.
function read(bytes, at, depth = 0) {
  if (depth > LIMITS.depth) throw damaged();
  if (at + 2 > bytes.length) throw damaged();
  const tag = bytes[at];
  // Tags of more than one byte are not in certificates.
  if ((tag & 0x1f) === 0x1f) throw damaged();
  let length = bytes[at + 1];
  let start = at + 2;
  if (length === 0x80) {
    // BER, which some programs use for signed data: it goes on until an element that is all zeros.
    let next = start;
    while (bytes[next] !== 0 || bytes[next + 1] !== 0) next = read(bytes, next, depth + 1).end;
    return { tag, content: bytes.subarray(start, next), raw: bytes.subarray(at, next + 2), end: next + 2 };
  }
  if (length > 0x80) {
    const size = length - 0x80;
    if (size > 4 || start + size > bytes.length) throw damaged();
    length = bytes.readUIntBE(start, size);
    start += size;
  }
  const end = start + length;
  if (end > bytes.length) throw damaged();
  return { tag, content: bytes.subarray(start, end), raw: bytes.subarray(at, end), end };
}

function childrenOf(element) {
  if (!element || !(element.tag & 0x20)) throw damaged();
  const children = [];
  for (let at = 0; at < element.content.length;) {
    const child = read(element.content, at);
    children.push(child);
    at = child.end;
  }
  return children;
}

const damaged = () => new Unreadable("the certificate is damaged");
