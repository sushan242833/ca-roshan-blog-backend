import postRepository from "@repositories/post.repository";
import postService from "@services/post.service";
import { shouldPaginate } from "@services/post-chapter.service";
import { Post } from "@models/post.model";
import { PostChapter } from "@models/post-chapter.model";
import {
  toPostSummaryResponse,
  toPublicPostSummaryResponse,
  type ChapterSummary,
  type ChapterIndexResponse,
  type ChapterDetailResponse,
  type ChapterManifestEntry,
} from "@dto/post-response.dto";
import { splitIntoChapters } from "@utils/chapter-split";
import { NotFoundError } from "@errors/http-error";
import { buildPreviewHtml, isLocked } from "@utils/locked-content";

// Who a chapter is being served to. "public" is the anonymous, ISR-cached read
// and gets the locked view of a "Requires login" post; "reader" is a signed-in
// reader (the /api/v1/reader routes) and gets everything.
type Audience = "public" | "reader";

export interface ReaderChapterResult {
  post: Post;
  chapter: ChapterDetailResponse;
}

function toSummary(c: ChapterSummary): ChapterSummary {
  return {
    id: c.id,
    title: c.title,
    order: c.order,
    excerpt: c.excerpt,
  };
}

function toRowSummary(row: PostChapter): ChapterSummary {
  return {
    id: row.chapterId,
    title: row.title,
    order: row.order,
    excerpt: row.excerpt ?? null,
  };
}

class ChapterService {
  private buildIndex(post: Post): ChapterIndexResponse {
    const summary = toPostSummaryResponse(post);
    const chapters = splitIntoChapters(post.content, post.title);

    if (!shouldPaginate(post.content, chapters)) {
      return {
        ...summary,
        paginated: false,
        totalChapters: 1,
        chapters: [],
        content: post.content,
        locked: false,
      };
    }

    return {
      ...summary,
      paginated: true,
      totalChapters: chapters.length,
      chapters: chapters.map(toSummary),
      content: null,
      locked: false,
    };
  }

  private buildChapter(post: Post, chapterId: string): ChapterDetailResponse {
    const chapters = splitIntoChapters(post.content, post.title);
    const idx = chapters.findIndex((c) => c.id === chapterId);
    if (idx === -1) throw new NotFoundError("Chapter not found.");

    const current = chapters[idx];
    const summary = toPostSummaryResponse(post);

    return {
      ...summary,
      totalChapters: chapters.length,
      chapter: {
        id: current.id,
        title: current.title,
        order: current.order,
        html: current.html,
        excerpt: current.excerpt,
      },
      prev: idx > 0 ? toSummary(chapters[idx - 1]) : null,
      next: idx + 1 < chapters.length ? toSummary(chapters[idx + 1]) : null,
      locked: false,
    };
  }

  async getIndex(slug: string): Promise<ChapterIndexResponse> {
    const post = await postRepository.findPublishedBySlugLean(slug);
    if (!post) throw new NotFoundError("Post not found.");

    // No view is counted here (see PostService.getBySlug).
    const summary = toPublicPostSummaryResponse(post);

    // A paginated post's contents page is free even when the post is locked:
    // it lists titles and excerpts only, and the first chapter is free too.
    if (post.paginated) {
      const chapters = await postRepository.findPublishedChapterList(post.id);

      if (chapters.length > 0) {
        return {
          ...summary,
          paginated: true,
          totalChapters: post.chapterCount,
          chapters: chapters.map(toRowSummary),
          content: null,
          locked: false,
        };
      }
    }

    const content = (await postRepository.findContentById(post.id)) ?? "";
    const locked = isLocked(post);
    return {
      ...summary,
      paginated: false,
      totalChapters: 1,
      chapters: [],
      content: locked ? buildPreviewHtml(content) : content,
      locked,
    };
  }

  async getManifest(): Promise<ChapterManifestEntry[]> {
    const rows = await postRepository.findChapterManifest();

    const bySlug = new Map<string, string[]>();
    for (const row of rows) {
      const slug = row.post?.slug;
      if (!slug) continue;

      const ids = bySlug.get(slug);
      if (ids) ids.push(row.chapterId);
      else bySlug.set(slug, [row.chapterId]);
    }

    const lockedSlugs = new Set(
      rows.filter((row) => row.post && isLocked(row.post)).map((row) => row.post!.slug),
    );
    return [...bySlug].map(([slug, chapterIds]) => ({
      slug,
      chapterIds,
      requiresLogin: lockedSlugs.has(slug),
    }));
  }

  async getChapter(
    slug: string,
    chapterId: string,
  ): Promise<ChapterDetailResponse> {
    return (await this.loadChapter(slug, chapterId, "public")).chapter;
  }

  // The full chapter for a signed-in reader, with the post it belongs to so
  // the caller can record the read.
  async getChapterForReader(
    slug: string,
    chapterId: string,
  ): Promise<ReaderChapterResult> {
    return this.loadChapter(slug, chapterId, "reader");
  }

  private async loadChapter(
    slug: string,
    chapterId: string,
    audience: Audience,
  ): Promise<ReaderChapterResult> {
    const post = await postRepository.findPublishedBySlugLean(slug);
    if (!post) throw new NotFoundError("Post not found.");

    const row = await postRepository.findPublishedChapter(post.id, chapterId);
    if (!row) throw new NotFoundError("Chapter not found.");

    const { prev, next } = await postRepository.findAdjacentChapterSummaries(
      post.id,
      row.order,
    );

    // The first chapter (no previous one) is free; the rest of a locked post
    // keeps its title and excerpt, and its body is withheld.
    const locked = audience === "public" && isLocked(post) && prev !== null;

    return {
      post,
      chapter: {
        ...(audience === "public"
          ? toPublicPostSummaryResponse(post)
          : toPostSummaryResponse(post)),
        totalChapters: post.chapterCount,
        chapter: {
          id: row.chapterId,
          title: row.title,
          order: row.order,
          html: locked ? "" : row.html,
          excerpt: row.excerpt ?? null,
        },
        prev: prev ? toRowSummary(prev) : null,
        next: next ? toRowSummary(next) : null,
        locked,
      },
    };
  }

  async getPreviewIndex(token: string): Promise<ChapterIndexResponse> {
    return this.buildIndex(await postService.resolvePreviewPost(token));
  }

  async getPreviewChapter(
    token: string,
    chapterId: string,
  ): Promise<ChapterDetailResponse> {
    return this.buildChapter(
      await postService.resolvePreviewPost(token),
      chapterId,
    );
  }
}

const chapterService = new ChapterService();
export default chapterService;
