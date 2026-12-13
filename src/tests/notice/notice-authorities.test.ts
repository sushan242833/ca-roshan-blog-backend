import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { NoticeAuthority } from "@models/index";
import {
  createTestRequest,
  setupIntegrationTest,
  teardownIntegrationTests,
} from "../setup/test-app";
import {
  createAdmin,
  createTestAuthority,
  createTestNotice,
  loginAdmin,
} from "../setup/test-helpers";

const PUBLIC_ENDPOINT = "/api/v1/notice-authorities";
const ADMIN_ENDPOINT = "/api/v1/admin/notice-authorities";

interface Authority {
  id: string;
  name: string;
  shortName: string;
  slug: string;
}

async function token(): Promise<string> {
  const admin = await createAdmin();
  return (await loginAdmin(admin)).accessToken;
}

function create(accessToken: string, body: Record<string, unknown>) {
  return createTestRequest()
    .post(ADMIN_ENDPOINT)
    .set("Authorization", `Bearer ${accessToken}`)
    .send(body);
}

async function listAuthorities(): Promise<Authority[]> {
  const response = await createTestRequest().get(PUBLIC_ENDPOINT).expect(200);
  return (response.body as { data: Authority[] }).data;
}

describe("notice authorities", () => {
  beforeEach(async () => {
    await setupIntegrationTest();
  });

  after(async () => {
    await teardownIntegrationTests();
  });

  it("lists by name with Others last", async () => {
    await createTestAuthority({ name: "Others", shortName: "Others" });
    await createTestAuthority({ name: "Nepal Rastra Bank", shortName: "NRB" });
    await createTestAuthority({ name: "Inland Revenue Department", shortName: "IRD" });
    await createTestAuthority({ name: "Securities Board of Nepal", shortName: "SEBON" });

    assert.deepEqual(
      (await listAuthorities()).map((authority) => authority.shortName),
      ["IRD", "NRB", "SEBON", "Others"],
    );
  });

  it("creates with a slug from the short name, made unique", async () => {
    const accessToken = await token();
    const first = ((await create(accessToken, {
      name: "Inland Revenue Department",
      shortName: "IRD",
    }).expect(201)).body as { data: Authority }).data;
    assert.equal(first.slug, "ird");
    assert.deepEqual(Object.keys(first).sort(), ["id", "name", "shortName", "slug"]);

    const second = ((await create(accessToken, {
      name: "Inland Revenue Dept (old)",
      shortName: "IRD",
    }).expect(201)).body as { data: Authority }).data;
    assert.equal(second.slug, "ird-2");

    const explicit = ((await create(accessToken, {
      name: "Department of Customs",
      shortName: "DoC",
      slug: "Customs Dept",
    }).expect(201)).body as { data: Authority }).data;
    assert.equal(explicit.slug, "customs-dept");

    await create(accessToken, { name: "Clash", shortName: "C", slug: "ird" }).expect(409);
  });

  it("validates the body shape", async () => {
    const accessToken = await token();
    await create(accessToken, { shortName: "X" }).expect(400);
    await create(accessToken, { name: "X", shortName: "x".repeat(21) }).expect(400);
    await create(accessToken, { name: "n".repeat(151), shortName: "X" }).expect(400);
  });

  it("updates names without touching the slug unless one is sent", async () => {
    const accessToken = await token();
    const authority = await createTestAuthority({ slug: "ird" });

    const renamed = ((await createTestRequest()
      .patch(`${ADMIN_ENDPOINT}/${authority.id}`)
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ name: "Inland Revenue Dept.", shortName: "IRD" })
      .expect(200)).body as { data: Authority }).data;
    assert.equal(renamed.name, "Inland Revenue Dept.");
    assert.equal(renamed.slug, "ird");

    const reslugged = ((await createTestRequest()
      .patch(`${ADMIN_ENDPOINT}/${authority.id}`)
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ slug: "inland-revenue" })
      .expect(200)).body as { data: Authority }).data;
    assert.equal(reslugged.slug, "inland-revenue");

    await createTestRequest()
      .patch(`${ADMIN_ENDPOINT}/66666666-6666-4666-8666-666666666666`)
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ name: "Ghost" })
      .expect(404);
  });

  it("deletes an unused authority and refuses one a live notice uses", async () => {
    const accessToken = await token();
    const unused = await createTestAuthority({ shortName: "U" });
    const used = await createTestAuthority({ shortName: "IRD" });
    const onlyTrashed = await createTestAuthority({ shortName: "T" });
    await createTestNotice({ authorityId: used.id });
    const trashed = await createTestNotice({ authorityId: onlyTrashed.id });
    await trashed.destroy();

    const remove = (id: string) =>
      createTestRequest()
        .delete(`${ADMIN_ENDPOINT}/${id}`)
        .set("Authorization", `Bearer ${accessToken}`);

    await remove(unused.id).expect(204);
    const conflict = await remove(used.id).expect(409);
    assert.equal((conflict.body as { error: { code: string } }).error.code, "CONFLICT");
    await remove(onlyTrashed.id).expect(204);

    const remaining = (await listAuthorities()).map((authority) => authority.id);
    assert.deepEqual(remaining, [used.id]);
    assert.ok(await NoticeAuthority.findByPk(unused.id, { paranoid: false }));
  });
});
