import { QueryTypes, Transaction } from "sequelize";
import { sequelize } from "@models/index";
import { SubscriberStatus } from "@models/subscriber.model";
import { escapeLikePattern } from "@repositories/post.repository";
import { Reader } from "./reader.model";

// Admin reporting over readers and their reading history. Raw SQL because the
// list needs per-reader counts and the newsletter match in one statement.
//
// Rules every query here follows:
// - Every value (search pattern, id, limit, offset, status) goes through
//   `replacements`. The only text ever written into a query is one of the
//   fixed clauses below (READER_ORDER_BY), chosen by key.
// - Only the columns the admin page shows are selected: never google_sub,
//   never anything from reader_sessions.
// - Raw SQL skips Sequelize's paranoid filter, so soft-deleted subscribers
//   are excluded by hand (deleted_at IS NULL). Soft-deleted (trashed) posts
//   are kept on purpose and reported as trashed.

export const READER_SORTS = ["newest", "lastSignIn", "mostRead"] as const;
export type ReaderSort = (typeof READER_SORTS)[number];

export const ACTIVE_WINDOW_DAYS = 30;

const READER_ORDER_BY: Record<ReaderSort, string> = {
  newest: "r.created_at DESC, r.id ASC",
  lastSignIn: "r.last_login_at DESC NULLS LAST, r.id ASC",
  mostRead: "posts_read DESC, r.created_at DESC, r.id ASC",
};

// EXISTS, not a join: a join on subscribers next to the post_reads count
// could repeat a reader's row and inflate posts_read. The email match ignores
// case.
const NEWSLETTER_EXISTS = `
  EXISTS (
    SELECT 1 FROM subscribers s
    WHERE lower(s.email) = lower(r.email)
      AND s.status = :activeStatus
      AND s.deleted_at IS NULL
  )`;

// Posts read per reader, aggregated before the join, so the join is one row
// per reader at most.
const READS_PER_READER = `
  LEFT JOIN (
    SELECT reader_id, count(*)::int AS posts_read
    FROM post_reads
    GROUP BY reader_id
  ) pc ON pc.reader_id = r.id`;

const READER_COLUMNS = `
  r.id,
  r.name,
  r.email,
  r.created_at AS first_sign_in_at,
  r.last_login_at AS last_sign_in_at,
  COALESCE(pc.posts_read, 0) AS posts_read,
  ${NEWSLETTER_EXISTS} AS newsletter_subscriber`;

const SEARCH_WHERE = "WHERE (r.name ILIKE :pattern OR r.email ILIKE :pattern)";

export interface ReaderRow {
  id: string;
  name: string;
  email: string;
  first_sign_in_at: Date;
  last_sign_in_at: Date;
  posts_read: number;
  newsletter_subscriber: boolean;
}

export interface ReaderStatsRow {
  total: number;
  new_last_30_days: number;
  active_last_30_days: number;
}

interface PostStateColumns {
  post_id: string;
  title: string;
  slug: string;
  status: string;
  requires_login: boolean;
  deleted_at: Date | null;
}

export interface ReaderReadRow extends PostStateColumns {
  read_count: number;
  first_read_at: Date;
  last_read_at: Date;
}

export interface ReaderPostRow extends PostStateColumns {
  unique_readers: number;
  total_reads: number;
  last_read_at: Date | null;
}

export interface PostReaderRow {
  id: string;
  name: string;
  email: string;
  read_count: number;
  first_read_at: Date;
  last_read_at: Date;
  newsletter_subscriber: boolean;
}

export interface ReaderListFilters {
  search?: string;
  sort: ReaderSort;
}

export interface PageWindow {
  limit: number;
  offset: number;
}

function searchReplacements(search?: string): { pattern?: string } {
  const normalized = search?.trim();
  // % and _ in the search are plain characters, not wildcards.
  return normalized ? { pattern: `%${escapeLikePattern(normalized)}%` } : {};
}

function readerSelect(filters: ReaderListFilters, paged: boolean): string {
  return `
    SELECT ${READER_COLUMNS}
    FROM readers r
    ${READS_PER_READER}
    ${filters.search?.trim() ? SEARCH_WHERE : ""}
    ORDER BY ${READER_ORDER_BY[filters.sort]}
    ${paged ? "LIMIT :limit OFFSET :offset" : ""}
  `;
}

export class AdminReaderRepository {
  async listReaders(
    filters: ReaderListFilters,
    page: PageWindow,
  ): Promise<{ rows: ReaderRow[]; count: number }> {
    const search = searchReplacements(filters.search);
    const [rows, totals] = await Promise.all([
      sequelize.query<ReaderRow>(readerSelect(filters, true), {
        replacements: {
          ...search,
          activeStatus: SubscriberStatus.ACTIVE,
          limit: page.limit,
          offset: page.offset,
        },
        type: QueryTypes.SELECT,
      }),
      sequelize.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM readers r ${search.pattern ? SEARCH_WHERE : ""}`,
        { replacements: search, type: QueryTypes.SELECT },
      ),
    ]);
    return { rows, count: totals[0]?.count ?? 0 };
  }

  /** Every reader matching the search, for the CSV export. */
  async exportReaders(filters: ReaderListFilters): Promise<ReaderRow[]> {
    return sequelize.query<ReaderRow>(readerSelect(filters, false), {
      replacements: {
        ...searchReplacements(filters.search),
        activeStatus: SubscriberStatus.ACTIVE,
      },
      type: QueryTypes.SELECT,
    });
  }

  async stats(): Promise<ReaderStatsRow> {
    const rows = await sequelize.query<ReaderStatsRow>(
      `
        SELECT
          count(*)::int AS total,
          count(*) FILTER (
            WHERE r.created_at >= now() - make_interval(days => :days)
          )::int AS new_last_30_days,
          count(*) FILTER (
            WHERE r.last_login_at >= now() - make_interval(days => :days)
               OR EXISTS (
                 SELECT 1 FROM post_reads pr
                 WHERE pr.reader_id = r.id
                   AND pr.last_read_at >= now() - make_interval(days => :days)
               )
          )::int AS active_last_30_days
        FROM readers r
      `,
      { replacements: { days: ACTIVE_WINDOW_DAYS }, type: QueryTypes.SELECT },
    );
    return rows[0];
  }

  async findReader(readerId: string): Promise<ReaderRow | null> {
    const rows = await sequelize.query<ReaderRow>(
      `
        SELECT ${READER_COLUMNS}
        FROM readers r
        ${READS_PER_READER}
        WHERE r.id = :readerId
      `,
      {
        replacements: { readerId, activeStatus: SubscriberStatus.ACTIVE },
        type: QueryTypes.SELECT,
      },
    );
    return rows[0] ?? null;
  }

  /**
   * The posts one reader read, newest read first. Trashed, unpublished and
   * unlocked posts stay in the list with their current state.
   */
  async findReads(readerId: string): Promise<ReaderReadRow[]> {
    return sequelize.query<ReaderReadRow>(
      `
        SELECT
          p.id AS post_id, p.title, p.slug, p.status, p.requires_login, p.deleted_at,
          pr.read_count, pr.first_read_at, pr.last_read_at
        FROM post_reads pr
        JOIN posts p ON p.id = pr.post_id
        WHERE pr.reader_id = :readerId
        ORDER BY pr.last_read_at DESC, p.id ASC
      `,
      { replacements: { readerId }, type: QueryTypes.SELECT },
    );
  }

  /** Removes the reader; sessions and reading history go with it (ON DELETE CASCADE). */
  async deleteReader(readerId: string, transaction?: Transaction): Promise<boolean> {
    const removed = await Reader.destroy({ where: { id: readerId }, transaction });
    return removed > 0;
  }

  /**
   * Posts that require login now (and are not trashed), plus any post with
   * reading history, whatever its state: a post unlocked, unpublished or
   * trashed later keeps its numbers. Most-read first.
   */
  async listReaderPosts(
    page: PageWindow,
  ): Promise<{ rows: ReaderPostRow[]; count: number }> {
    const from = `
      FROM posts p
      LEFT JOIN (
        SELECT post_id,
               count(*)::int AS unique_readers,
               sum(read_count)::int AS total_reads,
               max(last_read_at) AS last_read_at
        FROM post_reads
        GROUP BY post_id
      ) c ON c.post_id = p.id
      WHERE (p.requires_login = true AND p.deleted_at IS NULL) OR c.post_id IS NOT NULL
    `;
    const [rows, totals] = await Promise.all([
      sequelize.query<ReaderPostRow>(
        `
          SELECT
            p.id AS post_id, p.title, p.slug, p.status, p.requires_login, p.deleted_at,
            COALESCE(c.unique_readers, 0) AS unique_readers,
            COALESCE(c.total_reads, 0) AS total_reads,
            c.last_read_at
          ${from}
          ORDER BY unique_readers DESC, total_reads DESC, p.title ASC, p.id ASC
          LIMIT :limit OFFSET :offset
        `,
        {
          replacements: { limit: page.limit, offset: page.offset },
          type: QueryTypes.SELECT,
        },
      ),
      sequelize.query<{ count: number }>(`SELECT count(*)::int AS count ${from}`, {
        type: QueryTypes.SELECT,
      }),
    ]);
    return { rows, count: totals[0]?.count ?? 0 };
  }

  /** One post's state, trashed included, or null if it does not exist. */
  async findPostState(postId: string): Promise<PostStateColumns | null> {
    const rows = await sequelize.query<PostStateColumns>(
      `
        SELECT p.id AS post_id, p.title, p.slug, p.status, p.requires_login, p.deleted_at
        FROM posts p
        WHERE p.id = :postId
      `,
      { replacements: { postId }, type: QueryTypes.SELECT },
    );
    return rows[0] ?? null;
  }

  /** Who read one post, most recent read first. */
  async listPostReaders(
    postId: string,
    page: PageWindow,
  ): Promise<{ rows: PostReaderRow[]; count: number }> {
    const [rows, totals] = await Promise.all([
      sequelize.query<PostReaderRow>(
        `
          SELECT
            r.id, r.name, r.email,
            pr.read_count, pr.first_read_at, pr.last_read_at,
            ${NEWSLETTER_EXISTS} AS newsletter_subscriber
          FROM post_reads pr
          JOIN readers r ON r.id = pr.reader_id
          WHERE pr.post_id = :postId
          ORDER BY pr.last_read_at DESC, r.id ASC
          LIMIT :limit OFFSET :offset
        `,
        {
          replacements: {
            postId,
            activeStatus: SubscriberStatus.ACTIVE,
            limit: page.limit,
            offset: page.offset,
          },
          type: QueryTypes.SELECT,
        },
      ),
      sequelize.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM post_reads WHERE post_id = :postId",
        { replacements: { postId }, type: QueryTypes.SELECT },
      ),
    ]);
    return { rows, count: totals[0]?.count ?? 0 };
  }
}

export default new AdminReaderRepository();
