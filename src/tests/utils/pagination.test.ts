import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { paginate, paginationMeta } from "@utils/pagination";

describe("pagination helpers", () => {
  it("paginationMeta serialises in API key order", () => {
    assert.equal(
      JSON.stringify(paginationMeta(2, 10, 25)),
      '{"page":2,"limit":10,"total":25,"totalPages":3}',
    );
  });

  it("an empty list has zero pages", () => {
    assert.deepEqual(paginationMeta(1, 20, 0), { page: 1, limit: 20, total: 0, totalPages: 0 });
  });

  it("paginate wraps items before the pagination block", () => {
    assert.equal(
      JSON.stringify(paginate(["a"], 1, 1, 10)),
      '{"items":["a"],"pagination":{"page":1,"limit":10,"total":1,"totalPages":1}}',
    );
  });
});
