import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import sequelize from "@config/config";
import { env } from "@config/env";
import { Post, PostChapter, PostRead, Reader } from "@models/index";
import { PostStatus } from "@models/post.model";
import {
  PAGINATION_BYTE_THRESHOLD,
  regeneratePostChapters,
} from "@services/post-chapter.service";
import { countWords, previewWordLimit } from "@utils/locked-content";
import {
  createTestRequest,
  setupIntegrationTest,
  teardownIntegrationTests,
} from "../setup/test-app";
import { createAdmin, createPost, loginAdmin } from "../setup/test-helpers";
import {
  installTestGoogleVerifier,
  signGoogleIdToken,
} from "../setup/google-test-tokens";

// Phrases that appear only in the locked part of a post. Every public response
// is searched for them as raw text, so they must not leak in any field.
const SECRET = "zebra-quartz-lantern-4417";
const CHAPTER_SECRET = "obsidian-harbor-meridian-9031";
const PDF_URL = "https://res.cloudinary.com/demo/raw/upload/v1/secret-guide-5520.pdf";
const PDF_MARKER = "secret-guide-5520";
// The free post has its own PDF, which public lists may show.
const FREE_PDF_URL = "https://res.cloudinary.com/demo/raw/upload/v1/free-guide.pdf";

const words = (count: number, word = "lorem") =>
  Array.from({ length: count }, () => word).join(" ");

// A short post well over the preview size: opening paragraphs, then the secret.
function shortLockedContent(): string {
  return (
    `<p>${words(60, "opening")}</p>` +
    `<p>${words(60, "second")}</p>` +
    `<p>${words(200, "middle")}</p>` +
    `<p>The locked answer is ${SECRET}.</p>` +
    `<p>${words(300, "closing")}</p>`
  );
}

const CHAPTER_TITLES = ["Free Opening", "Locked Middle", "Locked Ending"];

// Over the pagination threshold, one chapter per heading. The chapter secret
// sits at the end of each locked chapter, far past its excerpt.
function paginatedContent(): string {
  const fillerWords = Math.ceil((PAGINATION_BYTE_THRESHOLD + 100_000) / 3 / 6);
  return CHAPTER_TITLES.map(
    (title, index) =>
      `<p class="heading-2">${title}</p>` +
      `<p>Chapter ${index + 1} begins. ${words(fillerWords, "filler")}</p>` +
      (index > 0 ? `<p>Deep in this chapter: ${CHAPTER_SECRET}.</p>` : ""),
  ).join("");
}

interface Seeded {
  adminToken: string;
  short: Post;
  paginated: Post;
  free: Post;
  chapterIds: string[];
}

async function seed(): Promise<Seeded> {
  const admin = await createAdmin();
  const { accessToken } = await loginAdmin(admin);
  const short = await createPost({
    adminId: admin.admin.id,
    status: PostStatus.PUBLISHED,
    content: shortLockedContent(),
    requiresLogin: true,
    pdfUrl: PDF_URL,
    pdfLabel: "Download the secret guide",
  });
  const paginated = await createPost({
    adminId: admin.admin.id,
    status: PostStatus.PUBLISHED,
    content: paginatedContent(),
    requiresLogin: true,
    pdfUrl: PDF_URL,
  });
  await sequelize.transaction((transaction) =>
    regeneratePostChapters(paginated, transaction),
  );
  await paginated.reload();
  const free = await createPost({
    adminId: admin.admin.id,
    status: PostStatus.PUBLISHED,
    content: `<p>Free post ${words(100)}</p>`,
    pdfUrl: FREE_PDF_URL,
  });
  const rows = await PostChapter.findAll({
    where: { postId: paginated.id },
    order: [["order", "ASC"]],
  });
  return {
    adminToken: accessToken,
    short,
    paginated,
    free,
    chapterIds: rows.map((row) => row.chapterId),
  };
}

async function signIn(sub = "google-reader"): Promise<string> {
  const response = await createTestRequest()
    .post("/api/v1/reader/login")
    .set("Origin", env.FRONTEND_URL)
    .send({ credential: signGoogleIdToken({ sub }) })
    .expect(200);
  return response.body.data.token as string;
}

function readerGet(token: string, path: string) {
  return createTestRequest().get(path).set("Authorization", `Bearer ${token}`);
}

// Every public endpoint that can carry a post, as raw response text.
async function publicResponses(s: Seeded): Promise<Record<string, string>> {
  const paths: Record<string, string> = {
    list: "/api/v1/posts?limit=50",
    search: `/api/v1/posts?search=${encodeURIComponent("locked answer")}`,
    featured: "/api/v1/posts/featured",
    manifest: "/api/v1/posts/chapter-manifest",
    shortDetail: `/api/v1/posts/${s.short.slug}`,
    shortIndex: `/api/v1/posts/${s.short.slug}/chapters`,
    paginatedDetail: `/api/v1/posts/${s.paginated.slug}`,
    paginatedIndex: `/api/v1/posts/${s.paginated.slug}/chapters`,
  };
  s.chapterIds.forEach((id, i) => {
    paths[`chapter${i}`] = `/api/v1/posts/${s.paginated.slug}/chapters/${id}`;
  });

  const out: Record<string, string> = {};
  for (const [name, path] of Object.entries(paths)) {
    const response = await createTestRequest().get(path).expect(200);
    out[name] = response.text;
  }
  return out;
}

describe("locked posts", () => {
  before(() => {
    installTestGoogleVerifier();
  });

  beforeEach(async () => {
    await setupIntegrationTest();
  });

  after(async () => {
    await teardownIntegrationTests();
  });

  describe("public endpoints withhold the locked parts", () => {
    it("no public response contains the locked phrases or the PDF link", async () => {
      const s = await seed();
      // Featured, so the featured endpoint carries a locked post too.
      await Post.update({ featured: true }, { where: { id: s.short.id } });

      const responses = await publicResponses(s);
      for (const [name, text] of Object.entries(responses)) {
        assert.ok(!text.includes(SECRET), `${name} leaked the short post's locked text`);
        assert.ok(!text.includes(CHAPTER_SECRET), `${name} leaked a locked chapter`);
        assert.ok(!text.includes(PDF_MARKER), `${name} leaked the PDF link`);
      }
      // The search still finds the post by its locked words; only text is hidden.
      assert.ok(responses.search.includes(s.short.slug));
    });

    it("a short locked post returns a preview of whole blocks within the word limit", async () => {
      const s = await seed();
      const response = await createTestRequest()
        .get(`/api/v1/posts/${s.short.slug}`)
        .expect(200);
      const data = response.body.data;

      assert.equal(data.requiresLogin, true);
      assert.equal(data.locked, true);
      assert.equal(data.pdfUrl, null);
      assert.equal(data.pdfLabel, null);
      const previewWords = countWords(data.content);
      // The post has 625 words, so the limit is 150.
      assert.equal(countWords(s.short.content), 625);
      assert.equal(previewWordLimit(countWords(s.short.content)), 150);
      assert.ok(previewWords > 0 && previewWords <= 150);
      // Two whole 60-word paragraphs fit; the 200-word one does not.
      assert.equal(data.content, `<p>${words(60, "opening")}</p><p>${words(60, "second")}</p>`);

      const index = await createTestRequest()
        .get(`/api/v1/posts/${s.short.slug}/chapters`)
        .expect(200);
      assert.equal(index.body.data.locked, true);
      assert.equal(index.body.data.content, data.content);
    });

    it("a locked post with chapters keeps its contents page and first chapter free", async () => {
      const s = await seed();
      const [first, second, third] = s.chapterIds;

      const index = await createTestRequest()
        .get(`/api/v1/posts/${s.paginated.slug}/chapters`)
        .expect(200);
      assert.equal(index.body.data.paginated, true);
      assert.equal(index.body.data.locked, false);
      assert.deepEqual(
        index.body.data.chapters.map((c: { title: string }) => c.title),
        CHAPTER_TITLES,
      );

      const free = await createTestRequest()
        .get(`/api/v1/posts/${s.paginated.slug}/chapters/${first}`)
        .expect(200);
      assert.equal(free.body.data.locked, false);
      assert.match(free.body.data.chapter.html, /Chapter 1 begins/);

      for (const id of [second, third]) {
        const locked = await createTestRequest()
          .get(`/api/v1/posts/${s.paginated.slug}/chapters/${id}`)
          .expect(200);
        assert.equal(locked.body.data.locked, true);
        assert.equal(locked.body.data.chapter.html, "");
        assert.ok(locked.body.data.chapter.title);
        assert.ok(locked.body.data.chapter.excerpt, "excerpt stays");
      }
    });

    it("the manifest marks locked posts so the sitemap can skip locked chapters", async () => {
      const s = await seed();
      const response = await createTestRequest()
        .get("/api/v1/posts/chapter-manifest")
        .expect(200);
      const entry = response.body.data.find(
        (e: { slug: string }) => e.slug === s.paginated.slug,
      );
      assert.equal(entry.requiresLogin, true);
      assert.deepEqual(entry.chapterIds, s.chapterIds);
    });

    it("a free post is unchanged, PDF link included", async () => {
      const s = await seed();
      const response = await createTestRequest()
        .get(`/api/v1/posts/${s.free.slug}`)
        .expect(200);
      assert.equal(response.body.data.requiresLogin, false);
      assert.equal(response.body.data.locked, false);
      assert.equal(response.body.data.content, s.free.content);
      assert.equal(response.body.data.pdfUrl, FREE_PDF_URL);
    });

    it("admin endpoints and draft preview links keep the full content", async () => {
      const s = await seed();
      const admin = await createTestRequest()
        .get(`/api/v1/posts/admin/${s.short.id}`)
        .set("Authorization", `Bearer ${s.adminToken}`)
        .expect(200);
      assert.ok(admin.text.includes(SECRET));
      assert.equal(admin.body.data.pdfUrl, PDF_URL);

      const minted = await createTestRequest()
        .post(`/api/v1/posts/${s.short.id}/preview-token`)
        .set("Authorization", `Bearer ${s.adminToken}`)
        .expect(200);
      const preview = await createTestRequest()
        .get(`/api/v1/posts/preview/${minted.body.data.token}`)
        .expect(200);
      assert.ok(preview.text.includes(SECRET));

      const pMinted = await createTestRequest()
        .post(`/api/v1/posts/${s.paginated.id}/preview-token`)
        .set("Authorization", `Bearer ${s.adminToken}`)
        .expect(200);
      const chapterPreview = await createTestRequest()
        .get(`/api/v1/posts/preview/${pMinted.body.data.token}/chapters/${s.chapterIds[1]}`)
        .expect(200);
      assert.ok(chapterPreview.text.includes(CHAPTER_SECRET));
    });
  });

  describe("reader content routes", () => {
    it("return the full post, PDF link included, with Cache-Control: private, no-store", async () => {
      const s = await seed();
      const token = await signIn();

      const response = await readerGet(token, `/api/v1/reader/posts/${s.short.slug}`).expect(200);
      assert.equal(response.headers["cache-control"], "private, no-store");
      assert.ok(response.text.includes(SECRET));
      assert.equal(response.body.data.locked, false);
      assert.equal(response.body.data.pdfUrl, PDF_URL);
      assert.equal(response.body.data.pdfLabel, "Download the secret guide");
    });

    it("return every chapter in full", async () => {
      const s = await seed();
      const token = await signIn();

      for (const id of s.chapterIds.slice(1)) {
        const response = await readerGet(
          token,
          `/api/v1/reader/posts/${s.paginated.slug}/chapters/${id}`,
        ).expect(200);
        assert.equal(response.headers["cache-control"], "private, no-store");
        assert.ok(response.text.includes(CHAPTER_SECRET));
        assert.equal(response.body.data.locked, false);
        assert.equal(response.body.data.pdfUrl, PDF_URL);
      }
    });

    it("return 404 for a draft, archived or trashed post, and for an unknown chapter", async () => {
      const s = await seed();
      const token = await signIn();

      for (const status of [PostStatus.DRAFT, PostStatus.ARCHIVED]) {
        await Post.update({ status }, { where: { id: s.short.id } });
        await readerGet(token, `/api/v1/reader/posts/${s.short.slug}`).expect(404);
        await Post.update({ status }, { where: { id: s.paginated.id } });
        await readerGet(
          token,
          `/api/v1/reader/posts/${s.paginated.slug}/chapters/${s.chapterIds[1]}`,
        ).expect(404);
      }

      await Post.update({ status: PostStatus.PUBLISHED }, { where: {} });
      await s.short.destroy();
      await s.paginated.destroy();
      await readerGet(token, `/api/v1/reader/posts/${s.short.slug}`).expect(404);
      await readerGet(
        token,
        `/api/v1/reader/posts/${s.paginated.slug}/chapters/${s.chapterIds[1]}`,
      ).expect(404);
      await readerGet(token, "/api/v1/reader/posts/no-such-post").expect(404);
      assert.equal(await PostRead.count(), 0, "nothing was recorded");
    });
  });

  describe("reading history", () => {
    async function readRow(sub: string, postId: string) {
      const reader = await Reader.findOne({ where: { googleSub: sub } });
      return PostRead.findOne({ where: { readerId: reader!.id, postId } });
    }

    it("records a locked post once per reader and post, and counts visits, not requests", async () => {
      const s = await seed();
      const token = await signIn("google-history");

      // Ten chapter pages in one sitting: one read.
      for (let i = 0; i < 10; i += 1) {
        const id = s.chapterIds[i % s.chapterIds.length];
        await readerGet(token, `/api/v1/reader/posts/${s.paginated.slug}/chapters/${id}`).expect(200);
      }
      let row = await readRow("google-history", s.paginated.id);
      assert.equal(row?.readCount, 1);
      assert.equal(await PostRead.count(), 1);
      const firstReadAt = row!.firstReadAt.toISOString();

      // Under 30 minutes since the last read: last_read_at moves, the count does not.
      const recent = new Date(Date.now() - 29 * 60 * 1000);
      await sequelize.query("UPDATE post_reads SET last_read_at = :at", { replacements: { at: recent } });
      await readerGet(token, `/api/v1/reader/posts/${s.paginated.slug}/chapters/${s.chapterIds[0]}`).expect(200);
      row = await readRow("google-history", s.paginated.id);
      assert.equal(row?.readCount, 1);
      assert.ok(row!.lastReadAt.getTime() > recent.getTime());

      // Over 30 minutes: a new visit.
      const stale = new Date(Date.now() - 31 * 60 * 1000);
      await sequelize.query("UPDATE post_reads SET last_read_at = :at", { replacements: { at: stale } });
      await readerGet(token, `/api/v1/reader/posts/${s.paginated.slug}/chapters/${s.chapterIds[1]}`).expect(200);
      row = await readRow("google-history", s.paginated.id);
      assert.equal(row?.readCount, 2);
      assert.ok(row!.lastReadAt.getTime() > stale.getTime());
      assert.equal(row!.firstReadAt.toISOString(), firstReadAt, "first_read_at never moves");
    });

    it("keeps one row per reader", async () => {
      const s = await seed();
      const a = await signIn("google-a");
      const b = await signIn("google-b");

      await readerGet(a, `/api/v1/reader/posts/${s.short.slug}`).expect(200);
      await readerGet(b, `/api/v1/reader/posts/${s.short.slug}`).expect(200);
      await readerGet(a, `/api/v1/reader/posts/${s.short.slug}`).expect(200);

      assert.equal(await PostRead.count(), 2);
      assert.equal((await readRow("google-a", s.short.id))?.readCount, 1);
    });

    it("does not record a free post", async () => {
      const s = await seed();
      const token = await signIn();

      await readerGet(token, `/api/v1/reader/posts/${s.free.slug}`).expect(200);
      assert.equal(await PostRead.count(), 0);
    });

    it("never changes the post's updated_at", async () => {
      const s = await seed();
      const past = new Date("2020-01-01T00:00:00.000Z");
      await sequelize.query("UPDATE posts SET updated_at = :past WHERE id = :id", {
        replacements: { past, id: s.short.id },
      });
      const token = await signIn();

      await readerGet(token, `/api/v1/reader/posts/${s.short.slug}`).expect(200);
      await sleep(50);

      const reloaded = await Post.findByPk(s.short.id);
      assert.equal(reloaded?.updatedAt.toISOString(), past.toISOString());
    });
  });

  describe("post editor", () => {
    it("an admin can set and clear Requires login", async () => {
      const s = await seed();
      const update = (requiresLogin: unknown) =>
        createTestRequest()
          .patch(`/api/v1/posts/${s.free.id}`)
          .set("Authorization", `Bearer ${s.adminToken}`)
          .send({ requiresLogin });

      const on = await update(true).expect(200);
      assert.equal(on.body.data.requiresLogin, true);
      const off = await update(false).expect(200);
      assert.equal(off.body.data.requiresLogin, false);
      await update("yes").expect(400);
    });
  });
});
