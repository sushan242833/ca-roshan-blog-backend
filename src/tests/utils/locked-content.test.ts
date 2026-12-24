import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildPreviewHtml,
  countWords,
  previewWordLimit,
  splitTopLevelBlocks,
} from "@utils/locked-content";

const words = (count: number, word = "w") =>
  Array.from({ length: count }, () => word).join(" ");

// One word per paragraph, each different: the preview is then exactly the
// first `limit` paragraphs, so its length shows the limit itself.
const oneWordParagraphs = (count: number, from = 0) =>
  Array.from({ length: count }, (_, i) => `<p>w${from + i + 1}</p>`).join("");

// Six Nepali words; the danda is punctuation, not a word.
const NEPALI_SENTENCE = "नेपाल एक सुन्दर हिमाली देश हो ।";
const nepaliParagraph = (sentences: number) =>
  `<p>${Array.from({ length: sentences }, () => NEPALI_SENTENCE).join(" ")}</p>`;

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

describe("countWords", () => {
  it("counts visible words only, never tags or attributes", () => {
    assert.equal(
      countWords('<p class="lead">One <a href="https://example.com/a-b-c">two</a> three</p>'),
      3,
    );
  });

  it("counts Nepali words and skips lone punctuation such as the danda", () => {
    assert.equal(countWords(`<p>${NEPALI_SENTENCE}</p>`), 6);
    assert.equal(countWords("<p>पहिलो वाक्य । दोस्रो — वाक्य …</p>"), 4);
  });

  it("decodes numeric entities before counting", () => {
    // नेपाल written as character references is one word.
    assert.equal(countWords("<p>&#2344;&#2375;&#x92A;&#x93E;&#2354; hello</p>"), 2);
  });
});

describe("previewWordLimit", () => {
  it("is 25% rounded down under 500 words, and 150 from 500 words", () => {
    assert.equal(previewWordLimit(0), 0);
    assert.equal(previewWordLimit(3), 0);
    assert.equal(previewWordLimit(100), 25);
    assert.equal(previewWordLimit(499), 124);
    assert.equal(previewWordLimit(500), 150);
    assert.equal(previewWordLimit(550), 150);
    assert.equal(previewWordLimit(600), 150);
    assert.equal(previewWordLimit(5000), 150);
  });
});

describe("buildPreviewHtml", () => {
  for (const [total, expected] of [
    [100, 25],
    [499, 124],
    [500, 150],
    [550, 150],
    [600, 150],
  ] as const) {
    it(`a ${total}-word article gets a ${expected}-word preview`, () => {
      const preview = buildPreviewHtml(oneWordParagraphs(total));
      assert.equal(countWords(preview), expected);
      assert.equal(preview, oneWordParagraphs(expected));
    });
  }

  it("cuts at whole blocks and never goes over the limit", () => {
    // 550 words: the limit is 150 (more than 25%). 100 + 45 fits; adding the
    // next 45-word paragraph would make 190, so it stops at 145.
    const html =
      `<p>${words(100, "a")}</p><p>${words(45, "b")}</p>` +
      `<p>${words(45, "c")}</p><p>${words(360, "d")}</p>`;
    assert.equal(countWords(html), 550);
    assert.equal(buildPreviewHtml(html), `<p>${words(100, "a")}</p><p>${words(45, "b")}</p>`);
  });

  it("a 499-word article stays under 25%, a 500-word one gets 150", () => {
    const blocks = (total: number) =>
      `<p>${words(120, "a")}</p><p>${words(30, "b")}</p><p>${words(total - 150, "c")}</p>`;
    // 499 words: the limit is 124, so the first block (120) fits and the
    // second would make 150. 500 words: the limit is 150, so both fit.
    assert.equal(buildPreviewHtml(blocks(499)), `<p>${words(120, "a")}</p>`);
    assert.equal(buildPreviewHtml(blocks(500)), `<p>${words(120, "a")}</p><p>${words(30, "b")}</p>`);
  });

  it("works the same for a Nepali article", () => {
    // 10 paragraphs of 10 six-word sentences: 600 words, so the limit is 150.
    // Two paragraphs (120 words) fit; a third would make 180.
    const html = Array.from({ length: 10 }, () => nepaliParagraph(10)).join("");
    assert.equal(countWords(html), 600);
    const preview = buildPreviewHtml(html);
    assert.equal(preview, nepaliParagraph(10).repeat(2));
    assert.equal(countWords(preview), 120);
  });

  it("cuts an over-long Nepali first block to the limit", () => {
    // One paragraph of 102 words: the limit is 25, so the block is cut to its
    // first 25 words (four sentences, then the first word of the fifth).
    const html = nepaliParagraph(17);
    assert.equal(countWords(html), 102);
    const preview = buildPreviewHtml(html);
    assert.equal(countWords(preview), 25);
    assert.ok(preview.startsWith("<p>नेपाल एक सुन्दर हिमाली देश हो । नेपाल"));
    assert.ok(preview.endsWith("…</p>"));
  });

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
