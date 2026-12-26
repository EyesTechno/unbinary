import { createHash } from "node:crypto";

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export const describeBytes = (size, checksum) => `${size} bytes, sha256 ${checksum}`;
