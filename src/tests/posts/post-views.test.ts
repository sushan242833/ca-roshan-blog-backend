import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import sequelize from "@config/config";
import { env } from "@config/env";
import { Post } from "@models/index";
import { PostStatus } from "@models/post.model";
import {
  createTestRequest,
  setupIntegrationTest,
  teardownIntegrationTests,
} from "../setup/test-app";
import { createAdmin, createPost } from "../setup/test-helpers";

// A fixed past instant, so "updated_at did not move" is a plain equality check
// rather than a race against the clock.
const PAST_UPDATED_AT = new Date("2020-01-01T00:00:00.000Z");

// The old GET handlers counted views fire-and-forget, after the response was
// sent. Waiting this long lets any such write land before the row is re-read,
// so a GET that still counts fails the test instead of slipping past it.
const FIRE_AND_FORGET_SETTLE_MS = 200;

const VIEW_LIMIT_PER_HOUR = 100;

// The schema allows a single admin, so each test creates it once and every
// post in that test shares it.
async function createAdminId(): Promise<string> {
  return (await createAdmin()).admin.id;
}

async function createViewablePost(
  adminId: string,
  status: PostStatus = PostStatus.PUBLISHED,
): Promise<Post> {
  const post = await createPost({ adminId, status });
  // Raw SQL: a model save would stamp updated_at with now.
  await sequelize.query("UPDATE posts SET updated_at = :at WHERE id = :id", {
    replacements: { at: PAST_UPDATED_AT, id: post.id },
  });
  return post;
}

async function reloadCounters(
  post: Post,
): Promise<{ viewCount: number; updatedAt: Date }> {
  const fresh = await Post.findByPk(post.id, { paranoid: false });
  assert.ok(fresh, "post row disappeared");
  return { viewCount: fresh.viewCount, updatedAt: fresh.updatedAt };
}

function postView(slug: string) {
  return createTestRequest()
    .post(`/api/v1/posts/${slug}/view`)
    .set("Origin", env.FRONTEND_URL);
}

describe("post view counting", () => {
  beforeEach(async () => {
    await setupIntegrationTest();
  });

  after(async () => {
    await teardownIntegrationTests();
  });

  describe("GET requests do not count views", () => {
    it("GET /posts/:slug leaves view_count and updated_at alone", async () => {
      const post = await createViewablePost(await createAdminId());

      await createTestRequest().get(`/api/v1/posts/${post.slug}`).expect(200);
      await sleep(FIRE_AND_FORGET_SETTLE_MS);

      const after = await reloadCounters(post);
      assert.equal(after.viewCount, 0);
      assert.equal(after.updatedAt.toISOString(), PAST_UPDATED_AT.toISOString());
    });

    it("GET /posts/:slug/chapters leaves view_count and updated_at alone", async () => {
      const post = await createViewablePost(await createAdminId());

      await createTestRequest()
        .get(`/api/v1/posts/${post.slug}/chapters`)
        .expect(200);
      await sleep(FIRE_AND_FORGET_SETTLE_MS);

      const after = await reloadCounters(post);
      assert.equal(after.viewCount, 0);
      assert.equal(after.updatedAt.toISOString(), PAST_UPDATED_AT.toISOString());
    });
  });

  describe("POST /posts/:slug/view", () => {
    it("returns 204 and counts each request once", async () => {
      const post = await createViewablePost(await createAdminId());

      const first = await postView(post.slug).expect(204);
      assert.equal(first.text, "");
      assert.equal((await reloadCounters(post)).viewCount, 1);

      await postView(post.slug).expect(204);
      await postView(post.slug).expect(204);
      assert.equal((await reloadCounters(post)).viewCount, 3);
    });

    it("never changes updated_at", async () => {
      const post = await createViewablePost(await createAdminId());

      await postView(post.slug).expect(204);

      const after = await reloadCounters(post);
      assert.equal(after.viewCount, 1);
      assert.equal(after.updatedAt.toISOString(), PAST_UPDATED_AT.toISOString());
    });

    it("returns 404 for an unknown slug", async () => {
      await postView("no-such-post").expect(404);
    });

    it("returns 404 for a draft and does not count it", async () => {
      const post = await createViewablePost(await createAdminId(), PostStatus.DRAFT);

      await postView(post.slug).expect(404);
      assert.equal((await reloadCounters(post)).viewCount, 0);
    });

    it("returns 404 for an archived post and does not count it", async () => {
      const post = await createViewablePost(await createAdminId(), PostStatus.ARCHIVED);

      await postView(post.slug).expect(404);
      assert.equal((await reloadCounters(post)).viewCount, 0);
    });

    it("returns 404 for a trashed post and does not count it", async () => {
      const post = await createViewablePost(await createAdminId());
      await post.destroy();

      await postView(post.slug).expect(404);
      assert.equal((await reloadCounters(post)).viewCount, 0);
    });

    it("returns 403 without an Origin header", async () => {
      const post = await createViewablePost(await createAdminId());

      await createTestRequest().post(`/api/v1/posts/${post.slug}/view`).expect(403);
      assert.equal((await reloadCounters(post)).viewCount, 0);
    });

    it("returns 403 for a foreign Origin", async () => {
      const post = await createViewablePost(await createAdminId());

      await createTestRequest()
        .post(`/api/v1/posts/${post.slug}/view`)
        .set("Origin", "https://evil.example")
        .expect(403);
      assert.equal((await reloadCounters(post)).viewCount, 0);
    });

    it("returns 204 for crawler user agents without counting", async () => {
      const post = await createViewablePost(await createAdminId());
      const crawlers = [
        "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
        "Mozilla/5.0 (compatible; bingbot/2.0)",
        "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php) crawler",
        "Baiduspider+(+http://www.baidu.com/search/spider.htm)",
        "Mozilla/5.0 (compatible; Yahoo! Slurp; http://help.yahoo.com/help/us/ysearch/slurp)",
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/120.0.0.0 Safari/537.36",
        "Mozilla/5.0 (Linux; Android 11) Chrome-Lighthouse",
      ];

      for (const userAgent of crawlers) {
        await postView(post.slug).set("User-Agent", userAgent).expect(204);
      }

      assert.equal((await reloadCounters(post)).viewCount, 0);
    });

    it(`stops counting after ${VIEW_LIMIT_PER_HOUR} views per hour per post, still answering 204`, async () => {
      const adminId = await createAdminId();
      const limited = await createViewablePost(adminId);
      const other = await createViewablePost(adminId);

      for (let i = 0; i < VIEW_LIMIT_PER_HOUR + 5; i += 1) {
        await postView(limited.slug).expect(204);
      }
      assert.equal((await reloadCounters(limited)).viewCount, VIEW_LIMIT_PER_HOUR);

      // The budget is per post: the same IP can still count another post.
      await postView(other.slug).expect(204);
      assert.equal((await reloadCounters(other)).viewCount, 1);
    });
  });
});
