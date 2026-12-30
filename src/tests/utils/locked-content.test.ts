import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildPreviewHtml,
  countWords,
  PREVIEW_MAX_WORDS,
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

describe("PREVIEW_MAX_WORDS", () => {
  it("is 50", () => {
    assert.equal(PREVIEW_MAX_WORDS, 50);
  });
});

describe("buildPreviewHtml", () => {
  for (const [total, expected] of [
    [20, 20],
    [50, 50],
    [51, 50],
    [100, 50],
    [600, 50],
  ] as const) {
    it(`a ${total}-word article gets a ${expected}-word preview`, () => {
      const preview = buildPreviewHtml(oneWordParagraphs(total));
      assert.equal(countWords(preview), expected);
      assert.equal(preview, oneWordParagraphs(expected));
    });
  }

  it("cuts at whole blocks and never goes over the limit", () => {
    // 550 words: the limit is 50. 30 + 15 fits; adding the next 15-word
    // paragraph would make 60, so it stops at 45.
    const html =
      `<p>${words(30, "a")}</p><p>${words(15, "b")}</p>` +
      `<p>${words(15, "c")}</p><p>${words(490, "d")}</p>`;
    assert.equal(countWords(html), 550);
    assert.equal(buildPreviewHtml(html), `<p>${words(30, "a")}</p><p>${words(15, "b")}</p>`);
  });

  it("works the same for a Nepali article", () => {
    // 10 paragraphs of 4 six-word sentences: 240 words, so the limit is 50.
    // Two paragraphs (48 words) fit; a third would make 72.
    const html = Array.from({ length: 10 }, () => nepaliParagraph(4)).join("");
    assert.equal(countWords(html), 240);
    const preview = buildPreviewHtml(html);
    assert.equal(preview, nepaliParagraph(4).repeat(2));
    assert.equal(countWords(preview), 48);
  });

  it("cuts an over-long Nepali first block to the limit", () => {
    // One paragraph of 102 words: the limit is 50, so the block is cut to its
    // first 50 words (eight sentences, then the first two words of the ninth).
    const html = nepaliParagraph(17);
    assert.equal(countWords(html), 102);
    const preview = buildPreviewHtml(html);
    assert.equal(countWords(preview), 50);
    assert.ok(preview.startsWith("<p>नेपाल एक सुन्दर हिमाली देश हो । नेपाल"));
    assert.ok(preview.endsWith("…</p>"));
  });

  it("takes whole blocks up to 50 words", () => {
    const html = `<p>${words(30)}</p><p>${words(15)}</p><p>${words(15)}</p>${`<p>${words(100)}</p>`.repeat(10)}`;
    assert.equal(buildPreviewHtml(html), `<p>${words(30)}</p><p>${words(15)}</p>`);
  });

  it("shows a short article whole when it is 50 words or fewer", () => {
    const html = `<p>${words(20)}</p><p>${words(20)}</p>`;
    assert.equal(buildPreviewHtml(html), html);
  });

  it("cuts an over-long first block to plain text inside a <p>", () => {
    const html = `<p><em>${words(400, "a")}</em></p><p>${words(400, "b")}</p>`;
    const preview = buildPreviewHtml(html);
    assert.equal(preview, `<p>${words(50, "a")}…</p>`);
  });

  it("escapes text it re-wraps", () => {
    const html = `<p>${words(10)} &lt;script&gt; ${words(400)}</p>${"<p>x</p>".repeat(1000)}`;
    assert.ok(!buildPreviewHtml(html).includes("<script>"));
  });

  it("leaves out file links", () => {
    // 20 + 20 words fit in the 50-word limit; the file link between them is
    // skipped, not counted, and does not end the preview.
    const html =
      `<p>${words(20)}</p>` +
      '<p class="pdf-link-block"><a href="/files/v1/guide.pdf">Guide</a></p>' +
      `<p>${words(20)}</p>` +
      `<p>${words(500)}</p>`;
    const preview = buildPreviewHtml(html);
    assert.ok(!preview.includes("guide.pdf"));
    assert.equal(preview, `<p>${words(20)}</p><p>${words(20)}</p>`);
  });

  it("returns nothing for an empty article", () => {
    assert.equal(buildPreviewHtml(""), "");
  });
});
