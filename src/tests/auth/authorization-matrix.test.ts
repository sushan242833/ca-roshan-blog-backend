import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { env } from "@config/env";
import { Admin } from "@models/index";
import app from "../../app";
import {
  createTestRequest,
  setupIntegrationTest,
  teardownIntegrationTests,
} from "../setup/test-app";
import {
  createAdmin,
  createCategory,
  createPost,
  createTag,
  createTestAuthority,
  createTestNotice,
  kathmanduDate,
  loginAdmin,
} from "../setup/test-helpers";

type Method = "post" | "put" | "patch" | "delete";

interface MutatingEndpoint {
  method: Method;
  /** Built per test run because most paths embed a freshly created id. */
  path: (ids: SeededIds) => string;
  /** A function when the body embeds a seeded id. */
  body?: Record<string, unknown> | ((ids: SeededIds) => Record<string, unknown>);
  /** Expected status for a valid admin token. */
  okStatus: number;
}

interface SeededIds {
  postId: string;
  categoryId: string;
  tagId: string;
  noticeId: string;
  /** Used by the seeded notice, so deleting it would be a 409. */
  authorityId: string;
  /** Used by nothing, so it can be deleted. */
  spareAuthorityId: string;
}

// Every state-changing endpoint the admin surface exposes. The point of the
// table is that adding a route without auth is a test failure, not a discovery
// made in production.
const MUTATING_ENDPOINTS: MutatingEndpoint[] = [
  {
    method: "post",
    path: () => "/api/v1/posts",
    body: { title: "Authz probe", content: "<p>body</p>" },
    okStatus: 201,
  },
  {
    method: "patch",
    path: (ids) => `/api/v1/posts/${ids.postId}`,
    body: { title: "Renamed by authz probe" },
    okStatus: 200,
  },
  {
    method: "post",
    path: (ids) => `/api/v1/posts/${ids.postId}/publish`,
    okStatus: 200,
  },
  {
    method: "post",
    path: (ids) => `/api/v1/posts/${ids.postId}/unpublish`,
    okStatus: 200,
  },
  {
    method: "post",
    path: (ids) => `/api/v1/posts/${ids.postId}/archive`,
    okStatus: 200,
  },
  {
    method: "post",
    path: (ids) => `/api/v1/posts/${ids.postId}/restore`,
    okStatus: 200,
  },
  {
    method: "post",
    path: (ids) => `/api/v1/posts/${ids.postId}/preview-token`,
    okStatus: 200,
  },
  {
    method: "delete",
    path: (ids) => `/api/v1/posts/${ids.postId}`,
    // Soft delete: returns the envelope rather than 204, unlike the taxonomy
    // deletes below.
    okStatus: 200,
  },
  {
    method: "put",
    path: () => "/api/v1/admin/featured-posts",
    body: { slots: [] },
    okStatus: 200,
  },
  {
    method: "post",
    path: () => "/api/v1/categories",
    body: { name: "Authz probe category" },
    okStatus: 201,
  },
  {
    method: "patch",
    path: (ids) => `/api/v1/categories/${ids.categoryId}`,
    body: { name: "Renamed category" },
    okStatus: 200,
  },
  {
    method: "delete",
    path: (ids) => `/api/v1/categories/${ids.categoryId}`,
    okStatus: 204,
  },
  {
    method: "post",
    path: () => "/api/v1/tags",
    body: { name: "Authz probe tag" },
    okStatus: 201,
  },
  {
    method: "patch",
    path: (ids) => `/api/v1/tags/${ids.tagId}`,
    body: { name: "Renamed tag" },
    okStatus: 200,
  },
  {
    method: "delete",
    path: (ids) => `/api/v1/tags/${ids.tagId}`,
    okStatus: 204,
  },
  {
    method: "post",
    path: () => "/api/v1/media/upload",
    // No file attached: a valid admin passes auth and gets the upload
    // middleware's 400. What matters here is that it is not a 401.
    okStatus: 400,
  },
  {
    method: "post",
    path: () => "/api/v1/auth/password",
    // createAdmin's default password, so a valid admin gets a 200.
    body: {
      currentPassword: "SecretPassword123",
      newPassword: "ReplacementPassword123",
    },
    okStatus: 200,
  },
  {
    method: "delete",
    path: () => "/api/v1/media/00000000-0000-4000-8000-000000000000",
    // A valid admin reaches the handler and gets a 404 for the missing asset;
    // what matters here is that it is not a 401.
    okStatus: 404,
  },
  {
    method: "post",
    path: () => "/api/v1/admin/notices",
    body: (ids) => ({
      title: "Authz probe notice",
      format: "TEXT",
      content: "<p>body</p>",
      authorityId: ids.authorityId,
      releasedOn: kathmanduDate(-1),
    }),
    okStatus: 201,
  },
  {
    method: "patch",
    path: (ids) => `/api/v1/admin/notices/${ids.noticeId}`,
    body: { title: "Renamed notice" },
    okStatus: 200,
  },
  {
    method: "post",
    path: (ids) => `/api/v1/admin/notices/${ids.noticeId}/pin`,
    okStatus: 200,
  },
  {
    method: "delete",
    path: (ids) => `/api/v1/admin/notices/${ids.noticeId}/pin`,
    okStatus: 200,
  },
  {
    method: "delete",
    path: (ids) => `/api/v1/admin/notices/${ids.noticeId}`,
    okStatus: 204,
  },
  {
    method: "post",
    path: () => "/api/v1/admin/notice-authorities",
    body: { name: "Authz probe authority", shortName: "AUTHZ" },
    okStatus: 201,
  },
  {
    method: "patch",
    path: (ids) => `/api/v1/admin/notice-authorities/${ids.authorityId}`,
    body: { name: "Renamed authority" },
    okStatus: 200,
  },
  {
    method: "delete",
    path: (ids) => `/api/v1/admin/notice-authorities/${ids.spareAuthorityId}`,
    okStatus: 204,
  },
];

async function seed(adminId: string): Promise<SeededIds> {
  const post = await createPost({ adminId });
  const category = await createCategory();
  const tag = await createTag();
  const authority = await createTestAuthority();
  const spareAuthority = await createTestAuthority({ shortName: "SPARE" });
  const notice = await createTestNotice({ authorityId: authority.id });
  return {
    postId: post.id,
    categoryId: category.id,
    tagId: tag.id,
    noticeId: notice.id,
    authorityId: authority.id,
    spareAuthorityId: spareAuthority.id,
  };
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/**
 * A token that authMiddleware accepts as-is: right claims, right secret, right
 * algorithm, not expired. Each negative test changes exactly one of those, so a
 * 401 can only come from the check that test is about. The control test below
 * proves the unmodified token is accepted.
 */
function validAccessClaims(adminId: string) {
  const iat = nowSeconds();
  return { sub: adminId, type: "access", iat, exp: iat + 15 * 60 };
}

function signValid(
  claims: Record<string, unknown>,
  secret: string = env.JWT_SECRET,
  algorithm: jwt.Algorithm = "HS256",
): string {
  return jwt.sign(claims, secret, { algorithm });
}

function base64Url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function send(
  method: Method,
  path: string,
  body?: MutatingEndpoint["body"],
  ids?: SeededIds,
) {
  const request = createTestRequest()[method](path);
  const resolved = typeof body === "function" && ids ? body(ids) : body;
  return resolved && typeof resolved !== "function" ? request.send(resolved) : request;
}

// One teardown for the whole file: closing the connection inside the first
// describe would leave the second one unable to reconnect.
after(async () => {
  await teardownIntegrationTests();
});

describe("authorization matrix for mutating endpoints", () => {
  beforeEach(async () => {
    await setupIntegrationTest();
  });

  it("rejects every mutating endpoint with no token (401)", async () => {
    const admin = await createAdmin();
    const ids = await seed(admin.admin.id);

    for (const endpoint of MUTATING_ENDPOINTS) {
      const response = await send(
        endpoint.method,
        endpoint.path(ids),
        endpoint.body,
        ids,
      );
      assert.equal(
        response.status,
        401,
        `${endpoint.method.toUpperCase()} ${endpoint.path(ids)} returned ${response.status} without a token`,
      );
    }
  });

  it("rejects every mutating endpoint with a malformed token (401)", async () => {
    const admin = await createAdmin();
    const ids = await seed(admin.admin.id);

    for (const endpoint of MUTATING_ENDPOINTS) {
      const response = await send(
        endpoint.method,
        endpoint.path(ids),
        endpoint.body,
        ids,
      ).set("Authorization", "Bearer not-a-real-token");
      assert.equal(
        response.status,
        401,
        `${endpoint.method.toUpperCase()} ${endpoint.path(ids)} accepted a malformed token`,
      );
    }
  });

  it("accepts the hand-signed control token (so the negatives below isolate one change each)", async () => {
    const admin = await createAdmin();
    const token = signValid(validAccessClaims(admin.admin.id));

    await createTestRequest()
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
  });

  it("rejects a token signed with the wrong secret (401)", async () => {
    const admin = await createAdmin();
    const ids = await seed(admin.admin.id);
    const forged = signValid(validAccessClaims(admin.admin.id), "wrong-secret");

    for (const endpoint of MUTATING_ENDPOINTS) {
      const response = await send(
        endpoint.method,
        endpoint.path(ids),
        endpoint.body,
        ids,
      ).set("Authorization", `Bearer ${forged}`);
      assert.equal(
        response.status,
        401,
        `${endpoint.method.toUpperCase()} ${endpoint.path(ids)} accepted a forged token`,
      );
    }
  });

  it("rejects an expired token (401)", async () => {
    const admin = await createAdmin();
    const ids = await seed(admin.admin.id);
    const now = nowSeconds();
    const expired = signValid({
      ...validAccessClaims(admin.admin.id),
      iat: now - 120,
      exp: now - 60,
    });

    for (const endpoint of MUTATING_ENDPOINTS) {
      const response = await send(
        endpoint.method,
        endpoint.path(ids),
        endpoint.body,
        ids,
      ).set("Authorization", `Bearer ${expired}`);
      assert.equal(
        response.status,
        401,
        `${endpoint.method.toUpperCase()} ${endpoint.path(ids)} accepted an expired token`,
      );
    }
  });

  it("rejects a refresh-typed token signed with the access secret (401)", async () => {
    // Token-type confusion: signed with JWT_SECRET so the signature verifies
    // and only the `type` check can reject it.
    const admin = await createAdmin();
    const ids = await seed(admin.admin.id);
    const refreshTyped = signValid({
      ...validAccessClaims(admin.admin.id),
      type: "refresh",
    });

    for (const endpoint of MUTATING_ENDPOINTS) {
      const response = await send(
        endpoint.method,
        endpoint.path(ids),
        endpoint.body,
        ids,
      ).set("Authorization", `Bearer ${refreshTyped}`);
      assert.equal(
        response.status,
        401,
        `${endpoint.method.toUpperCase()} ${endpoint.path(ids)} accepted a refresh-typed token`,
      );
    }
  });

  it("rejects an unsigned alg:none token (401)", async () => {
    const admin = await createAdmin();
    const ids = await seed(admin.admin.id);
    const unsigned = `${base64Url({ alg: "none", typ: "JWT" })}.${base64Url(
      validAccessClaims(admin.admin.id),
    )}.`;

    for (const endpoint of MUTATING_ENDPOINTS) {
      const response = await send(
        endpoint.method,
        endpoint.path(ids),
        endpoint.body,
        ids,
      ).set("Authorization", `Bearer ${unsigned}`);
      assert.equal(
        response.status,
        401,
        `${endpoint.method.toUpperCase()} ${endpoint.path(ids)} accepted an alg:none token`,
      );
    }
  });

  it("rejects a token signed with the right secret but another algorithm (401)", async () => {
    // HS512 with the real secret: the signature is genuine, so only the
    // algorithms allow-list can reject it.
    const admin = await createAdmin();
    const ids = await seed(admin.admin.id);
    const switched = signValid(
      validAccessClaims(admin.admin.id),
      env.JWT_SECRET,
      "HS512",
    );

    for (const endpoint of MUTATING_ENDPOINTS) {
      const response = await send(
        endpoint.method,
        endpoint.path(ids),
        endpoint.body,
        ids,
      ).set("Authorization", `Bearer ${switched}`);
      assert.equal(
        response.status,
        401,
        `${endpoint.method.toUpperCase()} ${endpoint.path(ids)} accepted an HS512 token`,
      );
    }
  });

  it("accepts every mutating endpoint with a valid admin token", async () => {
    // Proves the rejections above come from the auth check and not from the
    // routes being broken or unmounted.
    for (const endpoint of MUTATING_ENDPOINTS) {
      await setupIntegrationTest();
      const admin = await createAdmin();
      const login = await loginAdmin(admin);
      const ids = await seed(admin.admin.id);

      const response = await send(
        endpoint.method,
        endpoint.path(ids),
        endpoint.body,
        ids,
      ).set("Authorization", `Bearer ${login.accessToken}`);

      assert.equal(
        response.status,
        endpoint.okStatus,
        `${endpoint.method.toUpperCase()} ${endpoint.path(ids)} returned ${response.status} for a valid admin`,
      );
    }
  });

  it("rejects unauthenticated reads of admin-only listings", async () => {
    const adminOnlyReads = [
      "/api/v1/media",
      "/api/v1/admin/subscribers",
      "/api/v1/admin/subscribers/stats",
      "/api/v1/posts/admin/list",
      "/api/v1/posts/admin/stats",
      "/api/v1/posts/admin/00000000-0000-4000-8000-000000000000",
      "/api/v1/media/00000000-0000-4000-8000-000000000000",
      "/api/v1/media/00000000-0000-4000-8000-000000000000/usage",
      "/api/v1/auth/me",
      "/api/v1/admin/featured-posts",
      "/api/v1/admin/notices",
      "/api/v1/admin/notices/stats",
      "/api/v1/admin/notices/00000000-0000-4000-8000-000000000000",
    ];

    for (const path of adminOnlyReads) {
      const response = await createTestRequest().get(path);
      assert.equal(
        response.status,
        401,
        `GET ${path} returned ${response.status} without a token`,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// Route walk: catches a new route that nobody added to the tables above.
// ---------------------------------------------------------------------------

interface ExpressLayer {
  name?: string;
  regexp?: RegExp & { fast_slash?: boolean };
  route?: { path: string; methods: Record<string, boolean> };
  handle?: { stack?: ExpressLayer[] };
}

interface DiscoveredRoute {
  method: string;
  path: string;
}

// Non-GET routes that are public by design. Keep this list short; every entry
// is a route anyone on the internet can call without a token.
const PUBLIC_ROUTES = new Set([
  // Credentials in, tokens out.
  "POST /api/v1/auth/login",
  // Cookie-authenticated, Origin-checked; must work with an expired access token.
  "POST /api/v1/auth/refresh",
  // Ends the session from the refresh cookie; idempotent, always 200.
  "POST /api/v1/auth/logout",
  // Newsletter signup (email-rate-limited, double opt-in).
  "POST /api/v1/subscribers",
  // One-click unsubscribe, authorised by the secret token in the URL.
  "POST /api/v1/subscribers/unsubscribe/:token",
  // Contact form (only mounted when FEATURE_FLAG_CONTACT_PAGE is on).
  "POST /api/v1/contact",
  // Reader view counter: readers have no account. Origin-checked, rate-limited.
  "POST /api/v1/posts/:slug/view",
  // Reader sign-in: a Google ID token in, a reader session out. Origin-checked,
  // rate-limited on failures.
  "POST /api/v1/reader/login",
]);

const PLACEHOLDER_ID = "00000000-0000-4000-8000-000000000000";

// Express 4 keeps a router's mount path only as a compiled regexp, e.g.
// /^\/api\/v1\/auth\/?(?=\/|$)/i. Static mounts (all this app uses) turn back
// into the path by stripping the anchors and unescaping slashes.
function mountPath(layer: ExpressLayer): string {
  if (!layer.regexp || layer.regexp.fast_slash) return "";
  const path = layer.regexp.source
    .replace(/^\^/, "")
    .replace("\\/?(?=\\/|$)", "")
    .replace(/\\\//g, "/");
  if (!/^[/\w-]*$/.test(path)) {
    throw new Error(`Cannot read the mount path from ${layer.regexp.source}`);
  }
  return path;
}

function collectRoutes(stack: ExpressLayer[], prefix = ""): DiscoveredRoute[] {
  const routes: DiscoveredRoute[] = [];
  for (const layer of stack) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods)) {
        // A router's "/" route would otherwise read as "/api/v1/posts/".
        const full = `${prefix}${layer.route.path}`;
        const path = full.length > 1 ? full.replace(/\/$/, "") : full;
        routes.push({ method: method.toUpperCase(), path });
      }
    } else if (layer.name === "router" && layer.handle?.stack) {
      routes.push(...collectRoutes(layer.handle.stack, `${prefix}${mountPath(layer)}`));
    }
  }
  return routes;
}

function isAdminPath(path: string): boolean {
  return path.startsWith("/api/v1/admin/") || path.includes("/admin/");
}

// Reader routes need a reader session, GETs included: they serve the full
// text of locked posts. Only POST /reader/login is public (PUBLIC_ROUTES).
function isReaderPath(path: string): boolean {
  return path.startsWith("/api/v1/reader/");
}

describe("route walk: every protected route rejects a missing token", () => {
  beforeEach(async () => {
    await setupIntegrationTest();
  });

  it("returns 401 without a token on every admin route and every non-public mutating route", async () => {
    const stack = (app as unknown as { _router: { stack: ExpressLayer[] } })._router.stack;
    const routes = collectRoutes(stack);

    // Guards against a silent parsing failure that would make this test vacuous.
    const keys = new Set(routes.map((route) => `${route.method} ${route.path}`));
    for (const known of [
      "POST /api/v1/posts",
      "DELETE /api/v1/media/:id",
      "GET /api/v1/admin/notices",
      "POST /api/v1/admin/notice-authorities",
      "POST /api/v1/auth/login",
      "POST /api/v1/reader/login",
      "GET /api/v1/reader/posts/:slug",
    ]) {
      assert.ok(keys.has(known), `route walk did not find ${known}`);
    }

    const protectedRoutes = routes.filter(
      (route) =>
        !PUBLIC_ROUTES.has(`${route.method} ${route.path}`) &&
        (isAdminPath(route.path) ||
          isReaderPath(route.path) ||
          route.method !== "GET"),
    );
    assert.ok(protectedRoutes.length >= 30, `only ${protectedRoutes.length} protected routes found`);

    for (const route of protectedRoutes) {
      const path = route.path.replace(/:\w+/g, PLACEHOLDER_ID);
      const method = route.method.toLowerCase() as Method | "get";
      const response = await createTestRequest()[method](path);
      assert.equal(
        response.status,
        401,
        `${route.method} ${route.path} returned ${response.status} without a token`,
      );
    }
  });

  it("logout is public: no cookie and no token returns 200 and revokes nothing", async () => {
    const admin = await createAdmin();
    await loginAdmin(admin);

    await createTestRequest()
      .post("/api/v1/auth/logout")
      .set("Origin", env.FRONTEND_URL)
      .expect(200);

    const reloaded = await Admin.findByPk(admin.admin.id);
    assert.notEqual(reloaded?.refreshTokenHash, null);
    assert.equal(reloaded?.sessionsInvalidatedAt ?? null, null);
  });
});
