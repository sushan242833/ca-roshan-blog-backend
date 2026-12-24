import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildPreviewHtml,
  countWords,
  splitTopLevelBlocks,
} from "@utils/locked-content";

const words = (count: number, word = "w") =>
  Array.from({ length: count }, () => word).join(" ");

describe("splitTopLevelBlocks", () => {
  it("splits at top-level elements and keeps nested markup whole", () => {
    const html =
      '<p>One <strong>two</strong></p><ul><li><p>a</p></li><li>b</li></ul>' +
      '<div class="table-scroll"><table><tr><td>x<br>y</td></tr></table></div>' +
      '<p><img src="a.png" alt=""></p>';
    assert.deepEqual(splitTopLevelBlocks(html), [
      "<p>One <strong>two</strong></p>",
      "<ul><li><p>a</p></li><li>b</li></ul>",
      '<div class="table-scroll"><table><tr><td>x<br>y</td></tr></table></div>',
      '<p><img src="a.png" alt=""></p>',
    ]);
  });

  it("keeps loose top-level text as its own block", () => {
    assert.deepEqual(splitTopLevelBlocks("intro <p>para</p> outro"), [
      "intro ",
      "<p>para</p>",
      " outro",
    ]);
  });
});

describe("buildPreviewHtml", () => {
  it("takes whole blocks up to 150 words", () => {
    const html = `<p>${words(100)}</p><p>${words(40)}</p><p>${words(40)}</p>${`<p>${words(100)}</p>`.repeat(10)}`;
    assert.equal(buildPreviewHtml(html), `<p>${words(100)}</p><p>${words(40)}</p>`);
  });

  it("never shows more than 25% of a short article", () => {
    const html = `<p>${words(20)}</p><p>${words(20)}</p><p>${words(60)}</p>`;
    // 100 words: the limit is 25, so only the first paragraph fits.
    const preview = buildPreviewHtml(html);
    assert.equal(preview, `<p>${words(20)}</p>`);
    assert.ok(countWords(preview) <= 25);
  });

  it("cuts an over-long first block to plain text inside a <p>", () => {
    const html = `<p><em>${words(400, "a")}</em></p><p>${words(400, "b")}</p>`;
    const preview = buildPreviewHtml(html);
    assert.equal(preview, `<p>${words(150, "a")}…</p>`);
  });

  it("escapes text it re-wraps", () => {
    const html = `<p>${words(10)} &lt;script&gt; ${words(400)}</p>${"<p>x</p>".repeat(1000)}`;
    assert.ok(!buildPreviewHtml(html).includes("<script>"));
  });

  it("leaves out file links", () => {
    const html =
      `<p>${words(30)}</p>` +
      '<p class="pdf-link-block"><a href="/files/v1/guide.pdf">Guide</a></p>' +
      `<p>${words(30)}</p>` +
      `<p>${words(500)}</p>`;
    const preview = buildPreviewHtml(html);
    assert.ok(!preview.includes("guide.pdf"));
    assert.equal(preview, `<p>${words(30)}</p><p>${words(30)}</p>`);
  });

  it("returns nothing for an article too short to preview", () => {
    assert.equal(buildPreviewHtml("<p>one two three</p>"), "");
    assert.equal(buildPreviewHtml(""), "");
  });
});
