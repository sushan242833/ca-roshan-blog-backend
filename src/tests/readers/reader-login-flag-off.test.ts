import "./flag-off-env";
import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { env } from "@config/env";
import { PostStatus } from "@models/post.model";
import {
  createTestRequest,
  setupIntegrationTest,
  teardownIntegrationTests,
} from "../setup/test-app";
import { createAdmin, createPost } from "../setup/test-helpers";

const SECRET = "flag-off-plain-text-7781";
const PDF_URL = "https://res.cloudinary.com/demo/raw/upload/v1/flag-off.pdf";

describe("FEATURE_FLAG_READER_LOGIN off", () => {
  beforeEach(async () => {
    await setupIntegrationTest();
  });

  after(async () => {
    await teardownIntegrationTests();
  });

  it("is really off in this process", () => {
    assert.equal(env.FEATURE_FLAG_READER_LOGIN, false);
  });

  it("serves a post marked Requires login in full, PDF link included", async () => {
    const admin = await createAdmin();
    const content = `<p>${"word ".repeat(400)}</p><p>${SECRET}</p>`;
    const post = await createPost({
      adminId: admin.admin.id,
      status: PostStatus.PUBLISHED,
      content,
      requiresLogin: true,
      pdfUrl: PDF_URL,
    });

    const detail = await createTestRequest().get(`/api/v1/posts/${post.slug}`).expect(200);
    assert.equal(detail.body.data.content, content);
    assert.equal(detail.body.data.requiresLogin, false);
    assert.equal(detail.body.data.locked, false);
    assert.equal(detail.body.data.pdfUrl, PDF_URL);

    const index = await createTestRequest()
      .get(`/api/v1/posts/${post.slug}/chapters`)
      .expect(200);
    assert.ok(index.text.includes(SECRET));

    const list = await createTestRequest().get("/api/v1/posts").expect(200);
    assert.equal(list.body.data.items[0].pdfUrl, PDF_URL);
  });

  it("unmounts every reader route", async () => {
    await createTestRequest()
      .post("/api/v1/reader/login")
      .set("Origin", env.FRONTEND_URL)
      .send({ credential: "x" })
      .expect(404);
    await createTestRequest().get("/api/v1/reader/me").expect(404);
    await createTestRequest().post("/api/v1/reader/logout").expect(404);
    await createTestRequest().delete("/api/v1/reader/me").expect(404);
    await createTestRequest().get("/api/v1/reader/posts/any").expect(404);
    await createTestRequest().get("/api/v1/reader/posts/any/chapters/one").expect(404);
  });
});
