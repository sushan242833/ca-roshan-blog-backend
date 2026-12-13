import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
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
  loginAdmin,
} from "../setup/test-helpers";

interface UsageBody {
  success: boolean;
  data: {
    inUse: boolean;
    posts: unknown[];
    usedByAuthorAvatar: boolean;
    notices: {
      noticeId: string;
      title: string;
      slug: string;
      status: string;
      trashed: boolean;
      usedAs: string[];
    }[];
  };
}

interface MediaListBody {
  data: { id: string; inUse: boolean }[];
}

async function setup(): Promise<{ token: string; authorityId: string }> {
  const admin = await createAdmin();
  const login = await loginAdmin(admin);
  const authority = await createTestAuthority();
  return { token: login.accessToken, authorityId: authority.id };
}

describe("media used by notices", () => {
  beforeEach(async () => {
    await setupIntegrationTest();
  });

  after(async () => {
    await teardownIntegrationTests();
  });

  it("blocks deleting a file, attachment or embedded image, even for a trashed notice", async () => {
    const { token, authorityId } = await setup();
    const file = await createTestMedia();
    const attachment = await createTestMedia({ mimeType: "image/png" });
    const embedded = await createTestMedia({ mimeType: "image/webp" });
    const trashedFile = await createTestMedia();
    const unused = await createTestMedia();

    const fileNotice = await createTestNotice({
      authorityId,
      title: "File notice",
      format: NoticeFormat.PDF,
      mediaId: file.id,
    });
    await createTestNotice({
      authorityId,
      title: "Text notice",
      status: NoticeStatus.DRAFT,
      content: `<p>See below</p><p><img src="${embedded.url}" alt="" /></p>`,
      attachmentMediaIds: [attachment.id],
    });
    const trashed = await createTestNotice({
      authorityId,
      title: "Trashed notice",
      format: NoticeFormat.PDF,
      mediaId: trashedFile.id,
    });
    await trashed.destroy();

    const expectations: [string, string, boolean][] = [
      [file.id, "file", false],
      [attachment.id, "attachment", false],
      [embedded.id, "content", false],
      [trashedFile.id, "file", true],
    ];

    for (const [mediaId, role, isTrashed] of expectations) {
      const usage = (
        (await createTestRequest()
          .get(`/api/v1/media/${mediaId}/usage`)
          .set("Authorization", `Bearer ${token}`)
          .expect(200)).body as UsageBody
      ).data;
      assert.equal(usage.inUse, true, `${role} should be in use`);
      assert.deepEqual(usage.posts, []);
      assert.equal(usage.notices.length, 1);
      assert.deepEqual(usage.notices[0].usedAs, [role]);
      assert.equal(usage.notices[0].trashed, isTrashed);

      const response = await createTestRequest()
        .delete(`/api/v1/media/${mediaId}`)
        .set("Authorization", `Bearer ${token}`)
        .expect(409);
      assert.match(
        (response.body as { message: string }).message,
        /notice/,
      );
    }

    const fileUsage = (
      (await createTestRequest()
        .get(`/api/v1/media/${file.id}/usage`)
        .set("Authorization", `Bearer ${token}`)
        .expect(200)).body as UsageBody
    ).data;
    assert.equal(fileUsage.notices[0].noticeId, fileNotice.id);
    assert.equal(fileUsage.notices[0].status, "PUBLISHED");

    // The library listing flags the same files, and leaves the rest deletable.
    const list = (
      (await createTestRequest()
        .get("/api/v1/media")
        .set("Authorization", `Bearer ${token}`)
        .expect(200)).body as MediaListBody
    ).data;
    const inUse = new Map(list.map((item) => [item.id, item.inUse]));
    for (const [mediaId] of expectations) {
      assert.equal(inUse.get(mediaId), true);
    }
    assert.equal(inUse.get(unused.id), false);

    const unusedUsage = (
      (await createTestRequest()
        .get(`/api/v1/media/${unused.id}/usage`)
        .set("Authorization", `Bearer ${token}`)
        .expect(200)).body as UsageBody
    ).data;
    assert.equal(unusedUsage.inUse, false);
    assert.deepEqual(unusedUsage.notices, []);
  });
});
