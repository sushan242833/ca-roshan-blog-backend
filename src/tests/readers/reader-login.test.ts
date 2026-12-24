import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "crypto";
import sequelize from "@config/config";
import { env } from "@config/env";
import { Post, PostRead, Reader, ReaderSession, Subscriber } from "@models/index";
import { PostStatus } from "@models/post.model";
import { hashToken } from "@utils/token-hash";
import {
  createTestRequest,
  setupIntegrationTest,
  teardownIntegrationTests,
} from "../setup/test-app";
import { createAdmin, createPost, loginAdmin } from "../setup/test-helpers";
import {
  installTestGoogleVerifier,
  signGoogleIdToken,
  type TestGoogleClaims,
} from "../setup/google-test-tokens";

interface LoginResponseBody {
  success: boolean;
  data: {
    token: string;
    expiresAt: string;
    reader: { name: string; email: string };
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

function postLogin(body: Record<string, unknown>, origin: string | null = env.FRONTEND_URL) {
  const request = createTestRequest().post("/api/v1/reader/login");
  if (origin !== null) request.set("Origin", origin);
  return request.send(body);
}

async function signIn(
  claims: TestGoogleClaims = {},
  extra: Record<string, unknown> = {},
): Promise<LoginResponseBody["data"]> {
  const response = await postLogin({
    credential: signGoogleIdToken(claims),
    ...extra,
  }).expect(200);
  return (response.body as LoginResponseBody).data;
}

function asReader(token: string) {
  return {
    get: (path: string) =>
      createTestRequest().get(path).set("Authorization", `Bearer ${token}`),
    post: (path: string) =>
      createTestRequest().post(path).set("Authorization", `Bearer ${token}`),
    delete: (path: string) =>
      createTestRequest().delete(path).set("Authorization", `Bearer ${token}`),
  };
}

describe("reader login", () => {
  before(() => {
    installTestGoogleVerifier();
  });

  beforeEach(async () => {
    await setupIntegrationTest();
  });

  after(async () => {
    await teardownIntegrationTests();
  });

  describe("POST /api/v1/reader/login", () => {
    it("signs in with a valid Google ID token and returns an opaque 30-day session", async () => {
      const before = Date.now();
      const data = await signIn({
        sub: "google-sub-1",
        email: "reader@example.com",
        name: "Asha Reader",
      });

      assert.match(data.token, /^[a-f0-9]{64}$/, "32 random bytes, hex");
      assert.deepEqual(data.reader, { name: "Asha Reader", email: "reader@example.com" });
      const expiresAt = new Date(data.expiresAt).getTime();
      assert.ok(expiresAt >= before + 30 * DAY_MS - 5_000);
      assert.ok(expiresAt <= Date.now() + 30 * DAY_MS + 5_000);

      const reader = await Reader.findOne({ where: { googleSub: "google-sub-1" } });
      assert.ok(reader);
      assert.equal(reader.email, "reader@example.com");

      // Only the digest is stored, never the token.
      const sessions = await ReaderSession.findAll({ where: { readerId: reader.id } });
      assert.equal(sessions.length, 1);
      assert.equal(sessions[0].tokenHash, hashToken(data.token));
      assert.notEqual(sessions[0].tokenHash, data.token);
    });

    it("rejects a token issued for another client ID", async () => {
      await postLogin({ credential: signGoogleIdToken({ aud: "someone-else.apps.googleusercontent.com" }) })
        .expect(401);
      assert.equal(await Reader.count(), 0);
    });

    it("rejects an expired token", async () => {
      await postLogin({ credential: signGoogleIdToken({ expiresInSeconds: -3600 }) })
        .expect(401);
      assert.equal(await Reader.count(), 0);
    });

    it("rejects a token whose email Google has not verified", async () => {
      await postLogin({ credential: signGoogleIdToken({ email_verified: false }) })
        .expect(401);
      assert.equal(await Reader.count(), 0);
    });

    it("rejects a token from another issuer", async () => {
      await postLogin({ credential: signGoogleIdToken({ iss: "https://evil.example" }) })
        .expect(401);
      assert.equal(await Reader.count(), 0);
    });

    it("rejects a token signed with a key Google did not publish", async () => {
      await postLogin({
        credential: signGoogleIdToken({}, { signWithUnknownKey: true }),
      }).expect(401);
      assert.equal(await Reader.count(), 0);
    });

    it("rejects garbage and a missing credential", async () => {
      await postLogin({ credential: "not-a-jwt" }).expect(401);
      await postLogin({}).expect(400);
    });

    it("returns 403 for a wrong or missing Origin", async () => {
      const credential = signGoogleIdToken();
      await postLogin({ credential }, "https://evil.example").expect(403);
      await postLogin({ credential }, null).expect(403);
      assert.equal(await Reader.count(), 0);
    });

    it("keeps one reader per Google account when its email changes", async () => {
      await signIn({ sub: "google-sub-stable", email: "old@example.com", name: "Old Name" });
      const second = await signIn({
        sub: "google-sub-stable",
        email: "new@example.com",
        name: "New Name",
      });

      assert.deepEqual(second.reader, { name: "New Name", email: "new@example.com" });
      const readers = await Reader.findAll();
      assert.equal(readers.length, 1);
      assert.equal(readers[0].email, "new@example.com");
    });

    it("treats two Google accounts with the same email as two readers", async () => {
      await signIn({ sub: "google-sub-a", email: "shared@example.com" });
      await signIn({ sub: "google-sub-b", email: "shared@example.com" });
      assert.equal(await Reader.count(), 2);
    });

    it("sets consented_at at the first login and never changes it", async () => {
      await signIn({ sub: "google-sub-consent" });
      const past = new Date("2026-01-01T00:00:00.000Z");
      await sequelize.query(
        "UPDATE readers SET consented_at = :past, last_login_at = :past WHERE google_sub = 'google-sub-consent'",
        { replacements: { past } },
      );

      await signIn({ sub: "google-sub-consent" });

      const reader = await Reader.findOne({ where: { googleSub: "google-sub-consent" } });
      assert.equal(reader?.consentedAt.toISOString(), past.toISOString());
      assert.ok((reader?.lastLoginAt.getTime() ?? 0) > past.getTime(), "last_login_at moves");
    });

    it("deletes that reader's expired sessions at sign-in and keeps live ones", async () => {
      const first = await signIn({ sub: "google-sub-cleanup" });
      const reader = await Reader.findOne({ where: { googleSub: "google-sub-cleanup" } });
      assert.ok(reader);
      const expiredHash = hashToken(randomBytes(32).toString("hex"));
      await ReaderSession.create({
        readerId: reader.id,
        tokenHash: expiredHash,
        expiresAt: new Date(Date.now() - DAY_MS),
      });

      // Another reader's expired session is not this login's business.
      const other = await signIn({ sub: "google-sub-other" });
      const otherReader = await Reader.findOne({ where: { googleSub: "google-sub-other" } });
      const otherExpiredHash = hashToken(randomBytes(32).toString("hex"));
      await ReaderSession.create({
        readerId: otherReader!.id,
        tokenHash: otherExpiredHash,
        expiresAt: new Date(Date.now() - DAY_MS),
      });

      await signIn({ sub: "google-sub-cleanup" });

      assert.equal(await ReaderSession.count({ where: { tokenHash: expiredHash } }), 0);
      assert.equal(await ReaderSession.count({ where: { tokenHash: hashToken(first.token) } }), 1);
      assert.equal(await ReaderSession.count({ where: { readerId: reader.id } }), 2);
      assert.equal(await ReaderSession.count({ where: { tokenHash: otherExpiredHash } }), 1);
      assert.ok(other.token);
    });
  });

  describe("newsletter", () => {
    it("does not subscribe a reader who did not tick the box", async () => {
      await signIn({ email: "quiet@example.com" });
      await signIn({ email: "quiet2@example.com" }, { newsletter: false });
      assert.equal(await Subscriber.count(), 0);
    });

    it("subscribes the verified Google email, never one sent by the browser", async () => {
      await signIn(
        { email: "verified@example.com" },
        { newsletter: true, email: "attacker-chosen@example.com" },
      );

      const subscribers = await Subscriber.findAll();
      assert.deepEqual(
        subscribers.map((s) => s.email),
        ["verified@example.com"],
      );
    });
  });

  describe("session routes", () => {
    it("GET /me returns the signed-in reader", async () => {
      const { token } = await signIn({ name: "Me Reader", email: "me@example.com" });

      const response = await asReader(token).get("/api/v1/reader/me").expect(200);
      assert.deepEqual(response.body.data, { name: "Me Reader", email: "me@example.com" });
      assert.equal(response.headers["cache-control"], "private, no-store");
    });

    it("rejects a missing, unknown or expired session", async () => {
      await createTestRequest().get("/api/v1/reader/me").expect(401);
      await asReader(randomBytes(32).toString("hex")).get("/api/v1/reader/me").expect(401);

      const { token } = await signIn();
      await ReaderSession.update(
        { expiresAt: new Date(Date.now() - 1_000) },
        { where: { tokenHash: hashToken(token) } },
      );
      await asReader(token).get("/api/v1/reader/me").expect(401);
    });

    it("sign out ends that session only", async () => {
      const first = await signIn({ sub: "google-sub-two-devices" });
      const second = await signIn({ sub: "google-sub-two-devices" });

      await asReader(first.token).post("/api/v1/reader/logout").expect(200);

      await asReader(first.token).get("/api/v1/reader/me").expect(401);
      await asReader(second.token).get("/api/v1/reader/me").expect(200);
    });

    it("delete removes the reader, every session and the reading history, and keeps the newsletter", async () => {
      const admin = await createAdmin();
      const post = await createPost({
        adminId: admin.admin.id,
        status: PostStatus.PUBLISHED,
        requiresLogin: true,
      });
      const { token } = await signIn(
        { sub: "google-sub-delete", email: "leaving@example.com" },
        { newsletter: true },
      );
      await signIn({ sub: "google-sub-delete", email: "leaving@example.com" });
      await asReader(token).get(`/api/v1/reader/posts/${post.slug}`).expect(200);
      const reader = await Reader.findOne({ where: { googleSub: "google-sub-delete" } });
      assert.ok(reader);
      assert.equal(await PostRead.count({ where: { readerId: reader.id } }), 1);

      await asReader(token).delete("/api/v1/reader/me").expect(200);

      assert.equal(await Reader.count({ where: { id: reader.id } }), 0);
      assert.equal(await ReaderSession.count({ where: { readerId: reader.id } }), 0);
      assert.equal(await PostRead.count({ where: { readerId: reader.id } }), 0);
      await asReader(token).get("/api/v1/reader/me").expect(401);
      // The post itself is untouched, and the subscription stays.
      assert.equal(await Post.count({ where: { id: post.id } }), 1);
      assert.equal(await Subscriber.count({ where: { email: "leaving@example.com" } }), 1);
    });
  });

  describe("readers and admins are separate", () => {
    it("an admin access token fails on every reader route", async () => {
      const admin = await createAdmin();
      const { accessToken } = await loginAdmin(admin);
      const post = await createPost({
        adminId: admin.admin.id,
        status: PostStatus.PUBLISHED,
        requiresLogin: true,
      });
      const as = asReader(accessToken);

      await as.get("/api/v1/reader/me").expect(401);
      await as.post("/api/v1/reader/logout").expect(401);
      await as.delete("/api/v1/reader/me").expect(401);
      await as.get(`/api/v1/reader/posts/${post.slug}`).expect(401);
      await as.get(`/api/v1/reader/posts/${post.slug}/chapters/any`).expect(401);
    });

    it("a reader session token fails on admin routes", async () => {
      const admin = await createAdmin();
      const post = await createPost({ adminId: admin.admin.id });
      const { token } = await signIn();
      const as = asReader(token);

      await as.get("/api/v1/auth/me").expect(401);
      await as.get("/api/v1/posts/admin/list").expect(401);
      await as.get(`/api/v1/posts/admin/${post.id}`).expect(401);
      await as.get("/api/v1/admin/subscribers").expect(401);
      await as.post(`/api/v1/posts/${post.id}/publish`).expect(401);
      await as.delete(`/api/v1/posts/${post.id}`).expect(401);
    });
  });
});
