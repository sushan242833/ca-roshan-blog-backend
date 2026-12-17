import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ValidationError } from "@errors/http-error";
import { getPositiveIntegerQuery, getQueryString } from "@utils/query-params";

function req(query: Record<string, string | string[]>) {
  return { query };
}

describe("getQueryString", () => {
  it("returns a string, the first of an array, or undefined", () => {
    assert.equal(getQueryString("a"), "a");
    assert.equal(getQueryString(["a", "b"]), "a");
    assert.equal(getQueryString(undefined), undefined);
  });
});

describe("getPositiveIntegerQuery", () => {
  it("uses the fallback when absent, and does not clamp it", () => {
    assert.equal(getPositiveIntegerQuery(req({}), "limit", 500, { max: 100 }), 500);
  });

  it("parses and clamps to max", () => {
    assert.equal(getPositiveIntegerQuery(req({ page: "3" }), "page", 1), 3);
    assert.equal(getPositiveIntegerQuery(req({ limit: "250" }), "limit", 20, { max: 100 }), 100);
  });

  it("rejects zero, negatives, decimals and text", () => {
    for (const value of ["0", "-1", "1.5", "abc"]) {
      assert.throws(() => getPositiveIntegerQuery(req({ page: value }), "page", 1), ValidationError);
    }
  });

  it("rejects a blank value by default", () => {
    assert.throws(() => getPositiveIntegerQuery(req({ page: "" }), "page", 1), ValidationError);
  });

  it("treats a blank value as absent with blankIsAbsent", () => {
    const options = { blankIsAbsent: true };
    assert.equal(getPositiveIntegerQuery(req({ page: "" }), "page", 1, options), 1);
    assert.equal(getPositiveIntegerQuery(req({ page: "  " }), "page", 1, options), 1);
  });
});
