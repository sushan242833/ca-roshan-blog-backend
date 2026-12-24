import { env } from "@config/env";

// "Requires login" posts: what a public response may carry. The lock is
// enforced here, on the server, so the full text never reaches a public
// response, the page source or a cached page. Signed-in readers get the full
// text from the /api/v1/reader routes instead.

// A preview is at most this many words, and never more than PREVIEW_MAX_SHARE
// of the article, whichever is smaller.
export const PREVIEW_MAX_WORDS = 150;
export const PREVIEW_MAX_SHARE = 0.25;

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
    .replace(/&amp;/g, "&");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function plainWords(html: string): string[] {
  return decodeEntities(html.replace(/<[^>]*>/g, " "))
    .split(/\s+/)
    .filter((word) => word.length > 0);
}

export function countWords(html: string): number {
  return plainWords(html).length;
}

// A block that links to a file (the editor's PDF link block, or any link to a
// PDF or the /files/ proxy) is never part of a preview: file links are locked
// content too.
function linksToFile(block: string): boolean {
  return /pdf-link-block|\.pdf\b|\/files\//i.test(block);
}

/**
 * The public preview of a locked article: whole top-level blocks from the
 * start, up to min(PREVIEW_MAX_WORDS, PREVIEW_MAX_SHARE of the article) words,
 * so the HTML stays valid. File links are skipped. When even the first block
 * is longer than the limit, the preview is that block's text cut to the limit
 * in a <p>, which loses its formatting but never shows too much.
 */
export function buildPreviewHtml(html: string): string {
  const limit = Math.min(
    PREVIEW_MAX_WORDS,
    Math.floor(countWords(html) * PREVIEW_MAX_SHARE),
  );
  if (limit <= 0) return "";

  const kept: string[] = [];
  let used = 0;

  for (const block of splitTopLevelBlocks(html)) {
    if (linksToFile(block)) continue;
    const words = countWords(block);
    if (used + words > limit) {
      if (kept.length === 0) {
        const cut = plainWords(block).slice(0, limit).join(" ");
        return cut ? `<p>${escapeHtml(cut)}…</p>` : "";
      }
      break;
    }
    kept.push(block);
    used += words;
  }

  return kept.join("");
}
