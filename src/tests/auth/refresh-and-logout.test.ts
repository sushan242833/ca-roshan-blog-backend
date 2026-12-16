import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { env } from "@config/env";
import { Admin } from "@models/index";
import { refreshCookieOptions } from "@controllers/auth.controller";
import {
  createTestRequest,
  setupIntegrationTest,
  teardownIntegrationTests,
} from "../setup/test-app";
import {
  createAdmin,
  extractRefreshCookie,
  loginAdmin,
} from "../setup/test-helpers";

interface RefreshResponseBody {
  success: boolean;
  data: { accessToken: string };
}

function refresh(cookie?: string, origin: string | null = env.FRONTEND_URL) {
  const request = createTestRequest().post("/api/v1/auth/refresh");
  if (origin !== null) request.set("Origin", origin);
  if (cookie) request.set("Cookie", cookie);
  return request;
}

function logout(
  options: { cookie?: string; accessToken?: string; origin?: string | null } = {},
) {
  const origin = options.origin === undefined ? env.FRONTEND_URL : options.origin;
  const request = createTestRequest().post("/api/v1/auth/logout");
  if (origin !== null) request.set("Origin", origin);
  if (options.cookie) request.set("Cookie", options.cookie);
  if (options.accessToken) {
    request.set("Authorization", `Bearer ${options.accessToken}`);
  }
  return request;
}

function setCookieHeaders(response: { headers: Record<string, unknown> }): string[] {
  const value = response.headers["set-cookie"];
  return Array.isArray(value) ? (value as string[]) : value ? [value as string] : [];
}

function assertRefreshCookieCleared(response: { headers: Record<string, unknown> }) {
  const cleared = setCookieHeaders(response).find((header) =>
    header.startsWith("refreshToken=;"),
  );
  assert.ok(cleared, "expected the refresh cookie to be cleared");
  assert.match(cleared, /Expires=Thu, 01 Jan 1970/);
}

describe("auth refresh and logout", () => {
  beforeEach(async () => {
    await setupIntegrationTest();
  });

  after(async () => {
    await teardownIntegrationTests();
  });

  describe("Origin check", () => {
    it("rejects /auth/refresh without an Origin header (403)", async () => {
      const admin = await createAdmin();
      const { refreshCookie } = await loginAdmin(admin);
      await refresh(refreshCookie, null).expect(403);
    });

    it("rejects /auth/refresh from a foreign Origin (403)", async () => {
      const admin = await createAdmin();
      const { refreshCookie } = await loginAdmin(admin);
      await refresh(refreshCookie, "https://evil.example").expect(403);
    });

    it("rejects /auth/logout without an Origin header (403)", async () => {
      await logout({ origin: null }).expect(403);
    });

    it("rejects /auth/logout from a foreign Origin (403)", async () => {
      const admin = await createAdmin();
      const { refreshCookie } = await loginAdmin(admin);
      await logout({ cookie: refreshCookie, origin: "https://evil.example" }).expect(403);

      // The rejected request revoked nothing.
      await refresh(refreshCookie).expect(200);
    });
  });

  describe("rotation", () => {
    it("issues a new access token and a new refresh cookie", async () => {
      const admin = await createAdmin();
      const { refreshCookie } = await loginAdmin(admin);

      const response = await refresh(refreshCookie).expect(200);
      const body = response.body as RefreshResponseBody;
      assert.equal(typeof body.data.accessToken, "string");

      const rotated = extractRefreshCookie(setCookieHeaders(response));
      assert.ok(rotated, "expected a rotated refresh cookie");
      assert.notEqual(rotated, refreshCookie);

      await createTestRequest()
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${body.data.accessToken}`)
        .expect(200);
    });

    it("rejects the old refresh token after rotation", async () => {
      const admin = await createAdmin();
      const { refreshCookie } = await loginAdmin(admin);

      const response = await refresh(refreshCookie).expect(200);
      const rotated = extractRefreshCookie(setCookieHeaders(response));
      assert.ok(rotated);

      await refresh(refreshCookie).expect(401);
      // The current one still works.
      await refresh(rotated).expect(200);
    });

    it("rejects a request with no refresh cookie (401)", async () => {
      await refresh().expect(401);
    });

    it("rejects an access token presented as the refresh cookie", async () => {
      const admin = await createAdmin();
      const { accessToken } = await loginAdmin(admin);
      await refresh(`refreshToken=${accessToken}`).expect(401);
    });

    it("rejects refresh for an inactive admin", async () => {
      const admin = await createAdmin();
      const { refreshCookie } = await loginAdmin(admin);
      await Admin.update({ isActive: false }, { where: { id: admin.admin.id } });

      await refresh(refreshCookie).expect(401);
    });
  });

  describe("revocation", () => {
    it("logout with only the refresh cookie revokes the session", async () => {
      // The access token is deliberately not sent: this is the expired-token
      // case that used to leave the session alive.
      const admin = await createAdmin();
      const { refreshCookie } = await loginAdmin(admin);

      const response = await logout({ cookie: refreshCookie }).expect(200);
      assertRefreshCookieCleared(response);

      const reloaded = await Admin.findByPk(admin.admin.id);
      assert.equal(reloaded?.refreshTokenHash, null);
      assert.ok(reloaded?.sessionsInvalidatedAt instanceof Date);

      await refresh(refreshCookie).expect(401);
    });

    it("logout with an expired access token and the cookie still revokes", async () => {
      const admin = await createAdmin();
      const { refreshCookie } = await loginAdmin(admin);
      const now = Math.floor(Date.now() / 1000);
      const expired = jwt.sign(
        { sub: admin.admin.id, type: "access", iat: now - 120, exp: now - 60 },
        env.JWT_SECRET,
        { algorithm: "HS256" },
      );

      await logout({ cookie: refreshCookie, accessToken: expired }).expect(200);
      await refresh(refreshCookie).expect(401);
    });

    it("logout with only a valid access token revokes the session", async () => {
      const admin = await createAdmin();
      const { accessToken, refreshCookie } = await loginAdmin(admin);

      await logout({ accessToken }).expect(200);

      const reloaded = await Admin.findByPk(admin.admin.id);
      assert.equal(reloaded?.refreshTokenHash, null);
      await refresh(refreshCookie).expect(401);
    });

    it("logout with no cookie and no token returns 200 and revokes nothing", async () => {
      const admin = await createAdmin();
      const { refreshCookie } = await loginAdmin(admin);

      const response = await logout().expect(200);
      assert.deepEqual(response.body, { success: true });
      assertRefreshCookieCleared(response);

      const reloaded = await Admin.findByPk(admin.admin.id);
      assert.notEqual(reloaded?.refreshTokenHash, null);
      assert.equal(reloaded?.sessionsInvalidatedAt ?? null, null);
      await refresh(refreshCookie).expect(200);
    });

    it("logout with a garbage cookie returns 200 and revokes nothing", async () => {
      const admin = await createAdmin();
      const { refreshCookie } = await loginAdmin(admin);

      await logout({ cookie: "refreshToken=garbage" }).expect(200);
      await refresh(refreshCookie).expect(200);
    });

    it("password change revokes the refresh token", async () => {
      const admin = await createAdmin();
      const { accessToken, refreshCookie } = await loginAdmin(admin);

      await createTestRequest()
        .post("/api/v1/auth/password")
        .set("Authorization", `Bearer ${accessToken}`)
        .send({
          currentPassword: admin.password,
          newPassword: "ReplacementPassword123",
        })
        .expect(200);

      await refresh(refreshCookie).expect(401);
    });
  });

  describe("cookie attributes", () => {
    it("sets the refresh cookie HttpOnly, SameSite=Lax, Path=/, Max-Age 7 days outside production", async () => {
      const admin = await createAdmin();
      const response = await createTestRequest()
        .post("/api/v1/auth/login")
        .send({ email: admin.email, password: admin.password })
        .expect(200);

      const cookie = setCookieHeaders(response).find((header) =>
        header.startsWith("refreshToken="),
      );
      assert.ok(cookie);
      assert.match(cookie, /; HttpOnly/);
      assert.match(cookie, /; SameSite=Lax/);
      assert.match(cookie, /; Path=\//);
      assert.match(cookie, /; Max-Age=604800/);
    });

    it("keeps the same attributes on the rotated cookie", async () => {
      const admin = await createAdmin();
      const { refreshCookie } = await loginAdmin(admin);
      const response = await refresh(refreshCookie).expect(200);

      const cookie = setCookieHeaders(response).find((header) =>
        header.startsWith("refreshToken="),
      );
      assert.ok(cookie);
      assert.match(cookie, /; HttpOnly/);
      assert.match(cookie, /; SameSite=Lax/);
      assert.match(cookie, /; Max-Age=604800/);
    });

    it("uses Secure and SameSite=None in production", () => {
      // The production branch cannot be reached through the app under
      // NODE_ENV=test, so the option builder is checked directly.
      assert.deepEqual(refreshCookieOptions(true), {
        httpOnly: true,
        secure: true,
        sameSite: "none",
        path: "/",
      });
      assert.deepEqual(refreshCookieOptions(false), {
        httpOnly: true,
        secure: false,
        sameSite: "lax",
        path: "/",
      });
    });
  });
});
