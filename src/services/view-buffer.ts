import { QueryTypes } from "sequelize";
import sequelize from "@config/config";

// Views are counted in memory and written in one UPDATE at most once an hour
// (and on shutdown), so readers no longer wake the database one by one. The
// database (Neon) sleeps only after 5 minutes with no query.
//
// Views since the last successful save are lost if the process dies without
// SIGTERM (out of memory, a crash, a forced kill) or if the final save on
// shutdown fails: at most about an hour of views.
export const VIEW_FLUSH_INTERVAL_MS = 60 * 60 * 1000;
// Unknown slugs are only discovered at flush time, so cap what memory holds.
const MAX_PENDING_SLUGS = 2_000;

const pending = new Map<string, number>();

function add(slug: string, n: number): void {
  if (!pending.has(slug) && pending.size >= MAX_PENDING_SLUGS) return;
  pending.set(slug, (pending.get(slug) ?? 0) + n);
}

export function addView(slug: string): void {
  add(slug, 1);
}

/** Views waiting to be saved (for tests and logging). */
export function pendingViewCount(): number {
  let total = 0;
  for (const n of pending.values()) total += n;
  return total;
}

export async function flushViews(): Promise<void> {
  if (pending.size === 0) return; // nothing to save: no database wake-up
  const batch = new Map(pending);
  pending.clear();
  try {
    // Only published, non-deleted posts are counted. Raw SQL, so updated_at
    // is not touched: a read is not an edit, and updated_at feeds "Last
    // Updated", the sitemap lastmod and dateModified.
    // bind, not replacements: replacements would expand each array into a
    // comma-separated list, which is not a valid array literal.
    await sequelize.query(
      `UPDATE posts AS p
          SET view_count = p.view_count + v.n
         FROM unnest($1::text[], $2::int[]) AS v(slug, n)
        WHERE p.slug = v.slug
          AND p.status = 'PUBLISHED'
          AND p.deleted_at IS NULL`,
      {
        bind: [[...batch.keys()], [...batch.values()]],
        type: QueryTypes.UPDATE,
      },
    );
  } catch (error) {
    // Keep the counts for the next try (for example, while Neon is suspended).
    for (const [slug, n] of batch) add(slug, n);
    console.error("Saving view counts failed; will retry", error);
  }
}

let timer: NodeJS.Timeout | null = null;

export function startViewFlushTimer(): void {
  if (timer) return;
  timer = setInterval(() => void flushViews(), VIEW_FLUSH_INTERVAL_MS);
  timer.unref(); // never keeps the process alive on its own
}

export function stopViewFlushTimer(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
