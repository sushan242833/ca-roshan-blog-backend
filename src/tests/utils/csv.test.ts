import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CSV_BOM, csvCell, formatNepalDateTime, toCsv } from "@utils/csv";

describe("csvCell", () => {
  it("quotes every value and doubles quotes inside it", () => {
    assert.equal(csvCell("plain"), '"plain"');
    assert.equal(csvCell('a "b", c'), '"a ""b"", c"');
    assert.equal(csvCell("line\nbreak"), '"line\nbreak"');
    assert.equal(csvCell(3), '"3"');
    assert.equal(csvCell(null), '""');
  });

  it("keeps Nepali text as it is", () => {
    assert.equal(csvCell("सीता थापा"), '"सीता थापा"');
  });

  it("puts an apostrophe before values Excel would run as a formula", () => {
    for (const value of ["=1+1", "+1", "-1", "@A1", "\tx", "\rx"]) {
      assert.equal(csvCell(value), `"'${value}"`);
    }
    assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
    // Only the first character matters.
    assert.equal(csvCell("a=b"), '"a=b"');
    assert.equal(csvCell("2026-01-01"), '"2026-01-01"');
  });
});

describe("toCsv", () => {
  it("starts with a BOM and ends every row with CRLF", () => {
    assert.equal(toCsv(["A", "B"], [["1", "2"]]), `${CSV_BOM}"A","B"\r\n"1","2"\r\n`);
  });
});

describe("formatNepalDateTime", () => {
  it("shows Nepal time, UTC+05:45", () => {
    assert.equal(formatNepalDateTime(new Date("2026-01-01T00:00:00Z")), "2026-01-01 05:45");
    assert.equal(formatNepalDateTime("2026-03-15T18:30:00Z"), "2026-03-16 00:15");
    assert.equal(formatNepalDateTime(null), "");
    assert.equal(formatNepalDateTime("not a date"), "");
  });
});
