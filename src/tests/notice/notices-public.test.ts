import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { NoticeFormat, NoticeStatus } from "@modules/notices/notice.model";
import {
  createTestRequest,
  setupIntegrationTest,
  teardownIntegrationTests,
} from "../setup/test-app";
import {
  createTestAuthority,
  createTestMedia,
  createTestNotice,
  kathmanduDate,
} from "../setup/test-helpers";

const ENDPOINT = "/api/v1/notices";

interface NoticeSummary {
  id: string;
  slug: string;
  title: string;
  format: string;
  summary: string | null;
  referenceNo: string | null;
  releasedOn: string;
  postedAt: string | null;
  isPinned: boolean;
  authority: { id: string; name: string; shortName: string; slug: string };
}

interface ListBody {
  success: boolean;
  data: {
    pinned: NoticeSummary[];
    items: NoticeSummary[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
  };
}

interface DetailBody {
  success: boolean;
  data: NoticeSummary & {
    content: string | null;
    media: { id: string; url: string; mimeType: string } | null;
    attachments: { id: string }[];
    previousSlug: string | null;
    nextSlug: string | null;
  };
}

interface LatestBody {
  success: boolean;
  data: NoticeSummary[];
}

const HOUR = 60 * 60 * 1000;

function hoursAgo(hours: number): Date {
  return new Date(Date.now() - hours * HOUR);
}

async function list(query = ""): Promise<ListBody["data"]> {
  const response = await createTestRequest().get(`${ENDPOINT}${query}`).expect(200);
  const body = response.body as ListBody;
  assert.equal(body.success, true);
  return body.data;
}

function slugs(notices: NoticeSummary[]): string[] {
  return notices.map((notice) => notice.slug);
}

describe("public notices API", () => {
  beforeEach(async () => {
    await setupIntegrationTest();
  });

  after(async () => {
    await teardownIntegrationTests();
  });

  describe("visibility", () => {
    it("lists only published, posted, unarchived, live notices", async () => {
      const authority = await createTestAuthority();
      const base = { authorityId: authority.id };

      await createTestNotice({ ...base, slug: "visible" });
      await createTestNotice({
        ...base,
        slug: "archives-tomorrow",
        archiveAfter: kathmanduDate(1),
      });
      await createTestNotice({ ...base, slug: "draft", status: NoticeStatus.DRAFT });
      await createTestNotice({ ...base, slug: "archived", status: NoticeStatus.ARCHIVED });
      await createTestNotice({
        ...base,
        slug: "scheduled",
        postedAt: new Date(Date.now() + 24 * HOUR),
      });
      await createTestNotice({
        ...base,
        slug: "archive-date-today",
        archiveAfter: kathmanduDate(0),
      });
      await createTestNotice({
        ...base,
        slug: "archive-date-passed",
        archiveAfter: kathmanduDate(-1),
      });
      const trashed = await createTestNotice({ ...base, slug: "trashed" });
      await trashed.destroy();

      const data = await list();
      assert.deepEqual(slugs(data.items).sort(), ["archives-tomorrow", "visible"]);
      assert.equal(data.pagination.total, 2);
    });

    it("returns 404 for the detail of every hidden notice", async () => {
      const authority = await createTestAuthority();
      const base = { authorityId: authority.id };
      await createTestNotice({ ...base, slug: "draft", status: NoticeStatus.DRAFT });
      await createTestNotice({ ...base, slug: "archived", status: NoticeStatus.ARCHIVED });
      await createTestNotice({
        ...base,
        slug: "scheduled",
        postedAt: new Date(Date.now() + 24 * HOUR),
      });
      await createTestNotice({
        ...base,
        slug: "expired",
        archiveAfter: kathmanduDate(-1),
      });
      const trashed = await createTestNotice({ ...base, slug: "trashed" });
      await trashed.destroy();

      for (const slug of ["draft", "archived", "scheduled", "expired", "trashed", "missing"]) {
        const response = await createTestRequest().get(`${ENDPOINT}/${slug}`);
        assert.equal(response.status, 404, `${slug} should be hidden`);
      }
    });

    it("returns the full detail of a visible notice without internal fields", async () => {
      const authority = await createTestAuthority({ shortName: "NRB", slug: "nrb" });
      const pdf = await createTestMedia();
      const attachment = await createTestMedia({ mimeType: "image/png" });
      await createTestNotice({
        authorityId: authority.id,
        slug: "text-notice",
        content: "<p>Directive body</p>",
        attachmentMediaIds: [attachment.id],
        referenceNo: "NRB/2026/01",
      });
      await createTestNotice({
        authorityId: authority.id,
        slug: "pdf-notice",
        format: NoticeFormat.PDF,
        mediaId: pdf.id,
      });

      const text = (
        (await createTestRequest().get(`${ENDPOINT}/text-notice`).expect(200))
          .body as DetailBody
      ).data;
      assert.equal(text.content, "<p>Directive body</p>");
      assert.equal(text.media, null);
      assert.deepEqual(
        text.attachments.map((item) => item.id),
        [attachment.id],
      );
      assert.equal(text.referenceNo, "NRB/2026/01");
      assert.equal(text.authority.slug, "nrb");
      assert.match(text.releasedOn, /^\d{4}-\d{2}-\d{2}$/);
      const raw = text as unknown as Record<string, unknown>;
      for (const hidden of ["deletedAt", "firstPublishedAt", "authorityId", "mediaId", "status"]) {
        assert.equal(hidden in raw, false, `${hidden} must not be exposed`);
      }

      const file = (
        (await createTestRequest().get(`${ENDPOINT}/pdf-notice`).expect(200))
          .body as DetailBody
      ).data;
      assert.equal(file.content, null);
      assert.equal(file.media?.id, pdf.id);
      assert.equal(file.media?.mimeType, "application/pdf");
    });
  });

  describe("pinned block", () => {
    it("shows pinned notices on page 1 only and keeps them out of items", async () => {
      const authority = await createTestAuthority();
      const base = { authorityId: authority.id };
      await createTestNotice({
        ...base,
        slug: "pinned-old",
        isPinned: true,
        pinnedAt: hoursAgo(5),
      });
      await createTestNotice({
        ...base,
        slug: "pinned-new",
        isPinned: true,
        pinnedAt: hoursAgo(1),
      });
      await createTestNotice({ ...base, slug: "one", releasedOn: kathmanduDate(-1) });
      await createTestNotice({ ...base, slug: "two", releasedOn: kathmanduDate(-2) });
      await createTestNotice({ ...base, slug: "three", releasedOn: kathmanduDate(-3) });

      const first = await list("?limit=2");
      assert.deepEqual(slugs(first.pinned), ["pinned-new", "pinned-old"]);
      assert.ok(first.pinned.every((notice) => notice.isPinned));
      assert.deepEqual(slugs(first.items), ["one", "two"]);
      assert.deepEqual(first.pagination, { page: 1, limit: 2, total: 3, totalPages: 2 });

      const second = await list("?limit=2&page=2");
      assert.deepEqual(second.pinned, []);
      assert.deepEqual(slugs(second.items), ["three"]);
    });

    it("treats an expired pin as a regular notice", async () => {
      const authority = await createTestAuthority();
      await createTestNotice({
        authorityId: authority.id,
        slug: "expired-pin",
        isPinned: true,
        pinUntil: kathmanduDate(-1),
      });
      await createTestNotice({
        authorityId: authority.id,
        slug: "pin-ends-today",
        isPinned: true,
        pinUntil: kathmanduDate(0),
      });

      const data = await list();
      assert.deepEqual(slugs(data.pinned), ["pin-ends-today"]);
      assert.deepEqual(slugs(data.items), ["expired-pin"]);
      assert.equal(data.items[0].isPinned, false);
    });
  });

  describe("filters and sorting", () => {
    it("filters by authority slug and format, including the pinned block", async () => {
      const ird = await createTestAuthority({ shortName: "IRD", slug: "ird" });
      const nrb = await createTestAuthority({
        name: "Nepal Rastra Bank",
        shortName: "NRB",
        slug: "nrb",
      });
      const pdf = await createTestMedia();
      const image = await createTestMedia({ mimeType: "image/png" });

      await createTestNotice({ authorityId: ird.id, slug: "ird-text" });
      await createTestNotice({
        authorityId: ird.id,
        slug: "ird-pdf-pinned",
        format: NoticeFormat.PDF,
        mediaId: pdf.id,
        isPinned: true,
      });
      await createTestNotice({
        authorityId: nrb.id,
        slug: "nrb-image",
        format: NoticeFormat.IMAGE,
        mediaId: image.id,
      });

      const byAuthority = await list("?authority=ird");
      assert.deepEqual(slugs(byAuthority.pinned), ["ird-pdf-pinned"]);
      assert.deepEqual(slugs(byAuthority.items), ["ird-text"]);

      const byFormat = await list("?format=image");
      assert.deepEqual(byFormat.pinned, []);
      assert.deepEqual(slugs(byFormat.items), ["nrb-image"]);

      const pdfOnly = await list("?format=pdf");
      assert.deepEqual(slugs(pdfOnly.pinned), ["ird-pdf-pinned"]);
      assert.deepEqual(pdfOnly.items, []);

      const unknownAuthority = await list("?authority=nobody");
      assert.deepEqual(unknownAuthority.pinned, []);
      assert.deepEqual(unknownAuthority.items, []);
    });

    it("searches title, reference number and summary case-insensitively", async () => {
      const authority = await createTestAuthority();
      const base = { authorityId: authority.id };
      await createTestNotice({ ...base, slug: "by-title", title: "VAT Return Deadline" });
      await createTestNotice({ ...base, slug: "by-ref", referenceNo: "IRD/VAT/2083" });
      await createTestNotice({ ...base, slug: "by-summary", summary: "New vat schedule" });
      await createTestNotice({ ...base, slug: "unrelated", title: "Income tax" });

      const data = await list("?search=vat");
      assert.deepEqual(slugs(data.items).sort(), ["by-ref", "by-summary", "by-title"]);
    });

    it("ignores a search shorter than two characters", async () => {
      const authority = await createTestAuthority();
      await createTestNotice({ authorityId: authority.id, slug: "a", title: "Alpha" });
      await createTestNotice({ authorityId: authority.id, slug: "b", title: "Beta" });

      const data = await list("?search=x");
      assert.equal(data.items.length, 2);
    });

    it("matches % and _ literally", async () => {
      const authority = await createTestAuthority();
      const base = { authorityId: authority.id };
      await createTestNotice({ ...base, slug: "percent", title: "Rebate 100% approved" });
      await createTestNotice({ ...base, slug: "no-percent", title: "Rebate 1000 approved" });
      await createTestNotice({ ...base, slug: "underscore", title: "Form a_b released" });
      await createTestNotice({ ...base, slug: "no-underscore", title: "Form axb released" });

      assert.deepEqual(slugs((await list(`?search=${encodeURIComponent("100%")}`)).items), [
        "percent",
      ]);
      assert.deepEqual(slugs((await list("?search=a_b")).items), ["underscore"]);
    });

    it("supports released_desc (default), released_asc and posted_desc", async () => {
      const authority = await createTestAuthority();
      const base = { authorityId: authority.id };
      await createTestNotice({
        ...base,
        slug: "a",
        releasedOn: kathmanduDate(-10),
        postedAt: hoursAgo(3),
      });
      await createTestNotice({
        ...base,
        slug: "b",
        releasedOn: kathmanduDate(-20),
        postedAt: hoursAgo(2),
      });
      await createTestNotice({
        ...base,
        slug: "c",
        releasedOn: kathmanduDate(-5),
        postedAt: hoursAgo(1),
      });

      assert.deepEqual(slugs((await list()).items), ["c", "a", "b"]);
      assert.deepEqual(slugs((await list("?sort=released_desc")).items), ["c", "a", "b"]);
      assert.deepEqual(slugs((await list("?sort=released_asc")).items), ["b", "a", "c"]);
      assert.deepEqual(slugs((await list("?sort=posted_desc")).items), ["c", "b", "a"]);
    });

    it("rejects malformed query parameters", async () => {
      await createTestRequest().get(`${ENDPOINT}?limit=51`).expect(400);
      await createTestRequest().get(`${ENDPOINT}?page=0`).expect(400);
      await createTestRequest().get(`${ENDPOINT}?format=doc`).expect(400);
      await createTestRequest().get(`${ENDPOINT}?sort=newest`).expect(400);
    });
  });

  describe("previous and next", () => {
    async function detail(slug: string, query = ""): Promise<DetailBody["data"]> {
      const response = await createTestRequest()
        .get(`${ENDPOINT}/${slug}${query}`)
        .expect(200);
      return (response.body as DetailBody).data;
    }

    it("walks the pinned block first, then the sorted list", async () => {
      const first = await createTestAuthority({ slug: "first" });
      const second = await createTestAuthority({ shortName: "NRB", slug: "second" });
      await createTestNotice({
        authorityId: first.id,
        slug: "pinned",
        isPinned: true,
        releasedOn: kathmanduDate(-50),
      });
      await createTestNotice({ authorityId: first.id, slug: "c", releasedOn: kathmanduDate(-5) });
      await createTestNotice({ authorityId: second.id, slug: "a", releasedOn: kathmanduDate(-10) });
      await createTestNotice({ authorityId: second.id, slug: "b", releasedOn: kathmanduDate(-20) });

      // Unfiltered order: pinned, c, a, b.
      const pinned = await detail("pinned");
      assert.equal(pinned.previousSlug, null);
      assert.equal(pinned.nextSlug, "c");

      const c = await detail("c");
      assert.equal(c.previousSlug, "pinned");
      assert.equal(c.nextSlug, "a");

      const b = await detail("b");
      assert.equal(b.previousSlug, "a");
      assert.equal(b.nextSlug, null);

      // released_asc: pinned, b, a, c.
      const ascending = await detail("b", "?sort=released_asc");
      assert.equal(ascending.previousSlug, "pinned");
      assert.equal(ascending.nextSlug, "a");
    });

    it("stays inside the active filters", async () => {
      const first = await createTestAuthority({ slug: "first" });
      const second = await createTestAuthority({ shortName: "NRB", slug: "second" });
      await createTestNotice({ authorityId: first.id, slug: "c", releasedOn: kathmanduDate(-5) });
      await createTestNotice({ authorityId: second.id, slug: "a", releasedOn: kathmanduDate(-10) });
      await createTestNotice({ authorityId: second.id, slug: "b", releasedOn: kathmanduDate(-20) });

      const a = await detail("a", "?authority=second");
      assert.equal(a.previousSlug, null);
      assert.equal(a.nextSlug, "b");

      // Visible but outside the filter: it opens, with no neighbours.
      const c = await detail("c", "?authority=second");
      assert.equal(c.previousSlug, null);
      assert.equal(c.nextSlug, null);
    });
  });

  describe("latest", () => {
    it("returns at most four visible notices, pinned first, without duplicates", async () => {
      const authority = await createTestAuthority();
      const base = { authorityId: authority.id };
      await createTestNotice({
        ...base,
        slug: "pinned-old",
        isPinned: true,
        pinnedAt: hoursAgo(5),
        releasedOn: kathmanduDate(-60),
      });
      await createTestNotice({
        ...base,
        slug: "pinned-new",
        isPinned: true,
        pinnedAt: hoursAgo(1),
        releasedOn: kathmanduDate(-50),
      });
      await createTestNotice({ ...base, slug: "r1", releasedOn: kathmanduDate(-1) });
      await createTestNotice({ ...base, slug: "r2", releasedOn: kathmanduDate(-2) });
      await createTestNotice({ ...base, slug: "r3", releasedOn: kathmanduDate(-3) });
      await createTestNotice({ ...base, slug: "draft", status: NoticeStatus.DRAFT });

      const response = await createTestRequest().get(`${ENDPOINT}/latest`).expect(200);
      const data = (response.body as LatestBody).data;
      assert.deepEqual(slugs(data), ["pinned-new", "pinned-old", "r1", "r2"]);
      assert.equal(new Set(slugs(data)).size, data.length);
    });
  });

  describe("authorities", () => {
    it("lists authorities alphabetically with Others last", async () => {
      await createTestAuthority({ name: "Securities Board of Nepal", shortName: "SEBON" });
      await createTestAuthority({ name: "Others", shortName: "Others" });
      await createTestAuthority({ name: "Inland Revenue Department", shortName: "IRD" });

      const response = await createTestRequest()
        .get("/api/v1/notice-authorities")
        .expect(200);
      const data = (response.body as { data: Record<string, unknown>[] }).data;
      assert.deepEqual(
        data.map((item) => item.name),
        ["Inland Revenue Department", "Securities Board of Nepal", "Others"],
      );
      assert.deepEqual(Object.keys(data[0]).sort(), ["id", "name", "shortName", "slug"]);
    });
  });
});
