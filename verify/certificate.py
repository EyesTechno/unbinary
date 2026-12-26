"""Compares with the cryptography package for Python: pip install cryptography."""

import base64
import hashlib
import json
import re
import warnings
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives.asymmetric import dsa, ec, rsa
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from cryptography.hazmat.primitives.serialization.pkcs7 import load_der_pkcs7_certificates
from cryptography.x509.oid import ExtensionOID as Id

import common

warnings.simplefilter("ignore")
NAMES = {
    "2.5.4.3": "CN", "2.5.4.4": "SN", "2.5.4.5": "serialNumber", "2.5.4.6": "C", "2.5.4.7": "L", "2.5.4.8": "ST",
    "2.5.4.9": "street", "2.5.4.10": "O", "2.5.4.11": "OU", "2.5.4.12": "title", "2.5.4.15": "businessCategory",
    "2.5.4.17": "postalCode", "2.5.4.42": "GN", "2.5.4.97": "organizationIdentifier",
    "0.9.2342.19200300.100.1.1": "UID", "0.9.2342.19200300.100.1.25": "DC", "1.2.840.113549.1.9.1": "emailAddress",
    "1.3.6.1.4.1.311.60.2.1.1": "jurisdictionL", "1.3.6.1.4.1.311.60.2.1.2": "jurisdictionST",
    "1.3.6.1.4.1.311.60.2.1.3": "jurisdictionC",
}
CURVES = {"secp256r1": "P-256", "secp384r1": "P-384", "secp521r1": "P-521", "secp256k1": "secp256k1"}
PURPOSES = {
    "2.5.29.37.0": "any", "1.3.6.1.5.5.7.3.1": "server authentication", "1.3.6.1.5.5.7.3.2": "client authentication",
    "1.3.6.1.5.5.7.3.3": "code signing", "1.3.6.1.5.5.7.3.4": "email protection", "1.3.6.1.5.5.7.3.8": "time stamping",
    "1.3.6.1.5.5.7.3.9": "OCSP signing",
}
USES = {
    "digital_signature": "digital signature", "content_commitment": "content commitment",
    "key_encipherment": "key encipherment", "data_encipherment": "data encipherment", "key_agreement": "key agreement",
    "key_cert_sign": "certificate signing", "crl_sign": "CRL signing", "encipher_only": "encipher only",
    "decipher_only": "decipher only",
}
PEM = re.compile(rb"-----BEGIN ([^\n]*)-----.*?-----END \1-----", re.S)


def reference(path):
    content = Path(path).read_bytes()
    lines = []
    if content[:1] == b"0":
        try:
            certificates = [x509.load_der_x509_certificate(content)]
        except ValueError:
            # How many signatures there are does not come from the package, so it is not compared.
            raise ValueError("signed data" if load_der_pkcs7_certificates(content) else "not a certificate")
        return list(certificate_lines(certificates[0]))
    has_secret = b"PRIVATE" in content
    at = 0
    for block in PEM.finditer(content):
        lines += text_lines(content[at : block.start()], has_secret)
        lines += block_lines(block)
        at = block.end()
    return lines + text_lines(content[at:], has_secret)


def block_lines(block):
    label = block[1].decode()
    if label.endswith("CERTIFICATE"):
        return certificate_lines(x509.load_pem_x509_certificate(block[0]))
    packed = b"".join(b"".join(block[0].split(b"\n")[1:-1]).split())
    return [f"== {label}", f"Not shown: {short(packed)}" if "PRIVATE" in label else short(base64.b64decode(packed))]


def text_lines(raw, has_secret):
    if has_secret and raw.strip():
        return [f"Text that is not shown, because it can have the private key: {short(raw)}"]
    lines = raw.decode("utf-8", "replace").replace("\r\n", "\n").rstrip().split("\n")
    while lines and not lines[0].strip():
        lines.pop(0)
    return lines


def short(content):
    return f"{len(content)} bytes {hashlib.sha256(content).hexdigest()[:16]}"


def certificate_lines(certificate):
    subject = name(certificate.subject)
    yield f"== Certificate: {subject}"
    yield f"Subject: {subject}"
    yield f"Issuer: {name(certificate.issuer)}"
    serial = certificate.serial_number
    yield f"Serial number: {serial.to_bytes(serial.bit_length() // 8 + 1, 'big', signed=True).hex()}"
    yield f"Valid from: {certificate.not_valid_before_utc:%Y-%m-%dT%H:%M:%SZ}"
    yield f"Valid until: {certificate.not_valid_after_utc:%Y-%m-%dT%H:%M:%SZ}"
    key = certificate.public_key()
    raw = key.public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo)
    yield f"Key: {describe(key)}, sha256 {hashlib.sha256(raw).hexdigest()[:16]}"
    yield f"Signed with: {algorithm(certificate)}"
    for extension in certificate.extensions:
        critical = " (critical)" if extension.critical else ""
        label, texts = extension_texts(extension)
        yield from (f"{label}{critical}: {text}" for text in texts)
    yield f"Fingerprint: sha256 {hashlib.sha256(certificate.public_bytes(Encoding.DER)).hexdigest()}"


def describe(key):
    if isinstance(key, rsa.RSAPublicKey):
        return f"RSA {key.key_size} bits, exponent {key.public_numbers().e}"
    if isinstance(key, ec.EllipticCurvePublicKey):
        return f"EC {CURVES[key.curve.name]}"
    if isinstance(key, dsa.DSAPublicKey):
        return f"DSA {key.key_size} bits"
    return type(key).__name__.removeprefix("_").removesuffix("PublicKey")


def algorithm(certificate):
    kind = certificate.signature_algorithm_oid._name
    if kind == "rsassaPss":
        return "RSA-PSS"
    if kind.lower().startswith("ed"):
        return kind.capitalize()
    digest = re.search(r"(md5|sha\d+)", kind, re.I)[1].upper().replace("SHA", "SHA-")
    return f"{'ECDSA' if 'ecdsa' in kind else 'DSA' if 'dsa' in kind else 'RSA'} with {digest}"


def name(value):
    def text(item):
        raw = item.value if isinstance(item.value, str) else f"#{item.value.hex()}"
        special = re.search(r'[,+="]|^\s|\s$|^$', raw)
        return f"{NAMES.get(item.oid.dotted_string, item.oid.dotted_string)}={json.dumps(raw, ensure_ascii=False) if special else raw}"

    return ", ".join(" + ".join(sorted(map(text, group))) for group in value.rdns) or "(empty)"


def general(item):
    if isinstance(item, x509.RFC822Name):
        return f"email {item.value}"
    if isinstance(item, x509.DNSName):
        return f"DNS {item.value}"
    if isinstance(item, x509.UniformResourceIdentifier):
        return f"URL {item.value}"
    if isinstance(item, x509.DirectoryName):
        return f"directory {name(item.value)}"
    if isinstance(item, x509.IPAddress):
        return f"IP {item.value}"
    raise ValueError(f"cannot compare a {type(item).__name__}")


def extension_texts(extension):
    id, value = extension.oid, extension.value
    if id == Id.SUBJECT_KEY_IDENTIFIER:
        return "Subject key identifier", [value.digest.hex()]
    if id == Id.KEY_USAGE:
        uses = [text for field, text in USES.items() if getattr(value, f"_{field}")]
        return "Key usage", [", ".join(uses) or "none"]
    if id == Id.SUBJECT_ALTERNATIVE_NAME:
        return "Name", list(map(general, value))
    if id == Id.BASIC_CONSTRAINTS:
        below = "" if value.path_length is None else f", up to {value.path_length} below"
        return "Certificate authority", [("yes" if value.ca else "no") + below]
    if id == Id.CRL_DISTRIBUTION_POINTS:
        simple = all(point.full_name and not point.reasons and not point.crl_issuer for point in value)
        texts = [general(item) for point in value for item in point.full_name] if simple else [short(value.public_bytes())]
        return "Revocation list", texts
    if id == Id.CERTIFICATE_POLICIES:
        notes = lambda policy: ", with notes" if policy.policy_qualifiers else ""
        return "Policy", [policy.policy_identifier.dotted_string + notes(policy) for policy in value]
    if id == Id.AUTHORITY_KEY_IDENTIFIER:
        simple = value.key_identifier is not None and value.authority_cert_issuer is None
        return "Authority key identifier", [value.key_identifier.hex() if simple else short(value.public_bytes())]
    if id == Id.EXTENDED_KEY_USAGE:
        return "Purpose", [PURPOSES.get(item.dotted_string, item.dotted_string) for item in value]
    if id == Id.AUTHORITY_INFORMATION_ACCESS:
        methods = {"1.3.6.1.5.5.7.48.1": "OCSP", "1.3.6.1.5.5.7.48.2": "issuer"}
        kind = lambda item: methods.get(item.access_method.dotted_string, item.access_method.dotted_string)
        return "Information", [f"{kind(item)} {general(item.access_location)}" for item in value]
    return f"Extension {id.dotted_string}", [short(value.public_bytes())]


if __name__ == "__main__":
    common.main(reference)
