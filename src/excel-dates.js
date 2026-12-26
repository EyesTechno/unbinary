// The formats that are not in the file, because every program knows them.
export const NUMBER_FORMATS = {
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  12: "# ?/?",
  13: "# ??/??",
  14: "mm-dd-yy",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "m/d/yy h:mm",
  37: "#,##0_);(#,##0)",
  38: "#,##0_);[Red](#,##0)",
  39: "#,##0.00_);(#,##0.00)",
  40: "#,##0.00_);[Red](#,##0.00)",
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mmss.0",
  48: "##0.0E+0",
  49: "@",
};

// "date" or "duration" if a number with this format is one.
export function dateKind(format) {
  // Only the part for positive numbers, without fixed text, colors and languages.
  const code = format.replace(/"[^"]*"|\\.|_.|\*./g, "").split(";")[0];
  if (/\[(h+|m+|s+)\]/i.test(code)) return "duration";
  return /[dmhys]/i.test(code.replace(/\[[^\]]*\]|General/gi, "")) ? "date" : undefined;
}

const DAY = 86_400;

export function showDate(number, kind, date1904) {
  // Excel shows these as "####", so the number is more useful.
  if (number < 0 || number >= 2_958_466) return undefined;
  const milliseconds = Math.round(number * DAY * 1000);
  const time = (total) => {
    const pad = (value) => String(value).padStart(2, "0");
    const seconds = Math.floor(total / 1000);
    const fraction = total % 1000 ? `.${String(total % 1000).padStart(3, "0")}` : "";
    return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}${fraction}`;
  };
  if (kind === "duration") return time(milliseconds);
  const days = Math.floor(milliseconds / (DAY * 1000));
  const rest = milliseconds % (DAY * 1000);
  if (days === 0 && !date1904) return time(rest);

  let date;
  // Excel counts a February 29 in 1900 that did not exist.
  if (days === 60 && !date1904) date = "1900-02-29";
  else {
    const start = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, days < 60 ? 31 : 30);
    date = new Date(start + days * DAY * 1000).toISOString().slice(0, 10);
  }
  return rest ? `${date} ${time(rest)}` : date;
}
