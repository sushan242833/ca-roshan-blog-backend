// CSV for spreadsheet programs (Excel first).
//
// - The file starts with a UTF-8 byte order mark, without which Excel reads
//   the bytes as a legacy code page and shows Nepali names as mojibake.
// - Every value is quoted, and quotes inside it are doubled, so commas,
//   quotes and line breaks in a value never split a cell.
// - A value starting with =, +, -, @, a tab or a carriage return gets a
//   leading apostrophe, so Excel shows it as text and never runs it as a
//   formula ("CSV injection"). Reader names come from Google profiles, which
//   their owners choose freely.

export const CSV_BOM = "\uFEFF";

const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: string | number | boolean | null | undefined): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** A complete CSV document: BOM, header row, data rows, CRLF line ends. */
export function toCsv(
  header: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | number | boolean | null | undefined>>,
): string {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(","));
  return `${CSV_BOM}${lines.join("\r\n")}\r\n`;
}

const NEPAL_TIME_ZONE = "Asia/Kathmandu";

const nepalDateTime = new Intl.DateTimeFormat("en-CA", {
  timeZone: NEPAL_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** "2026-12-24 15:24" in Nepal time (UTC+05:45, no daylight saving). */
export function formatNepalDateTime(value: Date | string | null | undefined): string {
  if (value === null || value === undefined) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = Object.fromEntries(
    nepalDateTime.formatToParts(date).map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}
