import { env } from "@config/env";

// "Requires login" posts: what a public response may carry. The lock is
// enforced here, on the server, so the full text never reaches a public
// response, the page source or a cached page. Signed-in readers get the full
// text from the /api/v1/reader routes instead.

// The most words a public preview may show, whatever the article's length.
export const PREVIEW_MAX_WORDS = 50;

/** Whether a post's locked parts must be withheld from public responses. */
export function isLocked(post: { requiresLogin?: boolean | null }): boolean {
  return env.FEATURE_FLAG_READER_LOGIN && post.requiresLogin === true;
}

// Elements that never have a closing tag, so they do not change the depth.
const VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

const TAG_RE = /<(\/?)([a-zA-Z][\w-]*)\b[^>]*?(\/?)>/g;

/**
 * Splits HTML into its top-level blocks (<p>, <h2>, <ul>, <table>, <div>...),
 * each one complete with its closing tag. Stored content has been through
 * sanitize-html, which re-serialises it with every element closed, so depth
 * counting over the tags is enough. Loose top-level text becomes its own
 * block. Unbalanced trailing markup is kept as a final block.
 */
export function splitTopLevelBlocks(html: string): string[] {
  const blocks: string[] = [];
  let depth = 0;
  let blockStart = 0;
  TAG_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = TAG_RE.exec(html)) !== null) {
    const [, closing, rawName, selfClosing] = match;
    const name = rawName.toLowerCase();

    if (depth === 0 && match.index > blockStart) {
      const text = html.slice(blockStart, match.index);
      if (text.trim()) blocks.push(text);
      blockStart = match.index;
    }

    if (closing) {
      depth = Math.max(0, depth - 1);
    } else if (!selfClosing && !VOID_ELEMENTS.has(name)) {
      depth += 1;
    }

    if (depth === 0) {
      blocks.push(html.slice(blockStart, TAG_RE.lastIndex));
      blockStart = TAG_RE.lastIndex;
    }
  }

  const rest = html.slice(blockStart);
  if (rest.trim()) blocks.push(rest);
  return blocks;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) =>
      fromCodePoint(parseInt(code, 16)),
    )
    .replace(/&amp;/g, "&");
}

function fromCodePoint(code: number): string {
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// The visible text, split at whitespace. Tags are dropped, never counted.
function plainTokens(html: string): string[] {
  return decodeEntities(html.replace(/<[^>]*>/g, " "))
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

// A word has at least one letter or digit, in any script. Devanagari words
// are letters plus vowel signs, so Nepali counts the same way as English. A
// lone mark such as "।" (often written "छ ।"), "-" or "…" is not a word.
const WORD_RE = /[\p{L}\p{N}]/u;

function isWord(token: string): boolean {
  return WORD_RE.test(token);
}

export function countWords(html: string): number {
  return plainTokens(html).filter(isWord).length;
}

// The visible text up to and including the limit-th word.
function firstWords(html: string, limit: number): string {
  const kept: string[] = [];
  let count = 0;
  for (const token of plainTokens(html)) {
    if (isWord(token)) {
      if (count === limit) break;
      count += 1;
    }
    kept.push(token);
  }
  return kept.join(" ");
}

// A block that links to a file (the editor's PDF link block, or any link to a
// PDF or the /files/ proxy) is never part of a preview: file links are locked
// content too.
function linksToFile(block: string): boolean {
  return /pdf-link-block|\.pdf\b|\/files\//i.test(block);
}

/**
 * The public preview of a locked article: whole top-level blocks from the
 * start, up to PREVIEW_MAX_WORDS (50) words, so the HTML stays valid. File links are skipped. When even the first block
 * is longer than the limit, the preview is that block's text cut to the limit
 * in a <p>, which loses its formatting but never shows too much.
 */
export function buildPreviewHtml(html: string): string {
  const limit = PREVIEW_MAX_WORDS;

  const kept: string[] = [];
  let used = 0;

  for (const block of splitTopLevelBlocks(html)) {
    if (linksToFile(block)) continue;
    const words = countWords(block);
    if (used + words > limit) {
      if (kept.length === 0) {
        const cut = firstWords(block, limit);
        return cut ? `<p>${escapeHtml(cut)}…</p>` : "";
      }
      break;
    }
    kept.push(block);
    used += words;
  }

  return kept.join("");
}
