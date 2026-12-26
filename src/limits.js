const MB = 1024 * 1024;

// The files are not trusted. Past any of these, the diff shows only the size and the checksum.
export const LIMITS = {
  fileBytes: 100 * MB,
  unpackedBytes: 300 * MB,
  outputLength: 50 * MB,
  memoryMegabytes: 2048,
  seconds: 30,
  zipEntries: 20_000,
  depth: 500,
};

// A reason that is safe to show, unlike the message of an unexpected error.
export class Unreadable extends Error {}
