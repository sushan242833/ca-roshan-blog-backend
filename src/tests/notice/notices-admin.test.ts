import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { AuditLog, Media, Notice } from "@models/index";
import { NoticeFormat, NoticeStatus } from "@modules/notices/notice.model";
import {
  createTestRequest,
  setupIntegrationTest,
  teardownIntegrationTests,
} from "../setup/test-app";
import {
  createAdmin,
  createTestAuthority,
  createTestMedia,
  createTestNotice,
  kathmanduDate,
  loginAdmin,
} from "../setup/test-helpers";

const ENDPOINT = "/api/v1/admin/notices";
const HOUR = 60 * 60 * 1000;

interface AdminNotice {
  id: string;
  slug: string;
  title: string;
  format: string;
  content: string | null;
  summary: string | null;
  referenceNo: string | null;
  releasedOn: string;
  postedAt: string | null;
  isPinned: boolean;
  isEffectivelyPinned: boolean;
  status: string;
  displayStatus: string;
  pinnedAt: string | null;
  pinUntil: string | null;
  media: { id: string; mimeType: string } | null;
  attachments: { id: string }[];
  authority: { id: string; slug: string };
}

interface NoticeBody {
  success: boolean;
  data: AdminNotice;
}

interface ErrorBody {
  success: boolean;
  error: { code: string; details?: { field: string; message: string }[] };
}

interface ListBody {
  success: boolean;
  data: {
    items: AdminNotice[];
    pagination: { total: number };
  };
}

interface Context {
  token: string;
  authorityId: string;
}

async function setup(): Promise<Context> {
  const admin = await createAdmin();
  const login = await loginAdmin(admin);
  const authority = await createTestAuthority();
  return { token: login.accessToken, authorityId: authority.id };
}

function post(context: Context, body: Record<string, unknown>) {
  return createTestRequest()
    .post(ENDPOINT)
    .set("Authorization", `Bearer ${context.token}`)
    .send({ authorityId: context.authorityId, releasedOn: kathmanduDate(-1), ...body });
}

function patch(context: Context, id: string, body: Record<string, unknown>) {
  return createTestRequest()
    .patch(`${ENDPOINT}/${id}`)
    .set("Authorization", `Bearer ${context.token}`)
    .send(body);
}

function get(context: Context, path: string) {
  return createTestRequest().get(path).set("Authorization", `Bearer ${context.token}`);
}

async function created(context: Context, body: Record<string, unknown>): Promise<AdminNotice> {
  const response = await post(context, body);
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return (response.body as NoticeBody).data;
}

function textNotice(title = "Text notice"): Record<string, unknown> {
  return { title, format: "TEXT", content: "<p>Body text</p>" };
}

async function expectFieldError(
  request: ReturnType<typeof post>,
  field: string,
): Promise<void> {
  const response = await request;
  assert.equal(response.status, 400, JSON.stringify(response.body));
  const body = response.body as ErrorBody;
  assert.equal(body.error.code, "VALIDATION_ERROR");
  assert.ok(
    body.error.details?.some((issue) => issue.field === field),
    `expected an issue on ${field}, got ${JSON.stringify(body.error.details)}`,
  );
}

async function auditCount(action: string): Promise<number> {
  return AuditLog.count({ where: { action } });
}

describe("admin notices API", () => {
  beforeEach(async () => {
    await setupIntegrationTest();
  });

  after(async () => {
    await teardownIntegrationTests();
  });

  describe("create per format", () => {
    it("creates a PDF notice as a draft by default", async () => {
      const context = await setup();
      const pdf = await createTestMedia();

      const notice = await created(context, {
        title: "VAT Circular 2083",
        format: "PDF",
        mediaId: pdf.id,
        summary: "  New VAT filing rules  ",
        referenceNo: "IRD/VAT/12",
      });

      assert.equal(notice.format, "PDF");
      assert.equal(notice.status, "DRAFT");
      assert.equal(notice.displayStatus, "DRAFT");
      assert.equal(notice.postedAt, null);
      assert.equal(notice.slug, "vat-circular-2083");
      assert.equal(notice.media?.id, pdf.id);
      assert.equal(notice.content, null);
      assert.equal(notice.summary, "New VAT filing rules");
      assert.equal(notice.referenceNo, "IRD/VAT/12");
      assert.equal(notice.authority.id, context.authorityId);
    });

    it("creates an IMAGE notice", async () => {
      const context = await setup();
      const image = await createTestMedia({ mimeType: "image/webp" });
      const notice = await created(context, {
        title: "Holiday notice",
        format: "IMAGE",
        mediaId: image.id,
      });
      assert.equal(notice.format, "IMAGE");
      assert.equal(notice.media?.id, image.id);
    });

    it("creates a TEXT notice with sanitised content and ordered attachments", async () => {
      const context = await setup();
      const pdf = await createTestMedia();
      const image = await createTestMedia({ mimeType: "image/png" });

      const notice = await created(context, {
        title: "Directive",
        format: "TEXT",
        content: '<p>Read this</p><script>alert("x")</script>',
        attachmentMediaIds: [image.id, pdf.id],
      });

      assert.equal(notice.format, "TEXT");
      assert.equal(notice.media, null);
      assert.ok(notice.content?.includes("Read this"));
      assert.ok(!notice.content?.includes("script"));
      assert.deepEqual(
        notice.attachments.map((attachment) => attachment.id),
        [image.id, pdf.id],
      );
    });
  });

  describe("format rules (R5)", () => {
    it("requires a PDF file for PDF and an image for IMAGE", async () => {
      const context = await setup();
      const pdf = await createTestMedia();
      const image = await createTestMedia({ mimeType: "image/jpeg" });

      await expectFieldError(post(context, { title: "x", format: "PDF" }), "mediaId");
      await expectFieldError(
        post(context, { title: "x", format: "PDF", mediaId: image.id }),
        "mediaId",
      );
      await expectFieldError(
        post(context, { title: "x", format: "IMAGE", mediaId: pdf.id }),
        "mediaId",
      );
      await expectFieldError(
        post(context, {
          title: "x",
          format: "PDF",
          mediaId: "11111111-1111-4111-8111-111111111111",
        }),
        "mediaId",
      );
    });

    it("refuses a soft-deleted media file", async () => {
      const context = await setup();
      const pdf = await createTestMedia();
      await pdf.destroy();
      await expectFieldError(
        post(context, { title: "x", format: "PDF", mediaId: pdf.id }),
        "mediaId",
      );
    });

    it("requires readable text for a TEXT notice", async () => {
      const context = await setup();
      await expectFieldError(post(context, { title: "x", format: "TEXT" }), "content");
      await expectFieldError(
        post(context, { title: "x", format: "TEXT", content: "<p> &nbsp; </p>" }),
        "content",
      );
      await expectFieldError(
        post(context, { title: "x", format: "TEXT", content: "<script>only()</script>" }),
        "content",
      );
    });

    it("allows attachments only on TEXT notices, and only PDFs or images", async () => {
      const context = await setup();
      const pdf = await createTestMedia();
      const other = await createTestMedia();

      await expectFieldError(
        post(context, {
          title: "x",
          format: "PDF",
          mediaId: pdf.id,
          attachmentMediaIds: [other.id],
        }),
        "attachmentMediaIds",
      );
      await expectFieldError(
        post(context, {
          ...textNotice(),
          attachmentMediaIds: ["22222222-2222-4222-8222-222222222222"],
        }),
        "attachmentMediaIds[0]",
      );

      const six = await Promise.all(Array.from({ length: 6 }, () => createTestMedia()));
      await expectFieldError(
        post(context, { ...textNotice(), attachmentMediaIds: six.map((m) => m.id) }),
        "attachmentMediaIds",
      );
    });

    it("replaces attachments as a whole and clears what a new format does not use", async () => {
      const context = await setup();
      const first = await createTestMedia();
      const second = await createTestMedia({ mimeType: "image/png" });
      const pdf = await createTestMedia();

      const notice = await created(context, {
        ...textNotice(),
        attachmentMediaIds: [first.id],
      });

      const replaced = (
        (await patch(context, notice.id, { attachmentMediaIds: [second.id] }).expect(200))
          .body as NoticeBody
      ).data;
      assert.deepEqual(
        replaced.attachments.map((attachment) => attachment.id),
        [second.id],
      );

      const asPdf = (
        (await patch(context, notice.id, { format: "PDF", mediaId: pdf.id }).expect(200))
          .body as NoticeBody
      ).data;
      assert.equal(asPdf.content, null);
      assert.deepEqual(asPdf.attachments, []);
      const stored = await Notice.findByPk(notice.id);
      assert.equal(stored?.content, null);

      const backToText = (
        (await patch(context, notice.id, {
          format: "TEXT",
          content: "<p>Back to text</p>",
        }).expect(200)).body as NoticeBody
      ).data;
      assert.equal(backToText.media, null);
      assert.equal((await Notice.findByPk(notice.id))?.mediaId, null);
    });

    it("rejects an unknown authority", async () => {
      const context = await setup();
      await expectFieldError(
        post(context, {
          ...textNotice(),
          authorityId: "33333333-3333-4333-8333-333333333333",
        }),
        "authorityId",
      );
    });
  });

  describe("release date (R4)", () => {
    it("rejects a release date in the future", async () => {
      const context = await setup();
      await expectFieldError(
        post(context, { ...textNotice(), releasedOn: kathmanduDate(1) }),
        "releasedOn",
      );
    });

    it("rejects a release date after the posted date", async () => {
      const context = await setup();
      // Posted on cannot be backdated through the API, so the earlier posted
      // date comes from a stored notice.
      const notice = await createTestNotice({
        authorityId: context.authorityId,
        releasedOn: kathmanduDate(-10),
        postedAt: new Date(Date.now() - 5 * 24 * HOUR),
      });
      await expectFieldError(
        patch(context, notice.id, { releasedOn: kathmanduDate(-1) }),
        "releasedOn",
      );
    });

    it("accepts a notice released today and published now", async () => {
      const context = await setup();
      const notice = await created(context, {
        ...textNotice(),
        releasedOn: kathmanduDate(0),
        status: "PUBLISHED",
      });
      assert.equal(notice.releasedOn, kathmanduDate(0));
    });

    it("rejects malformed dates at the shape layer", async () => {
      const context = await setup();
      await expectFieldError(
        post(context, { ...textNotice(), releasedOn: "2026-02-30" }),
        "releasedOn",
      );
      await expectFieldError(
        post(context, { ...textNotice(), postedAt: "2026-01-01 10:00" }),
        "postedAt",
      );
    });
  });

  describe("publishing (R6)", () => {
    it("sets postedAt and firstPublishedAt when published without a time", async () => {
      const context = await setup();
      const before = Date.now();
      const notice = await created(context, { ...textNotice(), status: "PUBLISHED" });

      assert.equal(notice.status, "PUBLISHED");
      assert.equal(notice.displayStatus, "PUBLISHED");
      assert.ok(notice.postedAt);
      assert.ok(Math.abs(new Date(notice.postedAt).getTime() - before) < 60_000);

      const stored = await Notice.findByPk(notice.id);
      assert.ok(stored?.firstPublishedAt);
      assert.equal(await auditCount("notice.publish"), 1);
    });

    it("sets firstPublishedAt once, on the first publish", async () => {
      const context = await setup();
      const notice = await created(context, textNotice());
      assert.equal((await Notice.findByPk(notice.id))?.firstPublishedAt, null);

      await patch(context, notice.id, { status: "PUBLISHED" }).expect(200);
      const first = (await Notice.findByPk(notice.id))?.firstPublishedAt;
      assert.ok(first);

      await patch(context, notice.id, { status: "DRAFT" }).expect(200);
      await patch(context, notice.id, { status: "PUBLISHED" }).expect(200);
      const again = (await Notice.findByPk(notice.id))?.firstPublishedAt;
      assert.equal(again?.getTime(), first.getTime());
      assert.equal(await auditCount("notice.publish"), 2);
    });

    it("schedules a notice published with a future postedAt", async () => {
      const context = await setup();
      const postedAt = new Date(Date.now() + 2 * 24 * HOUR).toISOString();
      const notice = await created(context, {
        ...textNotice(),
        status: "PUBLISHED",
        postedAt,
      });
      assert.equal(notice.status, "PUBLISHED");
      assert.equal(notice.displayStatus, "SCHEDULED");
      await createTestRequest().get(`/api/v1/notices/${notice.slug}`).expect(404);
    });
  });

  describe("posted on", () => {
    const MINUTE = 60 * 1000;

    async function expectPostedAtError(
      request: ReturnType<typeof post>,
      message: string,
    ): Promise<void> {
      const response = await request;
      assert.equal(response.status, 400, JSON.stringify(response.body));
      const body = response.body as ErrorBody;
      assert.equal(body.error.code, "VALIDATION_ERROR");
      assert.ok(
        body.error.details?.some(
          (issue) => issue.field === "postedAt" && issue.message === message,
        ),
        `expected "${message}" on postedAt, got ${JSON.stringify(body.error.details)}`,
      );
    }

    it("rejects a postedAt in the past on create", async () => {
      const context = await setup();
      await expectPostedAtError(
        post(context, {
          ...textNotice(),
          status: "PUBLISHED",
          postedAt: new Date(Date.now() - 10 * MINUTE).toISOString(),
        }),
        "Posted on cannot be in the past.",
      );
      assert.equal(await Notice.count(), 0);
    });

    it("allows two minutes of clock tolerance", async () => {
      const context = await setup();
      const notice = await created(context, {
        ...textNotice(),
        status: "PUBLISHED",
        postedAt: new Date(Date.now() - MINUTE).toISOString(),
      });
      assert.equal(notice.displayStatus, "PUBLISHED");
    });

    it("rejects a postedAt in the past on update of a draft", async () => {
      const context = await setup();
      const notice = await created(context, textNotice());
      await expectPostedAtError(
        patch(context, notice.id, {
          postedAt: new Date(Date.now() - 24 * HOUR).toISOString(),
        }),
        "Posted on cannot be in the past.",
      );
    });

    it("lets a scheduled notice move to another future time or go live now", async () => {
      const context = await setup();
      const notice = await created(context, {
        ...textNotice(),
        status: "PUBLISHED",
        postedAt: new Date(Date.now() + 2 * 24 * HOUR).toISOString(),
      });
      assert.equal(notice.displayStatus, "SCHEDULED");

      const later = new Date(Date.now() + 3 * 24 * HOUR).toISOString();
      const moved = await patch(context, notice.id, { postedAt: later }).expect(200);
      assert.equal((moved.body as NoticeBody).data.postedAt, later);

      const before = Date.now();
      const cleared = await patch(context, notice.id, { postedAt: null }).expect(200);
      const live = (cleared.body as NoticeBody).data;
      assert.equal(live.displayStatus, "PUBLISHED");
      assert.ok(live.postedAt);
      assert.ok(Math.abs(new Date(live.postedAt).getTime() - before) < 60_000);
    });

    it("rejects changing postedAt once the notice is live", async () => {
      const context = await setup();
      const postedAt = new Date(Date.now() - 3 * HOUR);
      const notice = await createTestNotice({
        authorityId: context.authorityId,
        status: NoticeStatus.PUBLISHED,
        postedAt,
      });

      await expectPostedAtError(
        patch(context, notice.id, {
          postedAt: new Date(Date.now() + 24 * HOUR).toISOString(),
        }),
        "Posted on cannot be changed after the notice is live.",
      );
      await expectPostedAtError(
        patch(context, notice.id, { postedAt: null }),
        "Posted on cannot be changed after the notice is live.",
      );

      const stored = await Notice.findByPk(notice.id);
      assert.equal(stored?.postedAt?.getTime(), postedAt.getTime());
    });

    it("accepts the stored postedAt sent back unchanged on a live notice", async () => {
      const context = await setup();
      const postedAt = new Date(Date.now() - 3 * HOUR);
      const notice = await createTestNotice({
        authorityId: context.authorityId,
        status: NoticeStatus.PUBLISHED,
        postedAt,
      });

      await patch(context, notice.id, {
        title: "Renamed",
        postedAt: postedAt.toISOString(),
      }).expect(200);
    });
  });

  describe("slugs (R7)", () => {
    it("keeps slugs unique among live notices", async () => {
      const context = await setup();
      const first = await created(context, textNotice("Tax Holiday"));
      const second = await created(context, textNotice("Tax Holiday"));
      const third = await created(context, textNotice("Tax Holiday"));
      assert.equal(first.slug, "tax-holiday");
      assert.equal(second.slug, "tax-holiday-2");
      assert.equal(third.slug, "tax-holiday-3");
    });

    it("frees the slug of a deleted notice", async () => {
      const context = await setup();
      const first = await created(context, textNotice("Reusable"));
      await createTestRequest()
        .delete(`${ENDPOINT}/${first.id}`)
        .set("Authorization", `Bearer ${context.token}`)
        .expect(204);
      const second = await created(context, textNotice("Reusable"));
      assert.equal(second.slug, "reusable");
    });

    it("follows the title until first publish, then freezes", async () => {
      const context = await setup();
      const notice = await created(context, textNotice("Draft Title"));

      const renamed = (
        (await patch(context, notice.id, { title: "Better Title" }).expect(200))
          .body as NoticeBody
      ).data;
      assert.equal(renamed.slug, "better-title");

      await patch(context, notice.id, { status: "PUBLISHED" }).expect(200);
      const afterPublish = (
        (await patch(context, notice.id, { title: "Final Title" }).expect(200))
          .body as NoticeBody
      ).data;
      assert.equal(afterPublish.title, "Final Title");
      assert.equal(afterPublish.slug, "better-title");

      // Still frozen after going back to draft.
      await patch(context, notice.id, { status: "DRAFT" }).expect(200);
      const backToDraft = (
        (await patch(context, notice.id, { title: "Another Title" }).expect(200))
          .body as NoticeBody
      ).data;
      assert.equal(backToDraft.slug, "better-title");
    });
  });

  describe("tabs, displayStatus and stats", () => {
    async function seedTabs(authorityId: string): Promise<Record<string, string>> {
      const base = { authorityId };
      const ids: Record<string, string> = {};
      ids.published = (await createTestNotice({ ...base, title: "published" })).id;
      ids.scheduled = (
        await createTestNotice({
          ...base,
          title: "scheduled",
          postedAt: new Date(Date.now() + 24 * HOUR),
        })
      ).id;
      ids.draft = (
        await createTestNotice({ ...base, title: "draft", status: NoticeStatus.DRAFT, postedAt: null })
      ).id;
      ids.archived = (
        await createTestNotice({ ...base, title: "archived", status: NoticeStatus.ARCHIVED })
      ).id;
      ids.expired = (
        await createTestNotice({ ...base, title: "expired", archiveAfter: kathmanduDate(-1) })
      ).id;
      ids.pinned = (
        await createTestNotice({ ...base, title: "pinned", isPinned: true })
      ).id;
      const trashed = await createTestNotice({ ...base, title: "trashed" });
      await trashed.destroy();
      return ids;
    }

    async function tab(context: Context, name: string): Promise<AdminNotice[]> {
      const response = await get(context, `${ENDPOINT}?tab=${name}`).expect(200);
      return (response.body as ListBody).data.items;
    }

    function ids(items: AdminNotice[]): string[] {
      return items.map((item) => item.id).sort();
    }

    it("filters by tab and derives displayStatus", async () => {
      const context = await setup();
      const seeded = await seedTabs(context.authorityId);

      const all = await tab(context, "all");
      assert.equal(all.length, 6);
      // Effectively pinned notices lead the list.
      assert.equal(all[0].id, seeded.pinned);
      assert.equal(all[0].isEffectivelyPinned, true);

      const statusById = new Map(all.map((item) => [item.id, item.displayStatus]));
      assert.equal(statusById.get(seeded.published), "PUBLISHED");
      assert.equal(statusById.get(seeded.scheduled), "SCHEDULED");
      assert.equal(statusById.get(seeded.draft), "DRAFT");
      assert.equal(statusById.get(seeded.archived), "ARCHIVED");
      assert.equal(statusById.get(seeded.expired), "ARCHIVED");

      assert.deepEqual(ids(await tab(context, "published")), [seeded.published, seeded.pinned].sort());
      assert.deepEqual(ids(await tab(context, "scheduled")), [seeded.scheduled]);
      assert.deepEqual(ids(await tab(context, "draft")), [seeded.draft]);
      assert.deepEqual(ids(await tab(context, "pinned")), [seeded.pinned]);
      assert.deepEqual(ids(await tab(context, "archived")), [seeded.archived, seeded.expired].sort());
    });

    it("reports stats that match the tabs", async () => {
      const context = await setup();
      await seedTabs(context.authorityId);

      const response = await get(context, `${ENDPOINT}/stats`).expect(200);
      assert.deepEqual((response.body as { data: unknown }).data, {
        total: 6,
        published: 2,
        scheduled: 1,
        draft: 1,
        pinned: 1,
        archived: 2,
      });
    });

    it("filters the admin list by release date range, format and search", async () => {
      const context = await setup();
      const pdf = await createTestMedia();
      const base = { authorityId: context.authorityId };
      const old = await createTestNotice({ ...base, title: "Old", releasedOn: kathmanduDate(-40) });
      const recent = await createTestNotice({ ...base, title: "Recent", releasedOn: kathmanduDate(-5) });
      const file = await createTestNotice({
        ...base,
        title: "File",
        format: NoticeFormat.PDF,
        mediaId: pdf.id,
        releasedOn: kathmanduDate(-5),
      });

      const ranged = await get(
        context,
        `${ENDPOINT}?releasedFrom=${kathmanduDate(-10)}&releasedTo=${kathmanduDate(0)}`,
      ).expect(200);
      assert.deepEqual(ids((ranged.body as ListBody).data.items), [recent.id, file.id].sort());

      const byFormat = await get(context, `${ENDPOINT}?format=pdf`).expect(200);
      assert.deepEqual(ids((byFormat.body as ListBody).data.items), [file.id]);

      const bySearch = await get(context, `${ENDPOINT}?search=old`).expect(200);
      assert.deepEqual(ids((bySearch.body as ListBody).data.items), [old.id]);

      await get(context, `${ENDPOINT}?tab=everything`).expect(400);
      await get(context, `${ENDPOINT}?releasedFrom=yesterday`).expect(400);
    });

    it("returns drafts by id", async () => {
      const context = await setup();
      const draft = await created(context, textNotice("Unpublished"));
      const response = await get(context, `${ENDPOINT}/${draft.id}`).expect(200);
      const data = (response.body as NoticeBody).data;
      assert.equal(data.status, "DRAFT");
      assert.equal(data.content, "<p>Body text</p>");

      await get(context, `${ENDPOINT}/44444444-4444-4444-8444-444444444444`).expect(404);
      await get(context, `${ENDPOINT}/not-a-uuid`).expect(400);
    });
  });

  describe("delete and archive (R8)", () => {
    it("soft deletes, keeps the media file and audits", async () => {
      const context = await setup();
      const pdf = await createTestMedia();
      const notice = await created(context, {
        title: "To delete",
        format: "PDF",
        mediaId: pdf.id,
        isPinned: true,
      });

      await createTestRequest()
        .delete(`${ENDPOINT}/${notice.id}`)
        .set("Authorization", `Bearer ${context.token}`)
        .expect(204);

      await get(context, `${ENDPOINT}/${notice.id}`).expect(404);
      const stored = await Notice.findByPk(notice.id, { paranoid: false });
      assert.ok(stored?.deletedAt);
      assert.equal(stored?.isPinned, false);
      assert.ok(await Media.findByPk(pdf.id));
      assert.equal(await auditCount("notice.delete"), 1);

      await createTestRequest()
        .delete(`${ENDPOINT}/${notice.id}`)
        .set("Authorization", `Bearer ${context.token}`)
        .expect(404);
    });

    it("unpins a notice when it is archived", async () => {
      const context = await setup();
      const notice = await created(context, {
        ...textNotice(),
        status: "PUBLISHED",
        isPinned: true,
      });
      assert.equal(notice.isPinned, true);

      const archived = (
        (await patch(context, notice.id, { status: "ARCHIVED" }).expect(200))
          .body as NoticeBody
      ).data;
      assert.equal(archived.displayStatus, "ARCHIVED");
      assert.equal(archived.isPinned, false);
      assert.equal(archived.pinnedAt, null);

      const stored = await Notice.findByPk(notice.id);
      assert.equal(stored?.isPinned, false);
      assert.equal(stored?.pinnedAt, null);
      assert.equal(stored?.pinUntil, null);
    });
  });

  describe("shape validation", () => {
    it("rejects malformed bodies with field issues", async () => {
      const context = await setup();
      await expectFieldError(post(context, { ...textNotice("x".repeat(301)) }), "title");
      await expectFieldError(post(context, { ...textNotice(), title: "" }), "title");
      await expectFieldError(post(context, { ...textNotice(), format: "DOC" }), "format");
      await expectFieldError(
        post(context, { ...textNotice(), summary: "s".repeat(501) }),
        "summary",
      );
      await expectFieldError(
        post(context, { ...textNotice(), referenceNo: "r".repeat(101) }),
        "referenceNo",
      );
      await expectFieldError(post(context, { ...textNotice(), authorityId: "nope" }), "authorityId");
      await expectFieldError(post(context, { ...textNotice(), status: "LIVE" }), "status");
      await expectFieldError(post(context, { ...textNotice(), isPinned: "yes" }), "isPinned");
    });
  });
});
