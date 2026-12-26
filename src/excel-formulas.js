import { ByteReader } from "./byte-reader.js";
import { Unreadable } from "./limits.js";
import { columnName } from "./sheet.js";

// Old Excel files have their formulas in pieces and backwards: "1 2 +" and not "1+2". This puts them together.

// The functions by their number. A number in the list says where the next ones go on, and ":2" how many values one
// always has. The others say it in each formula.
const FUNCTION_LIST = `
  COUNT IF ISNA:1 ISERROR:1 SUM AVERAGE MIN MAX ROW COLUMN NA:0 NPV STDEV DOLLAR FIXED SIN:1 COS:1 TAN:1 ATAN:1 PI:0
  SQRT:1 EXP:1 LN:1 LOG10:1 ABS:1 INT:1 SIGN:1 ROUND:2 LOOKUP INDEX REPT:2 MID:3 LEN:1 VALUE:1 TRUE:0 FALSE:0 AND OR
  NOT:1 MOD:2 DCOUNT:3 DSUM:3 DAVERAGE:3 DMIN:3 DMAX:3 DSTDEV:3 VAR DVAR:3 TEXT:2 LINEST TREND LOGEST GROWTH GOTO:1 55
  RETURN:1 PV FV NPER PMT RATE MIRR:3 IRR RAND:0 MATCH DATE:3 TIME:3 DAY:1 MONTH:1 YEAR:1 WEEKDAY HOUR:1 MINUTE:1
  SECOND:1 NOW:0 AREAS:1 ROWS:1 COLUMNS:1 OFFSET ABSREF:2 RELREF:2 ARGUMENT SEARCH TRANSPOSE:1 ERROR STEP:0 TYPE:1 97
  ATAN2:2 ASIN:1 ACOS:1 CHOOSE HLOOKUP VLOOKUP 105 ISREF:1 109 LOG EXEC CHAR:1 LOWER:1 UPPER:1 PROPER:1 LEFT RIGHT
  EXACT:2 TRIM:1 REPLACE:4 SUBSTITUTE CODE:1 124 FIND CELL ISERR:1 ISTEXT:1 ISNUMBER:1 ISBLANK:1 T:1 N:1 140 DATEVALUE:1
  TIMEVALUE:1 SLN:3 SYD:4 DDB 148 INDIRECT 150 CALL 162 CLEAN:1 MDETERM:1 MINVERSE:1 MMULT:2 167 IPMT PPMT COUNTA 183
  PRODUCT FACT:1 GET.CELL GET.WORKSPACE:1 GET.WINDOW GET.DOCUMENT DPRODUCT:3 ISNONTEXT:1 193 STDEVP VARP DSTDEVP:3
  DVARP:3 TRUNC ISLOGICAL:1 DCOUNTA:3 204 USDOLLAR FINDB SEARCHB REPLACEB:4 LEFTB RIGHTB MIDB:3 LENB:1 ROUNDUP:2
  ROUNDDOWN:2 ASC:1 DBCS:1 RANK 219 ADDRESS DAYS360 TODAY:0 VDB 225 END.IF:0 227 MEDIAN SUMPRODUCT SINH:1 COSH:1 TANH:1
  ASINH:1 ACOSH:1 ATANH:1 DGET:3 238 LAST.ERROR:0 244 INFO:1 247 DB 252 FREQUENCY:2 257 EVALUATE:1 261 ERROR.TYPE:1
  APP.TITLE WINDOW.TITLE SAVE.TOOLBAR ENABLE.TOOL:3 PRESS.TOOL:3 REGISTER.ID GET.WORKBOOK AVEDEV BETADIST GAMMALN:1
  BETAINV BINOMDIST:4 CHIDIST:2 CHIINV:2 COMBIN:2 CONFIDENCE:3 CRITBINOM:3 EVEN:1 EXPONDIST:3 FDIST:3 FINV:3 FISHER:1
  FISHERINV:1 FLOOR:2 GAMMADIST:4 GAMMAINV:3 CEILING:2 HYPGEOMDIST:4 LOGNORMDIST:3 LOGINV:3 NEGBINOMDIST:3 NORMDIST:4
  NORMSDIST:1 NORMINV:3 NORMSINV:1 STANDARDIZE:3 ODD:1 PERMUT:2 POISSON:3 TDIST:3 WEIBULL:4 SUMXMY2:2 SUMX2MY2:2
  SUMX2PY2:2 CHITEST:2 CORREL:2 COVAR:2 FORECAST:3 FTEST:2 INTERCEPT:2 PEARSON:2 RSQ:2 STEYX:2 SLOPE:2 TTEST:4 PROB
  DEVSQ GEOMEAN HARMEAN SUMSQ KURT SKEW ZTEST LARGE:2 SMALL:2 QUARTILE:2 PERCENTILE:2 PERCENTRANK MODE TRIMMEAN:2 TINV:2
  336 CONCATENATE POWER:2 342 RADIANS:1 DEGREES:1 SUBTOTAL SUMIF COUNTIF:2 COUNTBLANK:1 350 ISPMT:4 DATEDIF:3
  DATESTRING:1 NUMBERSTRING:2 ROMAN 358 GETPIVOTDATA HYPERLINK PHONETIC:1 AVERAGEA MAXA MINA STDEVPA VARPA STDEVA VARA
  BAHTTEXT:1 THAIDAYOFWEEK:1 THAIDIGIT:1 THAIMONTHOFYEAR:1 THAINUMSOUND:1 THAINUMSTRING:1 THAISTRINGLENGTH:1
  ISTHAIDIGIT:1 ROUNDBAHTDOWN:1 ROUNDBAHTUP:1 THAIYEAR:1 RTD`;
const FUNCTIONS = readFunctions(FUNCTION_LIST);

function readFunctions(list) {
  const functions = new Map();
  let number = 0;
  for (const word of list.trim().split(/\s+/)) {
    if (/^\d+$/.test(word)) {
      number = Number(word);
      continue;
    }
    const [name, count] = word.split(":");
    functions.set(number, { name, count: Number(count) });
    number++;
  }
  return functions;
}

const OPERATORS = {
  0x03: "+",
  0x04: "-",
  0x05: "*",
  0x06: "/",
  0x07: "^",
  0x08: "&",
  0x09: "<",
  0x0a: "<=",
  0x0b: "=",
  0x0c: ">=",
  0x0d: ">",
  0x0e: "<>",
  0x0f: " ",
  0x10: ",",
  0x11: ":",
};
export const ERRORS = {
  0: "#NULL!",
  7: "#DIV/0!",
  15: "#VALUE!",
  23: "#REF!",
  29: "#NAME?",
  36: "#NUM!",
  42: "#N/A",
};
const MOST_ROWS = { 8: 65_536, 5: 16_384 };
const MOST_COLUMNS = 256;
// The number of a function that is not of Excel.
const OTHER_FUNCTION = 0xff;

// What to do for each kind of piece, with the formula that is being read.
const PIECES = {
  0x01: (formula) => formula.readElsewhere(),
  0x12: (formula) => formula.push(`+${formula.pop()}`),
  0x13: (formula) => formula.push(`-${formula.pop()}`),
  0x14: (formula) => formula.push(`${formula.pop()}%`),
  0x15: (formula) => formula.push(`(${formula.pop()})`),
  0x16: (formula) => formula.push(""),
  0x17: (formula) => formula.readText(),
  0x19: (formula) => formula.readHint(),
  0x1c: (formula) => formula.push(ERRORS[formula.pieces.uint8()] ?? "#?"),
  0x1d: (formula) => formula.push(formula.pieces.uint8() ? "TRUE" : "FALSE"),
  0x1e: (formula) => formula.push(String(formula.pieces.uint16())),
  0x1f: (formula) => formula.push(showNumber(formula.pieces.double())),
  0x20: (formula) => formula.readArray(),
  0x21: (formula) => formula.readFunction(),
  0x22: (formula) => formula.readLongFunction(),
  0x23: (formula) => formula.readName(),
  0x24: (formula) => formula.push(formula.readCell(false)),
  0x25: (formula) => formula.push(formula.readArea(false)),
  0x26: (formula) => formula.skipSavedAreas(),
  0x27: (formula) => formula.skip(6),
  0x28: (formula) => formula.skip(6),
  0x29: (formula) => formula.skip(2),
  0x2a: (formula) => formula.readLostCell(""),
  0x2b: (formula) => formula.readLostArea(""),
  0x2c: (formula) => formula.push(formula.readCell(true)),
  0x2d: (formula) => formula.push(formula.readArea(true)),
  0x2e: (formula) => formula.skip(2),
  0x2f: (formula) => formula.skip(2),
  0x39: (formula) => formula.readNameElsewhere(),
  0x3a: (formula) => formula.push(`${formula.readSheet()}!${formula.readCell(false)}`),
  0x3b: (formula) => formula.push(`${formula.readSheet()}!${formula.readArea(false)}`),
  0x3c: (formula) => formula.readLostCell(`${formula.readSheet()}!`),
  0x3d: (formula) => formula.readLostArea(`${formula.readSheet()}!`),
};

// `book` has `version`, which is 8 for Excel 97 and later and 5 before, `readText(bytes, at, count)`, which gives
// { text, end }, and `nameOf` and `sheetOf`, which say what a number is. `base` is the cell of the formula, for the
// ones that several cells share. `elsewhere(row, column)` gives the text of a formula that is in another place.
export function showFormula(book, pieces, extra, { base = { row: 0, column: 0 }, elsewhere = () => "?" } = {}) {
  return new Formula(book, pieces, extra, base, elsewhere).show();
}

class Formula {
  #book;
  #isNew;
  #extra;
  #base;
  #elsewhere;
  // The values that wait for their operator or their function.
  #stack = [];

  constructor(book, pieces, extra, base, elsewhere) {
    this.#book = book;
    this.#isNew = book.version === 8;
    this.pieces = new ByteReader(pieces);
    this.#extra = new ByteReader(extra);
    this.#base = base;
    this.#elsewhere = elsewhere;
  }

  show() {
    while (this.pieces.at < this.pieces.bytes.length) this.#readPiece();
    if (this.#stack.length !== 1) throw damaged();
    return this.#stack[0];
  }

  #readPiece() {
    const code = this.pieces.uint8();
    // From 0x20, each one is there three times, for the kind of value that it gives.
    const kind = code < 0x20 ? code : (code & 0x1f) | 0x20;
    if (OPERATORS[kind]) {
      const [first, second] = this.#popMany(2);
      this.push(first + OPERATORS[kind] + second);
    } else if (Object.hasOwn(PIECES, kind)) PIECES[kind](this);
    else throw damaged();
  }

  push(text) {
    this.#stack.push(text);
  }

  pop() {
    if (this.#stack.length === 0) throw damaged();
    return this.#stack.pop();
  }

  #popMany(count) {
    if (count > this.#stack.length) throw damaged();
    return count === 0 ? [] : this.#stack.splice(-count);
  }

  skip(count) {
    this.pieces.at += count;
  }

  readElsewhere() {
    const row = this.pieces.uint16();
    const column = this.pieces.uint16();
    this.push(this.#elsewhere(row, column));
    this.pieces.at = this.pieces.bytes.length;
  }

  readText() {
    const count = this.pieces.uint8();
    const { text, end } = this.#book.readText(this.pieces.bytes, this.pieces.at, count);
    this.pieces.at = end;
    this.push(quote(text));
  }

  // How to choose between several values is also in the pieces that follow. The rest are spaces and hints.
  readHint() {
    const kind = this.pieces.uint8();
    const data = this.pieces.uint16();
    if (kind & 0x04) this.skip((data + 1) * 2);
    else if (kind & 0x10) this.push(`SUM(${this.pop()})`);
  }

  readFunction() {
    const number = this.pieces.uint16();
    const { name, count } = FUNCTIONS.get(number) ?? {};
    if (!(count >= 0)) throw new Unreadable(`function ${number}`);
    this.push(`${name}(${this.#popMany(count).join(",")})`);
  }

  readLongFunction() {
    const count = this.pieces.uint8() & 0x7f;
    const number = this.pieces.uint16();
    const values = this.#popMany(count);
    // The name of a function that is not of Excel is the first value.
    const name = number === OTHER_FUNCTION ? values.shift() : functionName(number);
    this.push(`${name}(${values.join(",")})`);
  }

  readName() {
    this.push(this.#book.nameOf(this.pieces.uint16()));
    this.skip(this.#isNew ? 2 : 12);
  }

  readNameElsewhere() {
    const { bytes, at } = this.pieces;
    if (this.#isNew) {
      this.push(this.#book.nameOf(bytes.readUInt16LE(at + 2), bytes.readUInt16LE(at)));
      this.skip(6);
    } else {
      this.push(this.#book.nameOf(bytes.readUInt16LE(at + 10), bytes.readInt16LE(at)));
      this.skip(24);
    }
  }

  readSheet() {
    if (this.#isNew) return this.#book.sheetOf(this.pieces.uint16());
    const { bytes, at } = this.pieces;
    this.skip(14);
    return this.#book.sheetOf(bytes.readInt16LE(at), bytes.readInt16LE(at + 10), bytes.readInt16LE(at + 12));
  }

  readCell(isRelative) {
    const row = this.pieces.uint16();
    const place = this.#placeOf(row, this.#readColumn(), isRelative);
    return showColumn(place) + showRow(place);
  }

  readArea(isRelative) {
    const top = this.pieces.uint16();
    const bottom = this.pieces.uint16();
    const from = this.#placeOf(top, this.#readColumn(), isRelative);
    const to = this.#placeOf(bottom, this.#readColumn(), isRelative);
    if (from.column === 0 && to.column === MOST_COLUMNS - 1) return `${showRow(from)}:${showRow(to)}`;
    if (from.row === 0 && to.row === this.#mostRows - 1) return `${showColumn(from)}:${showColumn(to)}`;
    return `${showColumn(from)}${showRow(from)}:${showColumn(to)}${showRow(to)}`;
  }

  // The ones that pointed to something that is not there any more.
  readLostCell(sheet) {
    this.skip(this.#isNew ? 4 : 3);
    this.push(`${sheet}#REF!`);
  }

  readLostArea(sheet) {
    this.skip(this.#isNew ? 8 : 6);
    this.push(`${sheet}#REF!`);
  }

  get #mostRows() {
    return MOST_ROWS[this.#book.version];
  }

  #readColumn() {
    return this.#isNew ? this.pieces.uint16() : this.pieces.uint8();
  }

  // In shared formulas and names, the position is the distance from the cell.
  #placeOf(row, column, isRelative) {
    // Two bits say if the row and the column move with the cell. The new version has them with the column.
    const flags = this.#isNew ? column : row;
    const isFreeRow = (flags & 0x8000) !== 0;
    const isFreeColumn = (flags & 0x4000) !== 0;
    let shownRow = this.#isNew ? row : row & 0x3fff;
    let shownColumn = column & 0xff;
    if (isRelative && isFreeRow) shownRow = (shownRow + this.#base.row) % this.#mostRows;
    if (isRelative && isFreeColumn) shownColumn = (shownColumn + this.#base.column) % MOST_COLUMNS;
    return {
      row: shownRow,
      column: shownColumn,
      rowMark: isFreeRow ? "" : "$",
      columnMark: isFreeColumn ? "" : "$",
    };
  }

  // The values of an array are after all the pieces.
  readArray() {
    this.skip(7);
    const [columns, rows] = this.#readArraySize();
    const lines = [];
    for (let row = 0; row < rows; row++) {
      const values = [];
      for (let column = 0; column < columns; column++) values.push(this.#readArrayValue());
      lines.push(values.join(","));
    }
    this.push(`{${lines.join(";")}}`);
  }

  #readArraySize() {
    const columns = this.#extra.uint8();
    const rows = this.#extra.uint16();
    return this.#isNew ? [columns + 1, rows + 1] : [columns || MOST_COLUMNS, rows];
  }

  #readArrayValue() {
    const type = this.#extra.uint8();
    if (type === 2) return this.#readArrayText();
    const { bytes, at } = this.#extra;
    this.#extra.at += 8;
    if (type === 1) return showNumber(bytes.readDoubleLE(at));
    if (type === 4) return bytes[at] ? "TRUE" : "FALSE";
    if (type === 16) return ERRORS[bytes[at]] ?? "#?";
    return "";
  }

  #readArrayText() {
    const count = this.#isNew ? this.#extra.uint16() : this.#extra.uint8();
    const { text, end } = this.#book.readText(this.#extra.bytes, this.#extra.at, count);
    this.#extra.at = end;
    return quote(text);
  }

  skipSavedAreas() {
    const count = this.#extra.uint16();
    this.#extra.at += count * (this.#isNew ? 8 : 6);
    this.skip(6);
  }
}

function functionName(number) {
  const isCommand = (number & 0x8000) !== 0;
  if (isCommand) return `COMMAND${number & 0x7fff}`;
  return FUNCTIONS.get(number)?.name ?? `FUNCTION${number}`;
}

const showRow = ({ row, rowMark }) => `${rowMark}${row + 1}`;
const showColumn = ({ column, columnMark }) => `${columnMark}${columnName(column + 1)}`;
// Excel only shows 15 digits.
const showNumber = (value) => String(Number(value.toPrecision(15))).toUpperCase();
const quote = (text) => `"${text.replaceAll('"', '""')}"`;
const damaged = () => new Unreadable("a formula is damaged");
