import { randomUUID } from "crypto";
import sequelize from "@config/config";
import {
  Admin,
  Category,
  Media,
  Notice,
  NoticeAttachment,
  NoticeAuthority,
  Post,
  Subscriber,
  Tag,
} from "@models/index";
import { MediaProvider } from "@modules/media/media.model";
import { NoticeFormat, NoticeStatus } from "@modules/notices/notice.model";
import { PostStatus } from "@models/post.model";
import { SubscriberStatus } from "@models/subscriber.model";
import { hashValue } from "@utils/bcrypt";
import { createTestRequest } from "./test-app";

export interface TestAdmin {
  admin: Admin;
  email: string;
  password: string;
}

export interface LoginAdminResult {
  accessToken: string;
  /** The refresh cookie as a "refreshToken=<value>" pair, ready for .set("Cookie", ...). */
  refreshCookie: string;
}

/** The "name=value" pair of the refresh cookie in a response, or null. */
export function extractRefreshCookie(
  setCookie: string | string[] | undefined,
): string | null {
  const headers = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const header = headers.find((value) => value.startsWith("refreshToken="));
  return header ? header.split(";")[0] : null;
}

export interface LoginResponseBody {
  success: boolean;
  data: {
    accessToken: string;
  };
}

interface CreateAdminOptions {
  email?: string;
  password?: string;
}

interface CreateCategoryOptions {
  name?: string;
  slug?: string;
}

interface CreateTagOptions {
  name?: string;
  slug?: string;
}

interface CreatePostOptions {
  adminId: string;
  title?: string;
  slug?: string;
  content?: string;
  status?: PostStatus;
  featuredImageId?: string | null;
  pdfUrl?: string | null;
  pdfLabel?: string | null;
  requiresLogin?: boolean;
}

interface CreateSubscriberOptions {
  email?: string;
  status?: SubscriberStatus;
}

function uniqueEmail(prefix: string): string {
  return `${prefix}.${randomUUID()}@example.test`;
}

function uniqueSlug(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

export async function createAdmin(
  options: CreateAdminOptions = {},
): Promise<TestAdmin> {
  const email = options.email ?? uniqueEmail("admin");
  const password = options.password ?? "SecretPassword123";
  const passwordHash = await hashValue(password);

  await sequelize.query(
    `
      INSERT INTO admins (
        id,
        name,
        email,
        password_hash,
        is_active,
        created_at,
        updated_at
      )
      VALUES (
        gen_random_uuid(),
        :name,
        :email,
        :passwordHash,
        true,
        now(),
        now()
      )
    `,
    {
      replacements: {
        name: "Test Admin",
        email,
        passwordHash,
      },
    },
  );

  const admin = await Admin.findOne({ where: { email } });
  if (!admin) {
    throw new Error("Failed to create test admin.");
  }

  return { admin, email, password };
}

export async function loginAdmin(admin: TestAdmin): Promise<LoginAdminResult> {
  const response = await createTestRequest()
    .post("/api/v1/auth/login")
    .send({ email: admin.email, password: admin.password })
    .expect(200);
  const body = response.body as LoginResponseBody;
  const refreshCookie = extractRefreshCookie(response.headers["set-cookie"]);
  if (!refreshCookie) {
    throw new Error("Login response did not set a refresh cookie.");
  }

  return {
    accessToken: body.data.accessToken,
    refreshCookie,
  };
}

export async function createCategory(
  options: CreateCategoryOptions = {},
): Promise<Category> {
  const name = options.name ?? "Test Category";
  const slug = options.slug ?? uniqueSlug("test-category");

  return Category.create({ name, slug });
}

export async function createTag(
  options: CreateTagOptions = {},
): Promise<Tag> {
  const name = options.name ?? "Test Tag";
  const slug = options.slug ?? uniqueSlug("test-tag");

  return Tag.create({ name, slug });
}

export async function createPost(
  options: CreatePostOptions,
): Promise<Post> {
  const title = options.title ?? "Test Post";
  const slug = options.slug ?? uniqueSlug("test-post");
  const content = options.content ?? "This is test post content.";
  const status = options.status ?? PostStatus.DRAFT;

  return Post.create({
    title,
    slug,
    content,
    // Mirror the service: search_text is the HTML-stripped body, which feeds the
    // generated search_vector (migration 022) so full-text search can find body
    // terms in tests just as it does in production.
    searchText: content.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(),
    excerpt: "This is test post content.",
    metaTitle: title,
    metaDescription: "This is test post content.",
    status,
    featured: false,
    readingTime: 1,
    viewCount: 0,
    adminId: options.adminId,
    featuredImageId: options.featuredImageId ?? null,
    pdfUrl: options.pdfUrl ?? null,
    pdfLabel: options.pdfLabel ?? null,
    requiresLogin: options.requiresLogin ?? false,
    publishedAt: status === PostStatus.PUBLISHED ? new Date() : null,
  });
}

export async function createSubscriber(
  options: CreateSubscriberOptions = {},
): Promise<Subscriber> {
  const email = options.email ?? uniqueEmail("subscriber");
  const status = options.status ?? SubscriberStatus.ACTIVE;

  return Subscriber.create({
    email,
    status,
    unsubscribeToken: randomUUID().replace(/-/g, ""),
  });
}

// ---------------------------------------------------------------------------
// Notices
// ---------------------------------------------------------------------------

/**
 * The Kathmandu calendar date `offsetDays` from today, as "YYYY-MM-DD" — the
 * same "today" the notice rules compute in SQL.
 */
export function kathmanduDate(offsetDays = 0): string {
  const shifted = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kathmandu",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(shifted);
}

interface CreateTestMediaOptions {
  mimeType?: string;
  originalName?: string;
}

// A media row with no file behind it. Enough for every notice rule and for the
// media-usage check, which only reads the row.
export async function createTestMedia(
  options: CreateTestMediaOptions = {},
): Promise<Media> {
  const mimeType = options.mimeType ?? "application/pdf";
  const extension =
    mimeType === "application/pdf" ? "pdf" : mimeType.split("/")[1] ?? "bin";
  const fileName = `${randomUUID()}.${extension}`;

  return Media.create({
    fileName,
    originalName: options.originalName ?? `notice.${extension}`,
    mimeType,
    size: 1234,
    url: `http://localhost:4000/uploads/${fileName}`,
    provider: MediaProvider.LOCAL,
  });
}

interface CreateTestAuthorityOptions {
  name?: string;
  shortName?: string;
  slug?: string;
}

export async function createTestAuthority(
  options: CreateTestAuthorityOptions = {},
): Promise<NoticeAuthority> {
  return NoticeAuthority.create({
    name: options.name ?? "Inland Revenue Department",
    shortName: options.shortName ?? "IRD",
    slug: options.slug ?? uniqueSlug("authority"),
  });
}

export interface CreateTestNoticeOptions {
  authorityId: string;
  title?: string;
  slug?: string;
  format?: NoticeFormat;
  mediaId?: string | null;
  content?: string | null;
  summary?: string | null;
  referenceNo?: string | null;
  releasedOn?: string;
  postedAt?: Date | null;
  firstPublishedAt?: Date | null;
  status?: NoticeStatus;
  isPinned?: boolean;
  pinnedAt?: Date | null;
  pinUntil?: string | null;
  archiveAfter?: string | null;
  attachmentMediaIds?: string[];
}

/**
 * Inserts a notice directly, bypassing the service rules, so a test can set up
 * any state (expired pins, past archive dates, future posts). Defaults to a
 * visible, published TEXT notice posted an hour ago.
 */
export async function createTestNotice(
  options: CreateTestNoticeOptions,
): Promise<Notice> {
  const format = options.format ?? NoticeFormat.TEXT;
  const status = options.status ?? NoticeStatus.PUBLISHED;
  const postedAt =
    options.postedAt !== undefined
      ? options.postedAt
      : new Date(Date.now() - 60 * 60 * 1000);
  const isPinned = options.isPinned ?? false;

  const notice = await Notice.create({
    title: options.title ?? "Test Notice",
    slug: options.slug ?? uniqueSlug("test-notice"),
    format,
    mediaId: options.mediaId ?? null,
    content:
      options.content !== undefined
        ? options.content
        : format === NoticeFormat.TEXT
          ? "<p>Notice body.</p>"
          : null,
    summary: options.summary ?? null,
    authorityId: options.authorityId,
    referenceNo: options.referenceNo ?? null,
    releasedOn: options.releasedOn ?? kathmanduDate(-30),
    postedAt,
    firstPublishedAt:
      options.firstPublishedAt !== undefined
        ? options.firstPublishedAt
        : status === NoticeStatus.DRAFT
          ? null
          : postedAt,
    status,
    isPinned,
    pinnedAt: options.pinnedAt !== undefined ? options.pinnedAt : isPinned ? new Date() : null,
    pinUntil: options.pinUntil ?? null,
    archiveAfter: options.archiveAfter ?? null,
  });

  if (options.attachmentMediaIds && options.attachmentMediaIds.length > 0) {
    await NoticeAttachment.bulkCreate(
      options.attachmentMediaIds.map((mediaId, index) => ({
        noticeId: notice.id,
        mediaId,
        position: index + 1,
      })),
    );
  }

  return notice;
}
