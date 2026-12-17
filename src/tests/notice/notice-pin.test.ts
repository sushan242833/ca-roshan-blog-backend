import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { AuditLog, Notice } from "@models/index";
import { NoticeStatus } from "@modules/notices/notice.model";
import { NOTICE_PIN_LIMIT } from "@modules/notices/notice.repository";
import {
  createTestRequest,
  setupIntegrationTest,
  teardownIntegrationTests,
} from "../setup/test-app";
import {
  createAdmin,
  createTestAuthority,
  createTestNotice,
  kathmanduDate,
  loginAdmin,
} from "../setup/test-helpers";

const ENDPOINT = "/api/v1/admin/notices";

interface AdminNotice {
  id: string;
  slug: string;
  isPinned: boolean;
  isEffectivelyPinned: boolean;
  pinnedAt: string | null;
  pinUntil: string | null;
}

interface PinLimitBody {
  success: boolean;
  error: {
    code: string;
    details: { id: string; title: string; releasedOn: string }[];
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

function pin(context: Context, id: string, body?: Record<string, unknown>) {
  const request = createTestRequest()
    .post(`${ENDPOINT}/${id}/pin`)
    .set("Authorization", `Bearer ${context.token}`);
  return body ? request.send(body) : request;
}

function unpin(context: Context, id: string) {
  return createTestRequest()
    .delete(`${ENDPOINT}/${id}/pin`)
    .set("Authorization", `Bearer ${context.token}`);
}

async function fillPins(context: Context, count = NOTICE_PIN_LIMIT): Promise<Notice[]> {
  const notices: Notice[] = [];
  for (let index = 0; index < count; index += 1) {
    notices.push(
      await createTestNotice({
        authorityId: context.authorityId,
        title: `Pinned ${index + 1}`,
        isPinned: true,
      }),
    );
  }
  return notices;
}

async function pinnedTabIds(context: Context): Promise<string[]> {
  const response = await createTestRequest()
    .get(`${ENDPOINT}?tab=pinned&limit=50`)
    .set("Authorization", `Bearer ${context.token}`)
    .expect(200);
  return (response.body as { data: { items: AdminNotice[] } }).data.items.map(
    (item) => item.id,
  );
}

async function expectPinLimit(response: { status: number; body: unknown }, expected: number) {
  assert.equal(response.status, 409, JSON.stringify(response.body));
  const body = response.body as PinLimitBody;
  assert.equal(body.error.code, "PIN_LIMIT_REACHED");
  assert.equal(body.error.details.length, expected);
  for (const ref of body.error.details) {
    assert.deepEqual(Object.keys(ref).sort(), ["id", "releasedOn", "title"]);
    assert.match(ref.releasedOn, /^\d{4}-\d{2}-\d{2}$/);
  }
}

describe("notice pinning", () => {
  beforeEach(async () => {
    await setupIntegrationTest();
  });

  after(async () => {
    await teardownIntegrationTests();
  });

  it("pins and unpins, clearing every pin column and auditing both", async () => {
    const context = await setup();
    const notice = await createTestNotice({ authorityId: context.authorityId });

    const pinned = ((await pin(context, notice.id, { pinUntil: kathmanduDate(7) }).expect(200))
      .body as { data: AdminNotice }).data;
    assert.equal(pinned.isPinned, true);
    assert.equal(pinned.isEffectivelyPinned, true);
    assert.ok(pinned.pinnedAt);
    assert.equal(pinned.pinUntil, kathmanduDate(7));

    const unpinned = ((await unpin(context, notice.id).expect(200)).body as {
      data: AdminNotice;
    }).data;
    assert.equal(unpinned.isPinned, false);
    assert.equal(unpinned.pinnedAt, null);
    assert.equal(unpinned.pinUntil, null);

    const stored = await Notice.findByPk(notice.id);
    assert.equal(stored?.isPinned, false);
    assert.equal(stored?.pinnedAt, null);
    assert.equal(stored?.pinUntil, null);
    assert.equal(await AuditLog.count({ where: { action: "notice.pin" } }), 2);
  });

  it("pins with no body at all", async () => {
    const context = await setup();
    const notice = await createTestNotice({ authorityId: context.authorityId });
    const pinned = ((await pin(context, notice.id).expect(200)).body as { data: AdminNotice })
      .data;
    assert.equal(pinned.isPinned, true);
    assert.equal(pinned.pinUntil, null);
  });

  it("refuses to pin an archived notice or with a past pinUntil", async () => {
    const context = await setup();
    const archived = await createTestNotice({
      authorityId: context.authorityId,
      status: NoticeStatus.ARCHIVED,
    });
    await pin(context, archived.id).expect(400);

    const live = await createTestNotice({ authorityId: context.authorityId });
    await pin(context, live.id, { pinUntil: kathmanduDate(-1) }).expect(400);
    await pin(context, live.id, { pinUntil: "not-a-date" }).expect(400);
    await pin(context, "55555555-5555-4555-8555-555555555555").expect(404);
  });

  it("allows five pins and answers the sixth with 409 PIN_LIMIT_REACHED", async () => {
    const context = await setup();
    const pinned = await fillPins(context);
    const extra = await createTestNotice({ authorityId: context.authorityId });

    const response = await pin(context, extra.id);
    await expectPinLimit(response, NOTICE_PIN_LIMIT);
    const body = response.body as PinLimitBody;
    assert.deepEqual(
      body.error.details.map((ref) => ref.id).sort(),
      pinned.map((notice) => notice.id).sort(),
    );
    assert.equal((await Notice.findByPk(extra.id))?.isPinned, false);
  });

  it("enforces the limit on create and update too", async () => {
    const context = await setup();
    await fillPins(context);

    const createResponse = await createTestRequest()
      .post(ENDPOINT)
      .set("Authorization", `Bearer ${context.token}`)
      .send({
        title: "One too many",
        format: "TEXT",
        content: "<p>x</p>",
        authorityId: context.authorityId,
        releasedOn: kathmanduDate(-1),
        isPinned: true,
      });
    await expectPinLimit(createResponse, NOTICE_PIN_LIMIT);
    // Rolled back as a whole: no notice was created.
    assert.equal(await Notice.count({ where: { title: "One too many" } }), 0);

    const existing = await createTestNotice({ authorityId: context.authorityId });
    const updateResponse = await createTestRequest()
      .patch(`${ENDPOINT}/${existing.id}`)
      .set("Authorization", `Bearer ${context.token}`)
      .send({ isPinned: true });
    await expectPinLimit(updateResponse, NOTICE_PIN_LIMIT);
  });

  it("re-pinning an already pinned notice does not hit the limit", async () => {
    const context = await setup();
    const [first] = await fillPins(context);
    await pin(context, first.id, { pinUntil: kathmanduDate(3) }).expect(200);
  });

  it("stops counting a pin once pin_until has passed", async () => {
    const context = await setup();
    await fillPins(context, NOTICE_PIN_LIMIT - 1);
    const expired = await createTestNotice({
      authorityId: context.authorityId,
      slug: "expired-pin",
      isPinned: true,
      pinUntil: kathmanduDate(-1),
    });
    const extra = await createTestNotice({ authorityId: context.authorityId });

    await pin(context, extra.id).expect(200);
    assert.ok(!(await pinnedTabIds(context)).includes(expired.id));

    const publicList = await createTestRequest().get("/api/v1/notices").expect(200);
    const data = (publicList.body as {
      data: { pinned: { slug: string }[]; items: { slug: string; isPinned: boolean }[] };
    }).data;
    assert.ok(!data.pinned.some((notice) => notice.slug === "expired-pin"));
    const listed = data.items.find((notice) => notice.slug === "expired-pin");
    assert.equal(listed?.isPinned, false);
  });

  it("stops counting a pin once archive_after has passed", async () => {
    const context = await setup();
    await fillPins(context, NOTICE_PIN_LIMIT - 1);
    const pastArchive = await createTestNotice({
      authorityId: context.authorityId,
      isPinned: true,
      archiveAfter: kathmanduDate(0),
    });
    const extra = await createTestNotice({ authorityId: context.authorityId });

    await pin(context, extra.id).expect(200);
    const tab = await pinnedTabIds(context);
    assert.equal(tab.length, NOTICE_PIN_LIMIT);
    assert.ok(!tab.includes(pastArchive.id));
  });

  it("counts a revived pin against the limit", async () => {
    const context = await setup();
    const expired = await createTestNotice({
      authorityId: context.authorityId,
      isPinned: true,
      pinUntil: kathmanduDate(-1),
    });
    await fillPins(context);

    // Extending the expired pin would make six; refused.
    const response = await createTestRequest()
      .patch(`${ENDPOINT}/${expired.id}`)
      .set("Authorization", `Bearer ${context.token}`)
      .send({ pinUntil: kathmanduDate(5) });
    await expectPinLimit(response, NOTICE_PIN_LIMIT);
  });

  it("never exceeds the limit under concurrent pin requests", async () => {
    const context = await setup();
    await fillPins(context, NOTICE_PIN_LIMIT - 1);
    const candidates = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        createTestNotice({ authorityId: context.authorityId, title: `Candidate ${index}` }),
      ),
    );

    const responses = await Promise.all(
      candidates.map((candidate) => pin(context, candidate.id)),
    );
    const statuses = responses.map((response) => response.status).sort();
    assert.deepEqual(statuses, [200, 409, 409, 409, 409]);
    assert.equal((await pinnedTabIds(context)).length, NOTICE_PIN_LIMIT);
  });
});
