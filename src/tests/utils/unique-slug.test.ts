import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { uniqueSlug } from "@utils/unique-slug";

function takenSet(...slugs: string[]) {
  const taken = new Set(slugs);
  const asked: string[] = [];
  const isTaken = async (slug: string) => {
    asked.push(slug);
    return taken.has(slug);
  };
  return { isTaken, asked };
}

describe("uniqueSlug", () => {
  it("returns the base when it is free", async () => {
    const { isTaken, asked } = takenSet();
    assert.equal(await uniqueSlug("tax", isTaken), "tax");
    assert.deepEqual(asked, ["tax"]);
  });

  it("starts at -2 by default (posts, notices, authorities)", async () => {
    const { isTaken, asked } = takenSet("tax", "tax-2");
    assert.equal(await uniqueSlug("tax", isTaken), "tax-3");
    assert.deepEqual(asked, ["tax", "tax-2", "tax-3"]);
  });

  it("starts at -1 when asked (categories, tags)", async () => {
    const { isTaken, asked } = takenSet("tax", "tax-1");
    assert.equal(await uniqueSlug("tax", isTaken, 1), "tax-2");
    assert.deepEqual(asked, ["tax", "tax-1", "tax-2"]);
  });

  it("first duplicate gets the first suffix", async () => {
    assert.equal(await uniqueSlug("tax", takenSet("tax").isTaken, 1), "tax-1");
    assert.equal(await uniqueSlug("tax", takenSet("tax").isTaken), "tax-2");
  });
});
