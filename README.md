# Roshan Blog - Backend

The API behind the Editorial Blog CMS, built with TypeScript, Express and Sequelize on PostgreSQL. It serves posts, chapters, categories, tags, featured posts, media uploads, the newsletter, notices and the contact form, plus admin authentication.

Quick start:

1. Install dependencies:

```bash
cd backend
npm install
```

2. Create a `.env` from `.env.example` and update values.

3. Run in development:

```bash
npm run dev
```

This scaffold uses path aliases defined in `tsconfig.json`. The dev script runs `nodemon`, which watches `src/` for `.ts` changes and restarts `ts-node --files --require tsconfig-paths/register src/index.ts`; `tsconfig-paths/register` resolves the aliases at runtime. `nodemon` and `ts-node` are devDependencies.

## Deployment

Deployment is three ordered steps. The middle one is not optional:

```bash
npm run deploy:build     # npm ci && npm run build && npm prune --omit=dev
npm run deploy:release    # run pending migrations — MUST succeed before start
npm start
```

`render.yaml` wires this up as `buildCommand` / `preDeployCommand` /
`startCommand`. Render runs `preDeployCommand` after the build and before any
new instance serves traffic; a non-zero exit fails the deploy and the previous
version keeps running.

**Migrations are not run on application boot, deliberately.** With more than one
instance, every instance would race to migrate at startup, and a failing
migration would leave the app serving against a schema it does not match rather
than failing the deploy. `deploy:release` is a single release step that exits
non-zero on failure, and additionally takes a Postgres advisory lock so two
concurrent migrators queue instead of interleaving DDL.

`preDeployCommand` requires a paid Render instance type. On the free tier, run
`npm run deploy:release` from the Render Shell after the build and before
promoting the deploy — the same ordering, performed by hand.

`npm ci --omit=dev` on its own is **not** a valid deploy step for this project: `tsc`
lives in `devDependencies`, so a production-only install has nothing to compile
`dist/` with. The `deploy:build` script installs the full tree, compiles, and then
prunes — leaving `node_modules` free of TypeScript, supertest,
nodemon and ts-node while `dist/` is already built.

If your platform builds and runs in separate images (multi-stage Docker), compile in
the build stage and run `npm ci --omit=dev` in the runtime stage, copying `dist/` across.

Note that `tsconfig-paths` is a **runtime** dependency, not a dev one: `npm start`
loads `dist/register-paths.js`, which requires it to resolve the `@config/*`-style
path aliases. Moving it back into `devDependencies` will make a pruned production
install crash on boot.

## Seeding the admin account

`npm run db:seed-admin` (or `db:seed-admin:prod` against an already-built
`dist/`) creates the single admin account. It refuses to run, with a
`Refusing to seed: ...` error, when:

- `ADMIN_EMAIL` or `ADMIN_PASSWORD` is missing, in **any** environment,
  development included. There is no fallback;
- either is still the `.env.example` placeholder (the email is compared
  case-insensitively). Those values are public;
- `DATABASE_URL` is set but `NODE_ENV` is not explicitly `production`. This
  catches a local shell that is pointed at the production database by
  accident. Seed production from the Render Shell, where `NODE_ENV=production`
  is set.

The password must be 12 characters to 72 bytes (UTF-8). bcrypt ignores
anything past 72 bytes, so longer passwords are rejected rather than silently
truncated. If an admin already exists the seeder does nothing.

## Testing

```bash
npm test
```

The integration suite **truncates every table** before each test, so two guards
stop it from touching a real database:

1. **`src/config/env.ts`** throws at load time when `NODE_ENV=test` and
   `DATABASE_URL` is set (in the shell or in `.env`):
   `DATABASE_URL must not be set when NODE_ENV=test; tests use DB_HOST/DB_NAME and a *_test database.`
   Remove or comment out `DATABASE_URL` in `.env` before running tests.
2. **`assertSafeTestDatabase()`** in `src/tests/setup/test-db.ts` runs before
   any database work and refuses when:
   - `DATABASE_URL` is set;
   - `DB_HOST` is not `localhost`, `127.0.0.1` or `::1`, unless
     `ALLOW_REMOTE_TEST_DB=1` is set for a dedicated remote test database;
   - the database name does not contain `test`. Under `NODE_ENV=test` the name
     is `TEST_DB_NAME`, else `DB_NAME` when it already contains `test`, else
     `<DB_NAME>_test`.

## Checking TRUST_PROXY (temporary diagnostic)

`TRUST_PROXY` must equal the number of proxies in front of the app, or the
per-IP rate limits either lump every visitor into one bucket or trust a
spoofed `X-Forwarded-For`. To check it in production:

1. Set `DEBUG_TRUST_PROXY=1` on the service and redeploy or restart.
2. Request `GET /api/v1/health` from a machine whose public IP you know.
3. Read the `[trust-proxy]` log line: `ip` should be your public IP. `ips` and
   `xForwardedFor` show the whole chain; the number of proxy addresses after
   your own IP is the correct `TRUST_PROXY` value.
4. **Set `DEBUG_TRUST_PROXY` back to `0` (or remove it)** and restart. The line
   is logged at most once a minute, but it records client IP addresses and
   should not stay on.

## Feature flags

Flags follow the `FEATURE_FLAG_*` convention: the string `"1"` (or `"true"`) turns a feature **on**; `"0"` or an unset variable turns it **off**. The default when unset is always **off**, so forgetting the variable hides the feature rather than exposing it.

| Flag | Default | Values | Effect |
| --- | --- | --- | --- |
| `FEATURE_FLAG_CONTACT_PAGE` | `0` (off) | `1`/`true` = on, `0`/unset = off | Mounts the `POST /api/v1/contact` endpoint. When off, the route is unmounted and returns 404 — no live endpoint emails the owner. |
| `FEATURE_FLAG_NOTICES` | `0` (off; on under `NODE_ENV=test`) | `1`/`true` = on, `0`/unset = off | Mounts the Notices APIs: `/api/v1/notices`, `/api/v1/notice-authorities`, `/api/v1/admin/notices` and `/api/v1/admin/notice-authorities`. When off, every one of them is unmounted and returns 404. Run the migrations (036–038) before turning it on. |
| `FEATURE_FLAG_READER_LOGIN` | `0` (off; on under `NODE_ENV=test`) | `1`/`true` = on, `0`/unset = off | Mounts the reader APIs under `/api/v1/reader` and enforces each post's "Requires login" switch. When off, every reader route returns 404 and every post is served in full. Requires `GOOGLE_CLIENT_ID`: the server refuses to start with the flag on and no client ID. Run migrations 040-041 before turning it on. |

Both flags have two halves:

- **Backend (this repo) — runtime.** Read in `src/config/env.ts` and used to gate the route mount in `src/app.ts`. Flipping it requires only a **restart**.
- **Frontend — build-time.** Inlined via `next.config.ts` and read through `src/config/features.ts`. Flipping it requires a **rebuild**.

Set each flag to the same value in both `.env` files so the nav links, pages, sitemap entries and API endpoints appear and disappear together.

## API

Full request/response schemas are served by Swagger at `/api/docs` (enabled in development and staging, or anywhere with `ENABLE_SWAGGER=true`). Admin routes require `Authorization: Bearer <access token>`.

### Post view counter

`viewCount` counts readers, not API reads. No `GET` endpoint counts a view: the public pages are ISR-cached for an hour, so a `GET` there is a cache refresh, not a reader. The public site sends one `POST` per visit instead.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/v1/posts/:slug/view` | Public, Origin-checked | Records one view and returns `204` with no body, whatever the slug. `403` when the `Origin` header is not `FRONTEND_URL`. |

- Views are buffered in memory (`src/services/view-buffer.ts`) and saved in one raw `UPDATE ... FROM unnest(...)` at most once an hour and on `SIGTERM`, so readers do not wake the database one by one (Neon sleeps only after 5 idle minutes). An hour with no views writes nothing. Only published, non-deleted posts are counted when the buffer is saved; unknown, draft, archived and trashed slugs are dropped. The `UPDATE` does not set `updated_at` (shown as "Last Updated", the sitemap `lastmod` and the structured data `dateModified`), so a view never changes it.
- **What can be lost:** views since the last successful save, at most about an hour's worth, when the process dies without `SIGTERM` (out of memory, a crash, a forced kill) or the final save at shutdown fails. A failed hourly save keeps the counts and retries. While the service runs, `viewCount` can be up to an hour behind.
- Requests without a `User-Agent`, and crawler, link-preview and script user agents (`bot`, `crawl`, `spider`, `slurp`, `headless`, `lighthouse`, `preview`, `facebookexternalhit`, `embedly`, `whatsapp`, `telegram`, `discord`, `slack`, `curl`, `wget`, `python-requests`, `axios`, `node-fetch`, `go-http`, `okhttp`, `java/`) get `204` without counting.
- `viewLimiter` in `src/middleware/rate-limit.ts` allows 100 views per hour per IP per post (IPv6 grouped by subnet via `ipKeyGenerator`). Over the limit the response is still `204`, but nothing is counted. The limit is in memory, per instance, like the other limiters.
- The route is listed in `PUBLIC_ROUTES` in `src/tests/auth/authorization-matrix.test.ts`.

### Reader login and "Requires login" posts

Behind `FEATURE_FLAG_READER_LOGIN`. The blog stays open to everyone. A post the admin marks **Requires login** (`requiresLogin`) shows a preview to anonymous visitors, who continue with Google to read the rest. Readers are kept apart from admins: own tables (`readers`, `reader_sessions`, `post_reads`), own middleware (`readerAuthMiddleware`), own tokens. An admin access token is rejected on every reader route and a reader token on every admin route.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/v1/reader/login` | Public, Origin-checked | Body `{ credential, newsletter? }`: a Google ID token. Returns `{ token, expiresAt, reader: { name, email } }`. |
| `GET` | `/api/v1/reader/me` | Reader | Name and email. |
| `POST` | `/api/v1/reader/logout` | Reader | Ends this session. |
| `DELETE` | `/api/v1/reader/me` | Reader | Deletes the reader, all sessions and the reading history. A newsletter subscription is kept. |
| `GET` | `/api/v1/reader/posts/:slug` | Reader | The full post, PDF link included. |
| `GET` | `/api/v1/reader/posts/:slug/chapters/:chapterId` | Reader | One chapter in full. |

**Login.** The ID token is verified with `google-auth-library` (signature, audience = `GOOGLE_CLIENT_ID`, issuer, expiry), and Google must have verified the email. Readers are identified by Google's `sub`, never by email, so a changed Gmail address stays one reader. `consented_at` is set at the first login and never changed. Verification sits behind the `GoogleTokenVerifier` interface (`src/modules/readers/google-token-verifier.ts`); tests give the real verifier locally generated keys instead of Google's.

**Sessions.** 32 random bytes, hex, valid for 30 days, sent as `Authorization: Bearer <token>`. Only the SHA-256 digest (`hashToken`) is stored. Not a JWT and not a cookie: the frontend and API may be on different sites, where Safari drops third-party cookies. A reader's expired sessions are deleted each time they sign in.

**Rate limit.** `readerLoginLimiter`: 20 failed sign-ins per 15 minutes per IP. Successful sign-ins are not counted, because many readers can share one mobile network address.

**Newsletter.** Only when the reader ticked the box, and always with the email Google verified. An email in the request body is ignored.

**What public responses contain for a locked post** (`src/utils/locked-content.ts`):

- `GET /posts/:slug` and a short post's `GET /posts/:slug/chapters`: `content` is a preview of whole top-level blocks, with file links left out. It shows at most 50 words, whatever the article's length. Words are counted in the visible text only, in any script (English and Nepali alike), and the preview never goes over the limit. `locked: true`.
- A post with chapters: the contents page and the first chapter are free. Every other chapter returns its title and excerpt with `html: ""` and `locked: true`.
- `pdfUrl` and `pdfLabel` are `null` on every public response for a locked post: detail, chapters, lists, search and featured.
- Admin endpoints and draft preview links return everything.
- Search still matches words in the locked text, which helps readers find the post; the text itself is never returned.

**Reading history.** Reader routes return only published, non-deleted posts (404 otherwise) with `Cache-Control: private, no-store`. Opening a post that requires login records it in `post_reads` with one upsert: one row per reader and post, `last_read_at` always moves, and `read_count` rises only when the previous read is more than 30 minutes old (the same visit rule as the view counter). Free posts are not recorded. Recording a read never changes the post's `updated_at`.

#### Admin: readers and what they read

Also behind `FEATURE_FLAG_READER_LOGIN` (off: 404). Admin access token required; a reader token gets 401. Every response, errors included, is sent with `Cache-Control: private, no-store`. No response carries `google_sub`, session data or token hashes. Code: `src/modules/readers/admin-reader.*`.

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/v1/admin/readers` | Paginated (`page`, `limit`). `search` matches name or email, ignoring case; `%` and `_` are plain characters. `sort`: `newest` (default), `lastSignIn`, `mostRead`. |
| `GET` | `/api/v1/admin/readers/stats` | `{ total, newLast30Days, activeLast30Days }`. Active means signed in or read a locked post in the last 30 days. |
| `GET` | `/api/v1/admin/readers/export` | CSV of every reader matching `search`: Name, Email, First sign-in, Last sign-in (Nepal time), Posts read, Newsletter subscriber (Yes/No). UTF-8 BOM, every value quoted, a leading `'` before values starting with `=`, `+`, `-`, `@`, tab or carriage return. |
| `GET` | `/api/v1/admin/readers/:id` | The reader and every post they read: read count, first and last read, and the post's current status, `requiresLogin` and `trashed`. |
| `DELETE` | `/api/v1/admin/readers/:id` | Removes the reader, their sessions and reading history (privacy requests). A newsletter subscription is kept. |
| `GET` | `/api/v1/admin/reader-posts` | Posts that require login (not trashed) plus any post with reading history, with `uniqueReaders` and `totalReads`. Most-read first. |
| `GET` | `/api/v1/admin/reader-posts/:postId/readers` | `{ post, items, pagination }`: who read the post, most recent first. |

- **Newsletter subscriber** means an `ACTIVE`, not soft-deleted subscriber whose email matches the reader's, ignoring case. It is an `EXISTS` check, so it can never repeat a row or change "posts read". Signing in is not agreement to receive marketing email: email only readers marked as subscribers.
- **Reading history is kept** when a post is later unpublished, unlocked or moved to the trash; the post's state is reported with it. Permanently deleting a post removes its reads.
- **Audit log:** `readers.export` (who exported, no reader data) and `readers.delete` (the reader id only, never the name or email).
- **Queries:** raw SQL with every value passed as a replacement; only the three fixed sort clauses are written into the query. `post_reads` is indexed on `post_id` (migration 041).

### Home page featured posts

The home page "Featured Insights" section has six fixed slots. A post holds at most one slot, and its slot number is exposed as `featuredPosition` (1-6, or `null`) on every post response.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/v1/posts/featured` | Public | Published featured posts. Slotted posts come first in slot order, then the remaining featured posts newest-first. `limit` defaults to and is capped at 6. |
| `GET` | `/api/v1/admin/featured-posts` | Admin | `{ slots: [{ position, post }] }`: always six entries in position order, with `post: null` for an empty slot. |
| `PUT` | `/api/v1/admin/featured-posts` | Admin | Replaces the whole layout in one transaction. Body: `{ slots: [{ position, postId }] }`. Returns the same shape as the `GET`. |

`PUT` rules:

- At most 6 entries. Positions must be unique integers from 1 to 6, and a post may appear only once. Positions left out, or sent with `postId: null`, become empty.
- Every `postId` must belong to an existing, published, non-deleted post. Otherwise the request fails with `400 VALIDATION_ERROR` and the previous layout is kept.
- Slotted posts are set to `featured = true`. A post that loses its slot keeps its `featured` flag, which the hero fallback still reads.

Slots are cleared automatically when a post is unpublished, archived or deleted, or when `featured` is set to `false` through `PATCH /api/v1/posts/:id`. Republishing or restoring a post does not give it its slot back.
