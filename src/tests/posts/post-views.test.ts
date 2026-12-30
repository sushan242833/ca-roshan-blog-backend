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
import { flushViews, pendingViewCount } from "@services/view-buffer";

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

// A real browser's User-Agent: requests without one are not counted.
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function postView(slug: string) {
  return createTestRequest()
    .post(`/api/v1/posts/${slug}/view`)
    .set("Origin", env.FRONTEND_URL)
    .set("User-Agent", BROWSER_USER_AGENT);
}

describe("post view counting", () => {
  beforeEach(async () => {
    await setupIntegrationTest();
    // The view buffer is module state: drop anything an earlier test left
    // (its posts are gone after the truncate, so nothing is counted).
    await flushViews();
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
    it("returns 204 and saves nothing until the buffer is flushed", async () => {
      const post = await createViewablePost(await createAdminId());

      const first = await postView(post.slug).expect(204);
      assert.equal(first.text, "");
      await postView(post.slug).expect(204);
      await postView(post.slug).expect(204);

      assert.equal((await reloadCounters(post)).viewCount, 0);
      assert.equal(pendingViewCount(), 3);

      await flushViews();
      assert.equal((await reloadCounters(post)).viewCount, 3);
      assert.equal(pendingViewCount(), 0);
    });

    it("never changes updated_at", async () => {
      const post = await createViewablePost(await createAdminId());

      await postView(post.slug).expect(204);
      await flushViews();

      const after = await reloadCounters(post);
      assert.equal(after.viewCount, 1);
      assert.equal(after.updatedAt.toISOString(), PAST_UPDATED_AT.toISOString());
    });

    it("returns 204 for an unknown slug and counts nothing", async () => {
      await postView("no-such-post").expect(204);
      await flushViews();
      assert.equal(pendingViewCount(), 0);
    });

    it("returns 204 for a draft and does not count it", async () => {
      const post = await createViewablePost(await createAdminId(), PostStatus.DRAFT);

      await postView(post.slug).expect(204);
      await flushViews();
      assert.equal((await reloadCounters(post)).viewCount, 0);
    });

    it("returns 204 for an archived post and does not count it", async () => {
      const post = await createViewablePost(await createAdminId(), PostStatus.ARCHIVED);

      await postView(post.slug).expect(204);
      await flushViews();
      assert.equal((await reloadCounters(post)).viewCount, 0);
    });

    it("returns 204 for a trashed post and does not count it", async () => {
      const post = await createViewablePost(await createAdminId());
      await post.destroy();

      await postView(post.slug).expect(204);
      await flushViews();
      assert.equal((await reloadCounters(post)).viewCount, 0);
    });

    it("returns 403 without an Origin header", async () => {
      const post = await createViewablePost(await createAdminId());

      await createTestRequest()
        .post(`/api/v1/posts/${post.slug}/view`)
        .set("User-Agent", BROWSER_USER_AGENT)
        .expect(403);
      assert.equal(pendingViewCount(), 0);
    });

    it("returns 403 for a foreign Origin", async () => {
      const post = await createViewablePost(await createAdminId());

      await createTestRequest()
        .post(`/api/v1/posts/${post.slug}/view`)
        .set("Origin", "https://evil.example")
        .set("User-Agent", BROWSER_USER_AGENT)
        .expect(403);
      assert.equal(pendingViewCount(), 0);
    });

    it("returns 204 for crawler, link-preview and script user agents without counting", async () => {
      const post = await createViewablePost(await createAdminId());
      const crawlers = [
        "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
        "Mozilla/5.0 (compatible; bingbot/2.0)",
        "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
        "Baiduspider+(+http://www.baidu.com/search/spider.htm)",
        "Mozilla/5.0 (compatible; Yahoo! Slurp; http://help.yahoo.com/help/us/ysearch/slurp)",
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/120.0.0.0 Safari/537.36",
        "Mozilla/5.0 (Linux; Android 11) Chrome-Lighthouse",
        "WhatsApp/2.23.20.0",
        "TelegramBot (like TwitterBot)",
        "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
        "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)",
        "curl/8.4.0",
        "python-requests/2.31.0",
        "axios/1.6.0",
        "node-fetch/1.0 (+https://github.com/bitinn/node-fetch)",
        "Go-http-client/1.1",
      ];

      for (const userAgent of crawlers) {
        await postView(post.slug).set("User-Agent", userAgent).expect(204);
      }

      assert.equal(pendingViewCount(), 0);
      await flushViews();
      assert.equal((await reloadCounters(post)).viewCount, 0);
    });

    it("returns 204 without a User-Agent and does not count it", async () => {
      const post = await createViewablePost(await createAdminId());

      await createTestRequest()
        .post(`/api/v1/posts/${post.slug}/view`)
        .set("Origin", env.FRONTEND_URL)
        .expect(204);
      assert.equal(pendingViewCount(), 0);
    });

    it(`stops counting after ${VIEW_LIMIT_PER_HOUR} views per hour per post, still answering 204`, async () => {
      const adminId = await createAdminId();
      const limited = await createViewablePost(adminId);
      const other = await createViewablePost(adminId);

      for (let i = 0; i < VIEW_LIMIT_PER_HOUR + 5; i += 1) {
        await postView(limited.slug).expect(204);
      }
      // The budget is per post: the same IP can still count another post.
      await postView(other.slug).expect(204);

      await flushViews();
      assert.equal((await reloadCounters(limited)).viewCount, VIEW_LIMIT_PER_HOUR);
      assert.equal((await reloadCounters(other)).viewCount, 1);
    });
  });
});
