import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Post } from "@models/index";
import { PostStatus } from "@models/post.model";
import { setupIntegrationTest, teardownIntegrationTests } from "../setup/test-app";
import { createAdmin, createPost } from "../setup/test-helpers";
import { addView, flushViews, pendingViewCount } from "@services/view-buffer";

async function viewCount(id: string): Promise<number> {
  const post = await Post.findByPk(id, { paranoid: false });
  return post?.viewCount ?? -1;
}

describe("view buffer", () => {
  beforeEach(async () => {
    await setupIntegrationTest();
    await flushViews();
  });

  after(async () => {
    await teardownIntegrationTests();
  });

  it("saves the views of two posts in one flush, with the right totals", async () => {
    const adminId = (await createAdmin()).admin.id;
    const first = await createPost({ adminId, status: PostStatus.PUBLISHED });
    const second = await createPost({ adminId, status: PostStatus.PUBLISHED });

    for (let i = 0; i < 3; i += 1) addView(first.slug);
    for (let i = 0; i < 5; i += 1) addView(second.slug);

    // Nothing is written until the flush.
    assert.equal(await viewCount(first.id), 0);
    assert.equal(await viewCount(second.id), 0);

    await flushViews();
    assert.equal(await viewCount(first.id), 3);
    assert.equal(await viewCount(second.id), 5);
    assert.equal(pendingViewCount(), 0);

    // A second flush adds to the totals and does not count anything twice.
    addView(first.slug);
    await flushViews();
    assert.equal(await viewCount(first.id), 4);
    assert.equal(await viewCount(second.id), 5);
  });

  it("does not count drafts, trashed posts or unknown slugs", async () => {
    const adminId = (await createAdmin()).admin.id;
    const draft = await createPost({ adminId, status: PostStatus.DRAFT });
    const trashed = await createPost({ adminId, status: PostStatus.PUBLISHED });
    await trashed.destroy();

    addView(draft.slug);
    addView(trashed.slug);
    addView("no-such-post");
    await flushViews();

    assert.equal(await viewCount(draft.id), 0);
    assert.equal(await viewCount(trashed.id), 0);
    assert.equal(pendingViewCount(), 0);
  });
});
