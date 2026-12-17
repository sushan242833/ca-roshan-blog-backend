import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { isUuid } from "@utils/uuid";

describe("isUuid", () => {
  it("accepts v4 and other RFC 4122 versions, in either case", () => {
    assert.equal(isUuid(randomUUID()), true);
    assert.equal(isUuid(randomUUID().toUpperCase()), true);
    assert.equal(isUuid("6ba7b810-9dad-11d1-80b4-00c04fd430c8"), true); // v1
  });

  it("rejects malformed values and non-strings", () => {
    for (const value of [
      "",
      "not-a-uuid",
      "6ba7b810-9dad-61d1-80b4-00c04fd430c8", // version 6
      "6ba7b810-9dad-11d1-c0b4-00c04fd430c8", // wrong variant
      ` ${randomUUID()}`,
      null,
      undefined,
      42,
    ]) {
      assert.equal(isUuid(value), false, String(value));
    }
  });
});
