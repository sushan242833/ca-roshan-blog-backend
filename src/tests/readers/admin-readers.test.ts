import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { QueryTypes } from "sequelize";
import sequelize from "@config/config";
import { env } from "@config/env";
import { AuditLog, Post, PostRead, Reader, ReaderSession, Subscriber } from "@models/index";
import { PostStatus } from "@models/post.model";
import { SubscriberStatus } from "@models/subscriber.model";
import {
  createTestRequest,
  setupIntegrationTest,
  teardownIntegrationTests,
} from "../setup/test-app";
import { createAdmin, createPost, createSubscriber, loginAdmin } from "../setup/test-helpers";
import {
  installTestGoogleVerifier,
  signGoogleIdToken,
} from "../setup/google-test-tokens";

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

const NIL_UUID = "00000000-0000-4000-8000-000000000000";

let counter = 0;

interface ReaderSeed {
  name: string;
  email?: string;
  createdAt?: Date;
  lastLoginAt?: Date;
}

// Readers inserted directly, so their sign-in dates can be set.
async function insertReader(seed: ReaderSeed): Promise<string> {
  counter += 1;
  const createdAt = seed.createdAt ?? new Date();
  const rows = await sequelize.query<{ id: string }>(
    `
      INSERT INTO readers (id, google_sub, email, name, consented_at, last_login_at, created_at, updated_at)
      VALUES (gen_random_uuid(), :sub, :email, :name, :createdAt, :lastLoginAt, :createdAt, now())
      RETURNING id
    `,
    {
      replacements: {
        sub: `seeded-sub-${counter}-${Date.now()}`,
        email: seed.email ?? `reader${counter}@example.test`,
        name: seed.name,
        createdAt,
        lastLoginAt: seed.lastLoginAt ?? createdAt,
      },
      type: QueryTypes.SELECT,
    },
  );
  return rows[0].id;
}

async function insertRead(
  readerId: string,
  postId: string,
  options: { readCount?: number; firstReadAt?: Date; lastReadAt?: Date } = {},
): Promise<void> {
  const firstReadAt = options.firstReadAt ?? new Date();
  await sequelize.query(
    `
      INSERT INTO post_reads (id, reader_id, post_id, first_read_at, last_read_at, read_count)
      VALUES (gen_random_uuid(), :readerId, :postId, :firstReadAt, :lastReadAt, :readCount)
    `,
    {
      replacements: {
        readerId,
        postId,
        firstReadAt,
        lastReadAt: options.lastReadAt ?? firstReadAt,
        readCount: options.readCount ?? 1,
      },
    },
  );
}

interface Setup {
  adminId: string;
  adminToken: string;
}

async function setup(): Promise<Setup> {
  const admin = await createAdmin();
  const { accessToken } = await loginAdmin(admin);
  return { adminId: admin.admin.id, adminToken: accessToken };
}

async function lockedPost(adminId: string, title: string, extra: Partial<{ status: PostStatus }> = {}) {
  return createPost({
    adminId,
    title,
    status: extra.status ?? PostStatus.PUBLISHED,
    requiresLogin: true,
  });
}

function adminGet(token: string, path: string) {
  return createTestRequest().get(path).set("Authorization", `Bearer ${token}`);
}

async function readerToken(sub = "reader-route-sub"): Promise<{ token: string; sub: string }> {
  const response = await createTestRequest()
    .post("/api/v1/reader/login")
    .set("Origin", env.FRONTEND_URL)
    .send({ credential: signGoogleIdToken({ sub }) })
    .expect(200);
  return { token: response.body.data.token as string, sub };
}

function names(items: Array<{ name: string }>): string[] {
  return items.map((item) => item.name);
}

describe("admin readers", () => {
  before(() => {
    installTestGoogleVerifier();
  });

  beforeEach(async () => {
    await setupIntegrationTest();
  });

  after(async () => {
    await teardownIntegrationTests();
  });

  describe("authorization", () => {
    const routes = (readerId: string, postId: string): Array<[string, string]> => [
      ["get", "/api/v1/admin/readers"],
      ["get", "/api/v1/admin/readers/stats"],
      ["get", "/api/v1/admin/readers/export"],
      ["get", `/api/v1/admin/readers/${readerId}`],
      ["delete", `/api/v1/admin/readers/${readerId}`],
      ["get", "/api/v1/admin/reader-posts"],
      ["get", `/api/v1/admin/reader-posts/${postId}/readers`],
    ];

    it("every route is 401 without a token and with a reader token, never cached", async () => {
      const { adminId } = await setup();
      const { token } = await readerToken();
      const readerId = (await Reader.findOne())!.id;
      const post = await lockedPost(adminId, "Auth post");

      for (const [method, path] of routes(readerId, post.id)) {
        const anonymous = await createTestRequest()[method as "get"](path);
        assert.equal(anonymous.status, 401, `${method} ${path} without a token`);
        assert.equal(anonymous.headers["cache-control"], "private, no-store");

        const asReader = await createTestRequest()
          [method as "get"](path)
          .set("Authorization", `Bearer ${token}`);
        assert.equal(asReader.status, 401, `${method} ${path} with a reader token`);
      }
      // Nothing was deleted by the rejected calls.
      assert.equal(await Reader.count(), 1);
    });

    it("every route works for an admin and is sent private, no-store", async () => {
      const { adminId, adminToken } = await setup();
      const readerId = await insertReader({ name: "Admin view" });
      const post = await lockedPost(adminId, "Admin view post");

      for (const [method, path] of routes(readerId, post.id)) {
        const response = await createTestRequest()
          [method as "get"](path)
          .set("Authorization", `Bearer ${adminToken}`);
        assert.equal(response.status, 200, `${method} ${path}`);
        assert.equal(response.headers["cache-control"], "private, no-store");
      }
    });

    it("rejects a malformed id with 400 and an unknown one with 404", async () => {
      const { adminToken } = await setup();
      await adminGet(adminToken, "/api/v1/admin/readers/not-a-uuid").expect(400);
      await adminGet(adminToken, `/api/v1/admin/readers/${NIL_UUID}`).expect(404);
      await createTestRequest()
        .delete(`/api/v1/admin/readers/${NIL_UUID}`)
        .set("Authorization", `Bearer ${adminToken}`)
        .expect(404);
      await adminGet(adminToken, "/api/v1/admin/reader-posts/nope/readers").expect(400);
      await adminGet(adminToken, `/api/v1/admin/reader-posts/${NIL_UUID}/readers`).expect(404);
    });
  });

  describe("list", () => {
    it("searches name or email, ignoring case, with % and _ as plain text", async () => {
      const { adminToken } = await setup();
      await insertReader({ name: "Asha Sharma", email: "asha@example.test" });
      await insertReader({ name: "Bikash", email: "BIKASH.K@Mail.test" });
      await insertReader({ name: "100%_club", email: "club@example.test" });
      await insertReader({ name: "100xyclub", email: "other@example.test" });
      await insertReader({ name: "सीता थापा", email: "sita@example.test" });

      const byName = await adminGet(adminToken, "/api/v1/admin/readers?search=ASHA").expect(200);
      assert.deepEqual(names(byName.body.data.items), ["Asha Sharma"]);

      const byEmail = await adminGet(adminToken, "/api/v1/admin/readers?search=bikash.k@mail").expect(200);
      assert.deepEqual(names(byEmail.body.data.items), ["Bikash"]);

      const wildcards = await adminGet(
        adminToken,
        `/api/v1/admin/readers?search=${encodeURIComponent("100%_")}`,
      ).expect(200);
      assert.deepEqual(names(wildcards.body.data.items), ["100%_club"]);
      assert.equal(wildcards.body.data.pagination.total, 1);

      const nepali = await adminGet(
        adminToken,
        `/api/v1/admin/readers?search=${encodeURIComponent("सीता")}`,
      ).expect(200);
      assert.deepEqual(names(nepali.body.data.items), ["सीता थापा"]);
    });

    it("sorts by newest, last sign-in and most posts read", async () => {
      const { adminId, adminToken } = await setup();
      const old = await insertReader({ name: "Old", createdAt: daysAgo(10), lastLoginAt: daysAgo(1) });
      const mid = await insertReader({ name: "Mid", createdAt: daysAgo(5), lastLoginAt: daysAgo(4) });
      // Signed in a minute before "Old" did.
      await insertReader({ name: "New", createdAt: daysAgo(1), lastLoginAt: new Date(daysAgo(1).getTime() - 60_000) });
      const posts = await Promise.all([1, 2, 3].map((n) => lockedPost(adminId, `Sort ${n}`)));
      for (const post of posts) await insertRead(mid, post.id);
      await insertRead(old, posts[0].id);

      const newest = await adminGet(adminToken, "/api/v1/admin/readers").expect(200);
      assert.deepEqual(names(newest.body.data.items), ["New", "Mid", "Old"]);

      const lastSignIn = await adminGet(adminToken, "/api/v1/admin/readers?sort=lastSignIn").expect(200);
      assert.deepEqual(names(lastSignIn.body.data.items), ["Old", "New", "Mid"]);

      const mostRead = await adminGet(adminToken, "/api/v1/admin/readers?sort=mostRead").expect(200);
      assert.deepEqual(names(mostRead.body.data.items), ["Mid", "Old", "New"]);
      assert.deepEqual(
        mostRead.body.data.items.map((r: { postsRead: number }) => r.postsRead),
        [3, 1, 0],
      );

      await adminGet(adminToken, "/api/v1/admin/readers?sort=name").expect(400);
      await adminGet(adminToken, "/api/v1/admin/readers?sort=created_at;drop").expect(400);
    });

    it("paginates with the usual page, limit and totals", async () => {
      const { adminToken } = await setup();
      for (let i = 0; i < 5; i += 1) {
        await insertReader({ name: `Reader ${i}`, createdAt: daysAgo(10 - i) });
      }
      const page2 = await adminGet(adminToken, "/api/v1/admin/readers?page=2&limit=2").expect(200);
      assert.deepEqual(names(page2.body.data.items), ["Reader 2", "Reader 1"]);
      assert.deepEqual(page2.body.data.pagination, { page: 2, limit: 2, total: 5, totalPages: 3 });

      const beyond = await adminGet(adminToken, "/api/v1/admin/readers?page=9&limit=2").expect(200);
      assert.deepEqual(beyond.body.data.items, []);
      await adminGet(adminToken, "/api/v1/admin/readers?page=0").expect(400);
    });

    it("a reader who read three posts and subscribes shows posts read 3, once", async () => {
      const { adminId, adminToken } = await setup();
      const readerId = await insertReader({ name: "Subscribed reader", email: "Sub.Reader@Example.test" });
      // The subscriber's email differs only in case.
      await createSubscriber({ email: "sub.reader@example.test" });
      const posts = await Promise.all([1, 2, 3].map((n) => lockedPost(adminId, `Three ${n}`)));
      for (const post of posts) await insertRead(readerId, post.id, { readCount: 4 });

      const response = await adminGet(adminToken, "/api/v1/admin/readers").expect(200);
      assert.equal(response.body.data.items.length, 1);
      assert.equal(response.body.data.pagination.total, 1);
      const [reader] = response.body.data.items;
      assert.equal(reader.postsRead, 3);
      assert.equal(reader.newsletterSubscriber, true);

      const mostRead = await adminGet(adminToken, "/api/v1/admin/readers?sort=mostRead").expect(200);
      assert.equal(mostRead.body.data.items.length, 1);
      assert.equal(mostRead.body.data.items[0].postsRead, 3);
    });

    it("shows unsubscribed and soft-deleted subscribers as not subscribed", async () => {
      const { adminToken } = await setup();
      await insertReader({ name: "Deleted sub", email: "deleted@example.test" });
      await insertReader({ name: "Unsubscribed", email: "unsub@example.test" });
      await insertReader({ name: "No sub", email: "none@example.test" });
      const deleted = await createSubscriber({ email: "deleted@example.test" });
      await deleted.destroy(); // paranoid: sets deleted_at
      assert.ok((await Subscriber.findOne({ where: { email: "deleted@example.test" }, paranoid: false }))?.deletedAt);
      await createSubscriber({ email: "unsub@example.test", status: SubscriberStatus.UNSUBSCRIBED });

      const response = await adminGet(adminToken, "/api/v1/admin/readers").expect(200);
      for (const reader of response.body.data.items) {
        assert.equal(reader.newsletterSubscriber, false, reader.name);
      }
      const csv = await adminGet(adminToken, "/api/v1/admin/readers/export").expect(200);
      const lines = csv.text.split("\r\n").filter(Boolean).slice(1);
      assert.equal(lines.length, 3);
      for (const line of lines) assert.ok(line.endsWith(',"No"'), line);
    });
  });

  describe("stats", () => {
    it("counts total, new and active readers over 30 days", async () => {
      const { adminId, adminToken } = await setup();
      const post = await lockedPost(adminId, "Stats post");
      await insertReader({ name: "New and active" });
      await insertReader({ name: "Old, signed in lately", createdAt: daysAgo(90), lastLoginAt: daysAgo(3) });
      const oldReader = await insertReader({ name: "Old, read lately", createdAt: daysAgo(90), lastLoginAt: daysAgo(60) });
      await insertRead(oldReader, post.id, { firstReadAt: daysAgo(60), lastReadAt: daysAgo(2) });
      await insertReader({ name: "Dormant", createdAt: daysAgo(120), lastLoginAt: daysAgo(100) });

      const response = await adminGet(adminToken, "/api/v1/admin/readers/stats").expect(200);
      assert.deepEqual(response.body.data, { total: 4, newLast30Days: 1, activeLast30Days: 3 });
    });
  });

  describe("reading history", () => {
    it("keeps unpublished, unlocked and trashed posts, marked as such", async () => {
      const { adminId, adminToken } = await setup();
      const readerId = await insertReader({ name: "Historian" });
      const live = await lockedPost(adminId, "Still live");
      const unpublished = await lockedPost(adminId, "Unpublished later");
      const unlocked = await lockedPost(adminId, "Unlocked later");
      const trashed = await lockedPost(adminId, "Trashed later");
      const first = daysAgo(5);
      const last = daysAgo(1);
      await insertRead(readerId, live.id, { readCount: 3, firstReadAt: first, lastReadAt: last });
      await insertRead(readerId, unpublished.id, { lastReadAt: daysAgo(2), firstReadAt: daysAgo(2) });
      await insertRead(readerId, unlocked.id, { lastReadAt: daysAgo(3), firstReadAt: daysAgo(3) });
      await insertRead(readerId, trashed.id, { lastReadAt: daysAgo(4), firstReadAt: daysAgo(4) });
      await unpublished.update({ status: PostStatus.DRAFT });
      await unlocked.update({ requiresLogin: false });
      await trashed.destroy();

      const response = await adminGet(adminToken, `/api/v1/admin/readers/${readerId}`).expect(200);
      const detail = response.body.data;
      assert.equal(detail.name, "Historian");
      assert.equal(detail.postsRead, 4);
      const byTitle = Object.fromEntries(
        detail.reads.map((read: { post: { title: string } }) => [read.post.title, read]),
      );
      assert.deepEqual(
        detail.reads.map((read: { post: { title: string } }) => read.post.title),
        ["Still live", "Unpublished later", "Unlocked later", "Trashed later"],
      );
      assert.equal(byTitle["Still live"].readCount, 3);
      assert.equal(new Date(byTitle["Still live"].firstReadAt).getTime(), first.getTime());
      assert.equal(new Date(byTitle["Still live"].lastReadAt).getTime(), last.getTime());
      assert.deepEqual(
        { status: byTitle["Still live"].post.status, requiresLogin: byTitle["Still live"].post.requiresLogin, trashed: byTitle["Still live"].post.trashed },
        { status: "PUBLISHED", requiresLogin: true, trashed: false },
      );
      assert.equal(byTitle["Unpublished later"].post.status, "DRAFT");
      assert.equal(byTitle["Unlocked later"].post.requiresLogin, false);
      assert.equal(byTitle["Trashed later"].post.trashed, true);
    });

    it("lists locked posts with unique readers and total reads", async () => {
      const { adminId, adminToken } = await setup();
      const a = await insertReader({ name: "A" });
      const b = await insertReader({ name: "B" });
      const popular = await lockedPost(adminId, "Popular");
      const unread = await lockedPost(adminId, "Unread locked");
      const unlockedLater = await lockedPost(adminId, "Unlocked with history");
      const trashedLater = await lockedPost(adminId, "Trashed with history");
      const trashedUnread = await lockedPost(adminId, "Trashed unread");
      await createPost({ adminId, title: "Free post", status: PostStatus.PUBLISHED });
      await insertRead(a, popular.id, { readCount: 2 });
      await insertRead(b, popular.id, { readCount: 5 });
      await insertRead(a, unlockedLater.id);
      await insertRead(b, trashedLater.id);
      await unlockedLater.update({ requiresLogin: false });
      await trashedLater.destroy();
      await trashedUnread.destroy();

      const response = await adminGet(adminToken, "/api/v1/admin/reader-posts").expect(200);
      const items = response.body.data.items as Array<Record<string, unknown>>;
      const titles = items.map((item) => item.title);
      assert.equal(titles[0], "Popular");
      assert.deepEqual([...titles].sort(), [
        "Popular",
        "Trashed with history",
        "Unlocked with history",
        "Unread locked",
      ]);
      const byTitle = Object.fromEntries(items.map((item) => [item.title, item]));
      assert.equal(byTitle.Popular.uniqueReaders, 2);
      assert.equal(byTitle.Popular.totalReads, 7);
      assert.equal(byTitle["Unread locked"].uniqueReaders, 0);
      assert.equal(byTitle["Unread locked"].totalReads, 0);
      assert.equal(byTitle["Unlocked with history"].requiresLogin, false);
      assert.equal(byTitle["Trashed with history"].trashed, true);
      assert.equal(response.body.data.pagination.total, 4);
      assert.equal(byTitle["Unread locked"].id, unread.id);
    });

    it("lists who read a post, paginated, trashed posts included", async () => {
      const { adminId, adminToken } = await setup();
      const post = await lockedPost(adminId, "Read by three");
      const readers = [
        await insertReader({ name: "R1", email: "r1@example.test" }),
        await insertReader({ name: "R2", email: "r2@example.test" }),
        await insertReader({ name: "R3", email: "r3@example.test" }),
      ];
      await createSubscriber({ email: "r2@example.test" });
      for (let i = 0; i < readers.length; i += 1) {
        await insertRead(readers[i], post.id, { readCount: i + 1, firstReadAt: daysAgo(10), lastReadAt: daysAgo(3 - i) });
      }
      const page1 = await adminGet(adminToken, `/api/v1/admin/reader-posts/${post.id}/readers?limit=2`).expect(200);
      assert.equal(page1.body.data.post.title, "Read by three");
      assert.deepEqual(names(page1.body.data.items), ["R3", "R2"]);
      assert.equal(page1.body.data.items[1].newsletterSubscriber, true);
      assert.equal(page1.body.data.items[0].readCount, 3);
      assert.deepEqual(page1.body.data.pagination, { page: 1, limit: 2, total: 3, totalPages: 2 });

      await post.destroy();
      const trashed = await adminGet(adminToken, `/api/v1/admin/reader-posts/${post.id}/readers`).expect(200);
      assert.equal(trashed.body.data.post.trashed, true);
      assert.equal(trashed.body.data.items.length, 3);
    });
  });

  describe("delete", () => {
    it("removes the reader, sessions and history, keeps the subscription and audits the id only", async () => {
      const { adminId, adminToken } = await setup();
      const sub = "delete-me-sub";
      const response = await createTestRequest()
        .post("/api/v1/reader/login")
        .set("Origin", env.FRONTEND_URL)
        .send({ credential: signGoogleIdToken({ sub, email: "goner@example.test", name: "Gone Reader" }) })
        .expect(200);
      const token = response.body.data.token as string;
      const reader = (await Reader.findOne({ where: { googleSub: sub } }))!;
      const post = await lockedPost(adminId, "Read before delete");
      await insertRead(reader.id, post.id);
      await createSubscriber({ email: "goner@example.test" });
      const other = await insertReader({ name: "Stays" });
      await insertRead(other, post.id);

      await createTestRequest()
        .delete(`/api/v1/admin/readers/${reader.id}`)
        .set("Authorization", `Bearer ${adminToken}`)
        .expect(200);

      assert.equal(await Reader.count({ where: { id: reader.id } }), 0);
      assert.equal(await ReaderSession.count({ where: { readerId: reader.id } }), 0);
      assert.equal(await PostRead.count({ where: { readerId: reader.id } }), 0);
      assert.equal(await PostRead.count({ where: { readerId: other } }), 1);
      assert.equal(await Subscriber.count({ where: { email: "goner@example.test" } }), 1);
      // The deleted reader's session no longer works.
      await createTestRequest()
        .get("/api/v1/reader/me")
        .set("Authorization", `Bearer ${token}`)
        .expect(401);

      const audit = await AuditLog.findAll({ where: { action: "readers.delete" } });
      assert.equal(audit.length, 1);
      assert.equal(audit[0].targetId, reader.id);
      assert.equal(audit[0].actorId, adminId);
      const auditText = JSON.stringify(await AuditLog.findAll({ raw: true }));
      assert.ok(!auditText.includes("goner@example.test"));
      assert.ok(!auditText.includes("Gone Reader"));

      await createTestRequest()
        .delete(`/api/v1/admin/readers/${reader.id}`)
        .set("Authorization", `Bearer ${adminToken}`)
        .expect(404);
    });
  });

  describe("CSV export", () => {
    it("writes a BOM, quoted values, Nepali names and Nepal-time dates", async () => {
      const { adminId, adminToken } = await setup();
      const firstSignIn = new Date("2026-01-01T00:00:00Z"); // 05:45 in Nepal
      const lastSignIn = new Date("2026-03-15T18:30:00Z"); // 00:15 next day in Nepal
      const nepali = await insertReader({ name: "सीता थापा", email: "sita@example.test", createdAt: firstSignIn, lastLoginAt: lastSignIn });
      await insertReader({ name: 'Ram "Kale", Jr', email: "ram@example.test", createdAt: daysAgo(1) });
      await createSubscriber({ email: "sita@example.test" });
      const post = await lockedPost(adminId, "CSV post");
      await insertRead(nepali, post.id);

      const response = await adminGet(adminToken, "/api/v1/admin/readers/export?sort=newest").expect(200);
      assert.match(response.headers["content-type"], /^text\/csv; charset=utf-8/);
      assert.equal(response.headers["cache-control"], "private, no-store");
      assert.ok(response.text.startsWith("\uFEFF"), "starts with a UTF-8 BOM");

      const lines = response.text.slice(1).split("\r\n");
      assert.equal(lines.at(-1), "");
      assert.equal(
        lines[0],
        '"Name","Email","First sign-in (Nepal time)","Last sign-in (Nepal time)","Posts read","Newsletter subscriber"',
      );
      assert.equal(lines[1].split(",")[0], '"Ram ""Kale""');
      assert.ok(lines[1].startsWith('"Ram ""Kale"", Jr","ram@example.test",'));
      assert.ok(lines[1].endsWith(',"0","No"'));
      assert.equal(
        lines[2],
        '"सीता थापा","sita@example.test","2026-01-01 05:45","2026-03-16 00:15","1","Yes"',
      );

      const audit = await AuditLog.findAll({ where: { action: "readers.export" } });
      assert.equal(audit.length, 1);
      assert.equal(audit[0].targetId, null);
      assert.equal(audit[0].actorId, adminId);
    });

    it("never lets a value run as a formula", async () => {
      const { adminToken } = await setup();
      const evil = ["=HYPERLINK(\"http://x\")", "+1+1", "-2+3", "@SUM(A1)", "\tTabbed", "\rReturn"];
      for (let i = 0; i < evil.length; i += 1) {
        await insertReader({ name: evil[i], email: `evil${i}@example.test`, createdAt: daysAgo(i) });
      }
      const response = await adminGet(adminToken, "/api/v1/admin/readers/export").expect(200);
      const body = response.text.slice(1);
      for (const name of evil) {
        const quoted = `"'${name.replace(/"/g, '""')}"`;
        assert.ok(body.includes(quoted), `expected ${JSON.stringify(quoted)}`);
      }
      // No cell starts with a formula character.
      for (const line of body.split("\r\n").filter(Boolean)) {
        assert.ok(!/(^|,)"[=+\-@\t\r]/.test(line), line);
      }
    });

    it("exports only the readers matching the search", async () => {
      const { adminToken } = await setup();
      await insertReader({ name: "Match me", email: "match@example.test" });
      await insertReader({ name: "Skip me", email: "skip@example.test" });
      const response = await adminGet(adminToken, "/api/v1/admin/readers/export?search=match").expect(200);
      const rows = response.text.slice(1).split("\r\n").filter(Boolean);
      assert.equal(rows.length, 2);
      assert.ok(rows[1].startsWith('"Match me"'));
    });
  });

  it("no response carries google_sub, session tokens or token hashes", async () => {
    const { adminId, adminToken } = await setup();
    const { token, sub } = await readerToken("very-private-google-sub-1234");
    const reader = (await Reader.findOne({ where: { googleSub: sub } }))!;
    const session = (await ReaderSession.findOne({ where: { readerId: reader.id } }))!;
    const post = await lockedPost(adminId, "Private post");
    await insertRead(reader.id, post.id);

    const paths = [
      "/api/v1/admin/readers",
      "/api/v1/admin/readers?search=e",
      "/api/v1/admin/readers/stats",
      "/api/v1/admin/readers/export",
      `/api/v1/admin/readers/${reader.id}`,
      "/api/v1/admin/reader-posts",
      `/api/v1/admin/reader-posts/${post.id}/readers`,
    ];
    for (const path of paths) {
      const response = await adminGet(adminToken, path).expect(200);
      for (const secret of [sub, token, session.tokenHash]) {
        assert.ok(!response.text.includes(secret), `${path} leaked a secret`);
      }
      assert.ok(!/google_?sub|token_?hash|session/i.test(response.text), `${path} names a private field`);
    }
  });
});
