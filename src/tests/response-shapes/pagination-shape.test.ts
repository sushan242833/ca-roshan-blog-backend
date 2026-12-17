import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PostStatus } from "@models/post.model";
import {
  createTestRequest,
  setupIntegrationTest,
  teardownIntegrationTests,
} from "../setup/test-app";
import {
  createAdmin,
  createPost,
  createSubscriber,
  createTestAuthority,
  createTestNotice,
  loginAdmin,
} from "../setup/test-helpers";

// Pins the serialised list envelope (key order included) of every endpoint
// that builds a pagination block, so a refactor of the builders cannot change
// a single byte of the response.
const EXPECTED_PAGINATION = '{"page":2,"limit":1,"total":3,"totalPages":3}';

function assertEnvelope(data: Record<string, unknown>, keys: string[]): void {
  assert.deepEqual(Object.keys(data), keys);
  assert.equal(JSON.stringify(data.pagination), EXPECTED_PAGINATION);
}

describe("paginated list envelopes", () => {
  beforeEach(async () => {
    await setupIntegrationTest();
  });

  after(async () => {
    await teardownIntegrationTests();
  });

  it("public and admin post lists", async () => {
    const admin = await createAdmin();
    const login = await loginAdmin(admin);
    for (let i = 0; i < 3; i += 1) {
      await createPost({ adminId: admin.admin.id, status: PostStatus.PUBLISHED });
    }

    const pub = await createTestRequest().get("/api/v1/posts?page=2&limit=1").expect(200);
    assertEnvelope(pub.body.data, ["items", "pagination"]);

    const adm = await createTestRequest()
      .get("/api/v1/posts/admin/list?page=2&limit=1")
      .set("Authorization", `Bearer ${login.accessToken}`)
      .expect(200);
    assertEnvelope(adm.body.data, ["items", "pagination"]);
  });

  it("admin subscriber list", async () => {
    const admin = await createAdmin();
    const login = await loginAdmin(admin);
    for (let i = 0; i < 3; i += 1) {
      await createSubscriber();
    }

    const res = await createTestRequest()
      .get("/api/v1/admin/subscribers?page=2&limit=1")
      .set("Authorization", `Bearer ${login.accessToken}`)
      .expect(200);
    assertEnvelope(res.body.data, ["items", "pagination"]);
  });

  it("public and admin notice lists", async () => {
    const admin = await createAdmin();
    const login = await loginAdmin(admin);
    const authority = await createTestAuthority();
    for (let i = 0; i < 3; i += 1) {
      await createTestNotice({ authorityId: authority.id, title: `Notice ${i}` });
    }

    const pub = await createTestRequest().get("/api/v1/notices?page=2&limit=1").expect(200);
    assertEnvelope(pub.body.data, ["pinned", "items", "pagination"]);

    const adm = await createTestRequest()
      .get("/api/v1/admin/notices?page=2&limit=1")
      .set("Authorization", `Bearer ${login.accessToken}`)
      .expect(200);
    assertEnvelope(adm.body.data, ["items", "pagination"]);
  });
});
