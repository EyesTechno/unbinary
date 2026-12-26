import { Unreadable } from "./limits.js";
import { columnName } from "./sheet.js";

// Old Excel files have their formulas in pieces and backwards: "1 2 +" and not "1+2". This puts them together.

// The functions by their number. A number in the list says where the next ones go on, and ":2" how many values one always
// has. The others say it in each formula.
const FUNCTIONS = new Map();
{
  const list = `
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
  let number = 0;
  for (const word of list.trim().split(/\s+/)) {
    if (/^\d+$/.test(word)) number = Number(word);
    else {
      const [name, count] = word.split(":");
      FUNCTIONS.set(number++, { name, count: Number(count) });
    }
  }
}

const OPERATORS = { 3: "+", 4: "-", 5: "*", 6: "/", 7: "^", 8: "&", 9: "<", 10: "<=", 11: "=", 12: ">=", 13: ">", 14: "<>", 15: " ", 16: ",", 17: ":" };
export const ERRORS = { 0: "#NULL!", 7: "#DIV/0!", 15: "#VALUE!", 23: "#REF!", 29: "#NAME?", 36: "#NUM!", 42: "#N/A" };
const MOST_ROWS = { 8: 65_536, 5: 16_384 };

// `book` has `version`, which is 8 for Excel 97 and later and 5 before, `readText(bytes, at, count)`, which gives
// { text, end }, and `nameOf` and `sheetOf`, which say what a number is. `base` is the cell of the formula, for the ones
// that several cells share. `elsewhere(row, column)` gives the text of a formula that is in another place.
export function showFormula(book, pieces, extra, { base = { row: 0, column: 0 }, elsewhere = () => "?" } = {}) {
  const stack = [];
  const isNew = book.version === 8;
  let at = 0;
  let extraAt = 0;
  const pop = () => {
    if (stack.length === 0) throw damaged();
    return stack.pop();
  };
  const popMany = (count) => {
    if (count > stack.length) throw damaged();
    return count === 0 ? [] : stack.splice(-count);
  };
  const u8 = () => pieces.readUInt8(at++);
  const u16 = () => pieces.readUInt16LE((at += 2) - 2);

  // In shared formulas and names, the position is the distance from the cell.
  const position = (row, column, isRelative) => {
    const [rowFlags, value] = isNew ? [column, row] : [row, row & 0x3fff];
    const [freeRow, freeColumn] = [rowFlags & 0x8000, rowFlags & 0x4000];
    let [shownRow, shownColumn] = [value, column & 0xff];
    if (isRelative && freeRow) shownRow = (shownRow + base.row) % MOST_ROWS[book.version];
    if (isRelative && freeColumn) shownColumn = (shownColumn + base.column) % 256;
    return { row: shownRow, column: shownColumn, rowMark: freeRow ? "" : "$", columnMark: freeColumn ? "" : "$" };
  };
  const showRow = ({ row, rowMark }) => `${rowMark}${row + 1}`;
  const showColumn = ({ column, columnMark }) => `${columnMark}${columnName(column + 1)}`;
  const cell = (isRelative) => {
    const row = u16();
    const place = position(row, isNew ? u16() : u8(), isRelative);
    return showColumn(place) + showRow(place);
  };
  const area = (isRelative) => {
    const [top, bottom] = [u16(), u16()];
    const read = isNew ? u16 : u8;
    const [from, to] = [read(), read()].map((column, index) => position(index ? bottom : top, column, isRelative));
    if (from.column === 0 && to.column === 255) return `${showRow(from)}:${showRow(to)}`;
    if (from.row === 0 && to.row === MOST_ROWS[book.version] - 1) return `${showColumn(from)}:${showColumn(to)}`;
    return `${showColumn(from)}${showRow(from)}:${showColumn(to)}${showRow(to)}`;
  };
  const sheet = () => {
    if (isNew) return book.sheetOf(u16());
    const start = at;
    at += 14;
    return book.sheetOf(pieces.readInt16LE(start), pieces.readInt16LE(start + 10), pieces.readInt16LE(start + 12));
  };

  const array = () => {
    const [columns, rows] = isNew
      ? [extra.readUInt8(extraAt) + 1, extra.readUInt16LE(extraAt + 1) + 1]
      : [extra.readUInt8(extraAt) || 256, extra.readUInt16LE(extraAt + 1)];
    extraAt += 3;
    const lines = [];
    for (let row = 0; row < rows; row++) {
      const values = [];
      for (let column = 0; column < columns; column++) values.push(arrayValue());
      lines.push(values.join(","));
    }
    return `{${lines.join(";")}}`;
  };
  const arrayValue = () => {
    const type = extra.readUInt8(extraAt++);
    if (type === 2) {
      const count = isNew ? extra.readUInt16LE(extraAt) : extra.readUInt8(extraAt);
      const { text, end } = book.readText(extra, extraAt + (isNew ? 2 : 1), count);
      extraAt = end;
      return quote(text);
    }
    extraAt += 8;
    if (type === 1) return showNumber(extra.readDoubleLE(extraAt - 8));
    if (type === 4) return extra[extraAt - 8] ? "TRUE" : "FALSE";
    if (type === 16) return ERRORS[extra[extraAt - 8]] ?? "#?";
    return "";
  };

  const read = {
    0x01: () => {
      const [row, column] = [u16(), u16()];
      stack.push(elsewhere(row, column));
      at = pieces.length;
    },
    0x12: () => stack.push(`+${pop()}`),
    0x13: () => stack.push(`-${pop()}`),
    0x14: () => stack.push(`${pop()}%`),
    0x15: () => stack.push(`(${pop()})`),
    0x16: () => stack.push(""),
    0x17: () => {
      const { text, end } = book.readText(pieces, at + 1, u8());
      at = end;
      stack.push(quote(text));
    },
    0x19: () => {
      const [kind, data] = [u8(), u16()];
      // How to choose between several values is also in the pieces that follow. The rest are spaces and hints.
      if (kind & 0x04) at += (data + 1) * 2;
      else if (kind & 0x10) stack.push(`SUM(${pop()})`);
    },
    0x1c: () => stack.push(ERRORS[u8()] ?? "#?"),
    0x1d: () => stack.push(u8() ? "TRUE" : "FALSE"),
    0x1e: () => stack.push(String(u16())),
    0x1f: () => stack.push(showNumber(pieces.readDoubleLE((at += 8) - 8))),
    0x20: () => {
      at += 7;
      stack.push(array());
    },
    0x21: () => {
      const number = u16();
      const { name, count } = FUNCTIONS.get(number) ?? {};
      if (!(count >= 0)) throw new Unreadable(`function ${number}`);
      stack.push(`${name}(${popMany(count).join(",")})`);
    },
    0x22: () => {
      const count = u8() & 0x7f;
      const number = u16();
      const values = popMany(count);
      // The name of a function that is not of Excel is the first value.
      if (number === 0xff) stack.push(`${values.shift()}(${values.join(",")})`);
      else {
        const isCommand = number & 0x8000;
        const name = isCommand ? `COMMAND${number & 0x7fff}` : (FUNCTIONS.get(number)?.name ?? `FUNCTION${number}`);
        stack.push(`${name}(${values.join(",")})`);
      }
    },
    0x23: () => {
      stack.push(book.nameOf(u16()));
      at += isNew ? 2 : 12;
    },
    0x24: () => stack.push(cell(false)),
    0x25: () => stack.push(area(false)),
    0x26: () => {
      const count = extra.readUInt16LE(extraAt);
      extraAt += 2 + count * (isNew ? 8 : 6);
      at += 6;
    },
    0x27: () => (at += 6),
    0x28: () => (at += 6),
    0x29: () => (at += 2),
    0x2a: () => {
      at += isNew ? 4 : 3;
      stack.push("#REF!");
    },
    0x2b: () => {
      at += isNew ? 8 : 6;
      stack.push("#REF!");
    },
    0x2c: () => stack.push(cell(true)),
    0x2d: () => stack.push(area(true)),
    0x2e: () => (at += 2),
    0x2f: () => (at += 2),
    0x39: () => {
      if (isNew) {
        stack.push(book.nameOf(pieces.readUInt16LE(at + 2), pieces.readUInt16LE(at)));
        at += 6;
      } else {
        stack.push(book.nameOf(pieces.readUInt16LE(at + 10), pieces.readInt16LE(at)));
        at += 24;
      }
    },
    0x3a: () => stack.push(`${sheet()}!${cell(false)}`),
    0x3b: () => stack.push(`${sheet()}!${area(false)}`),
    0x3c: () => {
      stack.push(`${sheet()}!#REF!`);
      at += isNew ? 4 : 3;
    },
    0x3d: () => {
      stack.push(`${sheet()}!#REF!`);
      at += isNew ? 8 : 6;
    },
  };

  while (at < pieces.length) {
    const code = u8();
    // From 0x20, each one is there three times, for the kind of value that it gives.
    const kind = code < 0x20 ? code : (code & 0x1f) | 0x20;
    if (OPERATORS[kind]) {
      const [first, second] = popMany(2);
      if (second === undefined) throw damaged();
      stack.push(first + OPERATORS[kind] + second);
    } else if (Object.hasOwn(read, kind)) read[kind]();
    else throw damaged();
  }
  if (stack.length !== 1) throw damaged();
  return stack[0];
}

// Excel only shows 15 digits.
const showNumber = (value) => String(Number(value.toPrecision(15))).toUpperCase();
const quote = (text) => `"${text.replaceAll('"', '""')}"`;
const damaged = () => new Unreadable("a formula is damaged");
