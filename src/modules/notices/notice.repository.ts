import {
  FindAttributeOptions,
  IncludeOptions,
  Includeable,
  Op,
  Order,
  OrderItem,
  QueryTypes,
  Transaction,
  WhereOptions,
  literal,
} from "sequelize";
import { sequelize } from "@models/index";
import { Media } from "@modules/media/media.model";
import { escapeLikePattern } from "@repositories/post.repository";
import {
  Notice,
  NoticeAttributes,
  NoticeCreationAttributes,
  NoticeFormat,
  NoticeStatus,
} from "./notice.model";
import { NoticeAuthority } from "./notice-authority.model";
import { NoticeAttachment } from "./notice-attachment.model";

// ---------------------------------------------------------------------------
// Time-based rules, evaluated in SQL at query time (there is no cron job).
//
// "Today" is always the calendar date in Nepal, computed by the database, so a
// notice archived "after 2026-12-31" disappears at Kathmandu midnight no matter
// where the server runs. Every fragment below is written against the alias
// Sequelize gives the main table ("Notice"), so it can be dropped straight into
// a where/order/attributes literal.
// ---------------------------------------------------------------------------

export const NOTICE_PIN_LIMIT = 5;

export const KATHMANDU_TODAY_SQL = `(now() AT TIME ZONE 'Asia/Kathmandu')::date`;

const TABLE_ALIAS = `"Notice"`;

function column(name: string): string {
  return `${TABLE_ALIAS}."${name}"`;
}

const NOT_ARCHIVED_BY_DATE_SQL = `(${column("archive_after")} IS NULL OR ${column("archive_after")} > ${KATHMANDU_TODAY_SQL})`;

// The one definition of "pinned" used everywhere: the pin-limit count, the
// admin pinned tab, isPinned/isEffectivelyPinned in responses, the public
// pinned block and /latest. An expired pin, a notice past its archive date and
// an archived notice all stop counting without anything having to clear them.
export const EFFECTIVELY_PINNED_SQL =
  `(${column("is_pinned")}` +
  ` AND (${column("pin_until")} IS NULL OR ${column("pin_until")} >= ${KATHMANDU_TODAY_SQL})` +
  ` AND ${NOT_ARCHIVED_BY_DATE_SQL}` +
  ` AND ${column("status")} <> 'ARCHIVED')`;

// R1. deleted_at is handled by the paranoid model.
export const PUBLICLY_VISIBLE_SQL =
  `(${column("status")} = 'PUBLISHED'` +
  ` AND ${column("posted_at")} <= now()` +
  ` AND ${NOT_ARCHIVED_BY_DATE_SQL})`;

const ARCHIVED_SQL = `(${column("status")} = 'ARCHIVED' OR ${column("archive_after")} <= ${KATHMANDU_TODAY_SQL})`;

const DISPLAY_STATUS_SQL =
  `(CASE` +
  ` WHEN ${ARCHIVED_SQL} THEN 'ARCHIVED'` +
  ` WHEN ${column("status")} = 'DRAFT' THEN 'DRAFT'` +
  ` WHEN ${column("posted_at")} > now() THEN 'SCHEDULED'` +
  ` ELSE 'PUBLISHED' END)`;

// Admin tabs. published/scheduled/draft leave out notices past their archive
// date, which show under "archived" instead, so a row's tab always matches its
// displayStatus.
const TAB_SQL: Record<NoticeAdminTab, string | null> = {
  all: null,
  published: `(${column("status")} = 'PUBLISHED' AND ${column("posted_at")} <= now() AND ${NOT_ARCHIVED_BY_DATE_SQL})`,
  scheduled: `(${column("status")} = 'PUBLISHED' AND ${column("posted_at")} > now() AND ${NOT_ARCHIVED_BY_DATE_SQL})`,
  draft: `(${column("status")} = 'DRAFT' AND ${NOT_ARCHIVED_BY_DATE_SQL})`,
  pinned: EFFECTIVELY_PINNED_SQL,
  archived: ARCHIVED_SQL,
};

// Matches a UUID anywhere in a notice body (embedded file URLs carry the
// stored file name, which is a UUID). Mirrors the post repository's pattern.
const EMBEDDED_MEDIA_UUID_PATTERN =
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export const NOTICE_ADMIN_TABS = [
  "all",
  "published",
  "scheduled",
  "draft",
  "pinned",
  "archived",
] as const;
export type NoticeAdminTab = (typeof NOTICE_ADMIN_TABS)[number];

export const NOTICE_SORTS = ["released_desc", "released_asc", "posted_desc"] as const;
export type NoticeSort = (typeof NOTICE_SORTS)[number];

export interface NoticeFilters {
  search?: string;
  authoritySlug?: string;
  format?: NoticeFormat;
  releasedFrom?: string;
  releasedTo?: string;
}

export interface NoticePage {
  rows: Notice[];
  total: number;
}

export interface NoticeClock {
  now: Date;
  /** Kathmandu calendar date, "YYYY-MM-DD". */
  today: string;
  /** Kathmandu calendar date of the given posted_at, or null. */
  postedOn: string | null;
}

export interface PinnedNoticeRef {
  id: string;
  title: string;
  releasedOn: string;
}

export interface NoticeStats {
  total: number;
  published: number;
  scheduled: number;
  draft: number;
  pinned: number;
  archived: number;
}

export interface NoticeMediaReferenceRow {
  id: string;
  title: string;
  slug: string;
  status: NoticeStatus;
  deleted_at: Date | null;
  used_as_file: boolean;
  used_as_attachment: boolean;
  used_in_content: boolean;
}

// Below the minimum, a search term matches too much to be useful and costs a
// full scan, so it is ignored rather than rejected.
export const MIN_SEARCH_LENGTH = 2;

const SORT_ORDERS: Record<NoticeSort, OrderItem[]> = {
  released_desc: [
    ["releasedOn", "DESC"],
    ["postedAt", "DESC NULLS LAST"],
    ["id", "DESC"],
  ],
  released_asc: [
    ["releasedOn", "ASC"],
    ["postedAt", "ASC NULLS LAST"],
    ["id", "ASC"],
  ],
  posted_desc: [
    ["postedAt", "DESC NULLS LAST"],
    ["id", "DESC"],
  ],
};

// Pinned rows first (newest pin on top), then whatever follows.
const PINNED_FIRST_ORDER: OrderItem[] = [
  [literal(EFFECTIVELY_PINNED_SQL), "DESC"],
  [
    literal(`(CASE WHEN ${EFFECTIVELY_PINNED_SQL} THEN ${column("pinned_at")} END)`),
    "DESC NULLS LAST",
  ],
];

// Computed per row and read back with notice.get(...) by the response mappers.
const COMPUTED_ATTRIBUTES: [ReturnType<typeof literal>, string][] = [
  [literal(EFFECTIVELY_PINNED_SQL), "isEffectivelyPinned"],
  [literal(DISPLAY_STATUS_SQL), "displayStatus"],
];

const SUMMARY_ATTRIBUTES: FindAttributeOptions = {
  exclude: ["content"],
  include: COMPUTED_ATTRIBUTES,
};

const DETAIL_ATTRIBUTES: FindAttributeOptions = {
  include: COMPUTED_ATTRIBUTES,
};

function authorityInclude(authoritySlug?: string): IncludeOptions {
  return {
    model: NoticeAuthority,
    as: "authority",
    required: true,
    ...(authoritySlug ? { where: { slug: authoritySlug } } : {}),
  };
}

const MEDIA_ATTRIBUTES = ["id", "url", "mimeType", "size", "originalName"];

function detailIncludes(): Includeable[] {
  return [
    authorityInclude(),
    { model: Media, as: "media", required: false, attributes: MEDIA_ATTRIBUTES },
    {
      model: NoticeAttachment,
      as: "attachments",
      required: false,
      include: [{ model: Media, as: "media", attributes: MEDIA_ATTRIBUTES }],
    },
  ];
}

const DETAIL_ORDER: Order = [
  [{ model: NoticeAttachment, as: "attachments" }, "position", "ASC"],
];

function filterConditions(filters: NoticeFilters): WhereOptions<NoticeAttributes>[] {
  const conditions: WhereOptions<NoticeAttributes>[] = [];

  if (filters.format) {
    conditions.push({ format: filters.format });
  }

  const search = filters.search?.trim();
  if (search && search.length >= MIN_SEARCH_LENGTH) {
    const pattern = `%${escapeLikePattern(search)}%`;
    conditions.push({
      [Op.or]: [
        { title: { [Op.iLike]: pattern } },
        { referenceNo: { [Op.iLike]: pattern } },
        { summary: { [Op.iLike]: pattern } },
      ],
    });
  }

  if (filters.releasedFrom) {
    conditions.push({ releasedOn: { [Op.gte]: filters.releasedFrom } });
  }
  if (filters.releasedTo) {
    conditions.push({ releasedOn: { [Op.lte]: filters.releasedTo } });
  }

  return conditions;
}

function and(
  conditions: (WhereOptions<NoticeAttributes> | string | null)[],
): WhereOptions<NoticeAttributes> {
  const parts = conditions
    .filter((condition): condition is WhereOptions<NoticeAttributes> | string =>
      condition !== null,
    )
    .map((condition) =>
      typeof condition === "string" ? literal(condition) : condition,
    );
  return { [Op.and]: parts };
}

export class NoticeRepository {
  async transaction<T>(
    callback: (transaction: Transaction) => Promise<T>,
  ): Promise<T> {
    return sequelize.transaction(callback);
  }

  // Serialises every notice write. That is what keeps the pin limit (count,
  // then write) and slug generation (check, then insert) race-free: two
  // concurrent pins queue here instead of both seeing four pinned notices.
  // Released at commit/rollback.
  async lockWrites(transaction: Transaction): Promise<void> {
    await sequelize.query(
      `SELECT pg_advisory_xact_lock(hashtext('notices.write'))`,
      { transaction },
    );
  }

  // The database clock, so "now" and "today" agree with the SQL rules above
  // rather than with the app server's clock.
  async getClock(
    postedAt: Date | null,
    transaction?: Transaction,
  ): Promise<NoticeClock> {
    const rows = await sequelize.query<{
      now: Date;
      today: string;
      posted_on: string | null;
    }>(
      `SELECT now() AS now,
              to_char(${KATHMANDU_TODAY_SQL}, 'YYYY-MM-DD') AS today,
              to_char(
                (CAST(:postedAt AS timestamptz) AT TIME ZONE 'Asia/Kathmandu')::date,
                'YYYY-MM-DD'
              ) AS posted_on`,
      {
        replacements: { postedAt: postedAt ? postedAt.toISOString() : null },
        type: QueryTypes.SELECT,
        transaction,
      },
    );
    const row = rows[0];
    return { now: new Date(row.now), today: row.today, postedOn: row.posted_on };
  }

  async create(
    payload: NoticeCreationAttributes,
    transaction: Transaction,
  ): Promise<Notice> {
    return Notice.create(payload, { transaction });
  }

  async save(notice: Notice, transaction: Transaction): Promise<Notice> {
    return notice.save({ transaction });
  }

  async softDelete(notice: Notice, transaction: Transaction): Promise<void> {
    await notice.destroy({ transaction });
  }

  // The Trash: soft-deleted notices only, most recently deleted first. The
  // authority is read even if it was deleted since, so the row can name it.
  async listTrashed(
    page: number,
    limit: number,
  ): Promise<{ rows: Notice[]; count: number }> {
    return Notice.findAndCountAll({
      attributes: ["id", "title", "slug", "status", "format", "deletedAt"],
      where: { deletedAt: { [Op.ne]: null } },
      include: [
        {
          model: NoticeAuthority,
          as: "authority",
          required: false,
          paranoid: false,
          attributes: ["id", "name", "shortName", "deletedAt"],
        },
      ],
      paranoid: false,
      order: [
        ["deletedAt", "DESC"],
        ["id", "DESC"],
      ],
      limit,
      offset: (page - 1) * limit,
    });
  }

  // Live or trashed, locked for the restore / permanent-delete that follows.
  async findAnyByIdForUpdate(
    id: string,
    transaction: Transaction,
  ): Promise<Notice | null> {
    return Notice.findByPk(id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
      paranoid: false,
    });
  }

  // paranoid: false so it reaches a trashed row, which a restore renames
  // before it becomes live again.
  async setSlug(id: string, slug: string, transaction: Transaction): Promise<void> {
    await Notice.update({ slug }, { where: { id }, paranoid: false, transaction });
  }

  async restore(notice: Notice, transaction: Transaction): Promise<void> {
    await notice.restore({ transaction });
  }

  // Removes the row for good; its attachment rows go with it (ON DELETE
  // CASCADE). Media rows are untouched, and become free to delete from the
  // Media Library once nothing else uses them.
  async hardDelete(notice: Notice, transaction: Transaction): Promise<void> {
    await notice.destroy({ transaction, force: true });
  }

  async findByIdForUpdate(
    id: string,
    transaction: Transaction,
  ): Promise<Notice | null> {
    return Notice.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
  }

  // Live notices only: a trashed notice keeps its slug row but never blocks one.
  async slugTaken(
    slug: string,
    excludeId: string | null,
    transaction: Transaction,
  ): Promise<boolean> {
    const existing = await Notice.findOne({
      attributes: ["id"],
      where: excludeId ? { slug, id: { [Op.ne]: excludeId } } : { slug },
      transaction,
    });
    return existing !== null;
  }

  async findMediaByIds(ids: string[], transaction: Transaction): Promise<Media[]> {
    if (ids.length === 0) {
      return [];
    }
    return Media.findAll({ where: { id: { [Op.in]: ids } }, transaction });
  }

  async replaceAttachments(
    noticeId: string,
    mediaIds: string[],
    transaction: Transaction,
  ): Promise<void> {
    await NoticeAttachment.destroy({ where: { noticeId }, transaction });
    if (mediaIds.length === 0) {
      return;
    }
    await NoticeAttachment.bulkCreate(
      mediaIds.map((mediaId, index) => ({
        noticeId,
        mediaId,
        position: index + 1,
      })),
      { transaction },
    );
  }

  async isEffectivelyPinned(id: string, transaction: Transaction): Promise<boolean> {
    const row = await Notice.findOne({
      attributes: ["id"],
      where: and([{ id }, EFFECTIVELY_PINNED_SQL]),
      transaction,
    });
    return row !== null;
  }

  // Every live notice counted against the pin limit, newest pin first.
  async findEffectivelyPinned(transaction: Transaction): Promise<PinnedNoticeRef[]> {
    const rows = await Notice.findAll({
      attributes: ["id", "title", "releasedOn"],
      where: literal(EFFECTIVELY_PINNED_SQL),
      order: [["pinnedAt", "DESC NULLS LAST"], ["id", "DESC"]],
      transaction,
    });
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      releasedOn: row.releasedOn,
    }));
  }

  async findDetailById(id: string, transaction?: Transaction): Promise<Notice | null> {
    return Notice.findOne({
      attributes: DETAIL_ATTRIBUTES,
      where: { id },
      include: detailIncludes(),
      order: DETAIL_ORDER,
      transaction,
    });
  }

  async findVisibleBySlug(slug: string): Promise<Notice | null> {
    return Notice.findOne({
      attributes: DETAIL_ATTRIBUTES,
      where: and([{ slug }, PUBLICLY_VISIBLE_SQL]),
      include: detailIncludes(),
      order: DETAIL_ORDER,
    });
  }

  // The visible, effectively pinned notices matching the filters.
  async listPublicPinned(filters: NoticeFilters): Promise<Notice[]> {
    return Notice.findAll({
      attributes: SUMMARY_ATTRIBUTES,
      where: and([PUBLICLY_VISIBLE_SQL, EFFECTIVELY_PINNED_SQL, ...filterConditions(filters)]),
      include: [authorityInclude(filters.authoritySlug)],
      order: [["pinnedAt", "DESC NULLS LAST"], ["id", "DESC"]],
    });
  }

  // The visible notices that are not effectively pinned, one page of them.
  async listPublicUnpinned(
    filters: NoticeFilters,
    sort: NoticeSort,
    page: number,
    limit: number,
  ): Promise<NoticePage> {
    const { rows, count } = await Notice.findAndCountAll({
      attributes: SUMMARY_ATTRIBUTES,
      where: and([
        PUBLICLY_VISIBLE_SQL,
        `NOT ${EFFECTIVELY_PINNED_SQL}`,
        ...filterConditions(filters),
      ]),
      include: [authorityInclude(filters.authoritySlug)],
      order: SORT_ORDERS[sort],
      offset: (page - 1) * limit,
      limit,
    });
    return { rows, total: count };
  }

  // Slugs of every visible notice matching the filters, in exactly the order
  // the public list shows them (pinned block, then the sorted rest). Used for
  // the popup's previous/next links. Notice volumes are small enough that one
  // narrow query beats window-function gymnastics.
  async listPublicOrderedSlugs(
    filters: NoticeFilters,
    sort: NoticeSort,
  ): Promise<string[]> {
    const rows = await Notice.findAll({
      attributes: ["slug"],
      where: and([PUBLICLY_VISIBLE_SQL, ...filterConditions(filters)]),
      include: [{ ...authorityInclude(filters.authoritySlug), attributes: [] }],
      order: [...PINNED_FIRST_ORDER, ...SORT_ORDERS[sort]],
    });
    return rows.map((row) => row.slug);
  }

  async listLatest(limit: number): Promise<Notice[]> {
    return Notice.findAll({
      attributes: SUMMARY_ATTRIBUTES,
      where: literal(PUBLICLY_VISIBLE_SQL),
      include: [authorityInclude()],
      order: [...PINNED_FIRST_ORDER, ...SORT_ORDERS.released_desc],
      limit,
    });
  }

  async listAdmin(
    tab: NoticeAdminTab,
    filters: NoticeFilters,
    page: number,
    limit: number,
  ): Promise<NoticePage> {
    const { rows, count } = await Notice.findAndCountAll({
      attributes: SUMMARY_ATTRIBUTES,
      where: and([TAB_SQL[tab], ...filterConditions(filters)]),
      include: [authorityInclude(filters.authoritySlug)],
      order: [
        ...PINNED_FIRST_ORDER,
        ["releasedOn", "DESC"],
        ["createdAt", "DESC"],
        ["id", "DESC"],
      ],
      offset: (page - 1) * limit,
      limit,
    });
    return { rows, total: count };
  }

  async stats(): Promise<NoticeStats> {
    const tabCount = (tab: Exclude<NoticeAdminTab, "all">) =>
      `count(*) FILTER (WHERE ${TAB_SQL[tab]})::int AS ${tab}`;

    const rows = await sequelize.query<NoticeStats>(
      `SELECT count(*)::int AS total,
              ${tabCount("published")},
              ${tabCount("scheduled")},
              ${tabCount("draft")},
              ${tabCount("pinned")},
              ${tabCount("archived")}
       FROM "notices" AS ${TABLE_ALIAS}
       WHERE ${column("deleted_at")} IS NULL`,
      { type: QueryTypes.SELECT },
    );
    return rows[0];
  }

  // Authorities with at least one publicly visible notice, for the public
  // filter chips. Raw SQL so the paranoid filter is written out explicitly.
  async findAuthorityIdsWithPublicNotices(): Promise<string[]> {
    const rows = await sequelize.query<{ id: string }>(
      `SELECT DISTINCT ${column("authority_id")} AS id
       FROM "notices" AS ${TABLE_ALIAS}
       WHERE ${column("deleted_at")} IS NULL AND ${PUBLICLY_VISIBLE_SQL}`,
      { type: QueryTypes.SELECT },
    );
    return rows.map((row) => row.id);
  }

  async countByAuthority(authorityId: string): Promise<number> {
    return Notice.count({ where: { authorityId } });
  }

  // ---------------------------------------------------------------------------
  // Media usage. Both queries read trashed notices too (raw SQL, no paranoid
  // filter): a trashed notice can be restored, so its files are not free.
  // ---------------------------------------------------------------------------

  // One query for the whole media library: every media id a notice points at
  // as its file or an attachment, plus every UUID embedded in a notice body.
  async findReferencedMediaKeys(): Promise<string[]> {
    const rows = await sequelize.query<{ key: string }>(
      `SELECT media_id::text AS key FROM notices WHERE media_id IS NOT NULL
       UNION
       SELECT media_id::text FROM notice_attachments
       UNION
       SELECT lower(match[1])
       FROM notices n
       CROSS JOIN LATERAL regexp_matches(
         coalesce(n.content, ''),
         '(${EMBEDDED_MEDIA_UUID_PATTERN})',
         'gi'
       ) AS match`,
      { type: QueryTypes.SELECT },
    );
    return rows.map((row) => row.key.toLowerCase());
  }

  // Every notice using one media item, and how. `tokens` are the substrings
  // whose presence in the body means the file is embedded there.
  async findNoticesReferencingMedia(
    mediaId: string,
    tokens: string[],
  ): Promise<NoticeMediaReferenceRow[]> {
    const patterns = [mediaId, ...tokens].map(
      (token) => `%${escapeLikePattern(token)}%`,
    );

    return sequelize.query<NoticeMediaReferenceRow>(
      `SELECT id, title, slug, status, deleted_at,
              used_as_file, used_as_attachment, used_in_content
       FROM (
         SELECT n.id, n.title, n.slug, n.status, n.deleted_at, n.created_at,
                coalesce(n.media_id = :mediaId, false) AS used_as_file,
                EXISTS (
                  SELECT 1 FROM notice_attachments a
                  WHERE a.notice_id = n.id AND a.media_id = :mediaId
                ) AS used_as_attachment,
                coalesce(n.content ILIKE ANY (ARRAY[:patterns]::text[]), false)
                  AS used_in_content
         FROM notices n
       ) AS candidate
       WHERE used_as_file OR used_as_attachment OR used_in_content
       ORDER BY created_at DESC`,
      {
        replacements: { mediaId, patterns },
        type: QueryTypes.SELECT,
      },
    );
  }
}

const noticeRepository = new NoticeRepository();

export default noticeRepository;
