import { createHash } from "node:crypto";

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

// The start of one is enough to see that something changed.
export const shorten = (hash) => hash.slice(0, 16);

// Such as "2048 bytes 9f86d081884c7d65", for what has no text to show.
export const checksum = (bytes) => `${bytes.length} bytes ${shorten(sha256(bytes))}`;

export const describeBytes = (size, hash) => `${size} bytes, sha256 ${hash}`;
