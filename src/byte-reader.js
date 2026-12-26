// Reads the numbers of a file one after the other. `at` is the position of the next one.
// It throws a RangeError after the last byte.
export class ByteReader {
  constructor(bytes, at = 0) {
    this.bytes = bytes;
    this.at = at;
  }

  uint8() {
    const value = this.bytes.readUInt8(this.at);
    this.at += 1;
    return value;
  }

  uint16() {
    const value = this.bytes.readUInt16LE(this.at);
    this.at += 2;
    return value;
  }

  uint32() {
    const value = this.bytes.readUInt32LE(this.at);
    this.at += 4;
    return value;
  }

  double() {
    const value = this.bytes.readDoubleLE(this.at);
    this.at += 8;
    return value;
  }
}
