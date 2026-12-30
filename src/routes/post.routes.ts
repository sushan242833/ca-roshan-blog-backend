import { Router } from "express";
import * as controller from "@controllers/post.controller";
import * as chapterController from "@controllers/chapter.controller";
import { authMiddleware } from "@middleware/auth.middleware";
import { viewLimiter } from "@middleware/rate-limit";
import { requireFrontendOrigin } from "@middleware/require-frontend-origin";
import {
  validateCreatePost,
  validatePostIdParam,
  validateUpdatePost,
} from "@validation/post.validation";
import {
  CreatePostRequest,
  EmptyRequestBody,
  EmptyRequestParams,
  IdRequestParams,
  SlugRequestParams,
  UpdatePostRequest,
} from "@app-types/http.requests";

const router = Router();
router.get<EmptyRequestParams, unknown, EmptyRequestBody>(
  "/",
  controller.listPublished,
);
router.get<EmptyRequestParams, unknown, EmptyRequestBody>(
  "/featured",
  controller.listFeatured,
);
// A literal one-segment path, so it MUST stay above the GET /:slug catch-all
// below or "chapter-manifest" would be read as a post slug and 404.
router.get<EmptyRequestParams, unknown, EmptyRequestBody>(
  "/chapter-manifest",
  chapterController.getChapterManifest,
);
router.get<EmptyRequestParams, unknown, EmptyRequestBody>(
  "/admin/list",
  authMiddleware,
  controller.adminList,
);
router.get<EmptyRequestParams, unknown, EmptyRequestBody>(
  "/admin/stats",
  authMiddleware,
  controller.getDashboardStats,
);
router.get<EmptyRequestParams, unknown, EmptyRequestBody>(
  "/admin/trash",
  authMiddleware,
  controller.listTrashedPosts,
);
// Registered after the literal /admin/* routes (which win by order) and
// before the GET /:slug catch-all.
router.get<IdRequestParams, unknown, EmptyRequestBody>(
  "/admin/:id",
  authMiddleware,
  validatePostIdParam,
  controller.getAdminPostById,
);
router.post<EmptyRequestParams, unknown, CreatePostRequest>(
  "/",
  authMiddleware,
  validateCreatePost,
  controller.createPost,
);
router.patch<IdRequestParams, unknown, UpdatePostRequest>(
  "/:id",
  authMiddleware,
  validatePostIdParam,
  validateUpdatePost,
  controller.updatePost,
);
router.delete<IdRequestParams, unknown, EmptyRequestBody>(
  "/:id",
  authMiddleware,
  validatePostIdParam,
  controller.deletePost,
);
router.post<IdRequestParams, unknown, EmptyRequestBody>(
  "/:id/publish",
  authMiddleware,
  validatePostIdParam,
  controller.publishPost,
);
router.post<IdRequestParams, unknown, EmptyRequestBody>(
  "/:id/archive",
  authMiddleware,
  validatePostIdParam,
  controller.archivePost,
);
router.delete<IdRequestParams, unknown, EmptyRequestBody>(
  "/:id/permanent",
  authMiddleware,
  validatePostIdParam,
  controller.permanentlyDeletePost,
);
router.post<IdRequestParams, unknown, EmptyRequestBody>(
  "/:id/restore",
  authMiddleware,
  validatePostIdParam,
  controller.restorePost,
);
router.post<IdRequestParams, unknown, EmptyRequestBody>(
  "/:id/unpublish",
  authMiddleware,
  validatePostIdParam,
  controller.unpublishPost,
);
router.post<IdRequestParams, unknown, EmptyRequestBody>(
  "/:id/preview-token",
  authMiddleware,
  validatePostIdParam,
  controller.generatePreviewToken,
);
// Chapter previews, registered above the two-segment /preview/:token so the
// longer paths are matched first.
router.get<{ token: string }, unknown, EmptyRequestBody>(
  "/preview/:token/chapters",
  chapterController.getPreviewChapterIndex,
);
router.get<{ token: string; chapterId: string }, unknown, EmptyRequestBody>(
  "/preview/:token/chapters/:chapterId",
  chapterController.getPreviewChapter,
);

router.get<{ token: string }, unknown, EmptyRequestBody>(
  "/preview/:token",
  controller.getByPreviewToken,
);
// Registered above the GET /:slug catch-all so they are matched first. These
// are two- and three-segment paths, so they cannot collide with the
// one-segment /:slug, but the ordering keeps the intent obvious.
router.get<SlugRequestParams, unknown, EmptyRequestBody>(
  "/:slug/chapters",
  chapterController.getChapterIndex,
);
router.get<SlugRequestParams & { chapterId: string }, unknown, EmptyRequestBody>(
  "/:slug/chapters/:chapterId",
  chapterController.getChapter,
);

// Counts one reader. Public by design (readers have no account), so it is
// guarded instead by the Origin check, a per-IP-per-post limit and a crawler
// filter in the controller. Always 204: views are buffered and saved within
// the hour, and only published posts are counted then.
router.post<SlugRequestParams, unknown, EmptyRequestBody>(
  "/:slug/view",
  requireFrontendOrigin,
  viewLimiter,
  controller.recordView,
);

router.get<SlugRequestParams, unknown, EmptyRequestBody>(
  "/:slug",
  controller.getBySlug,
);

export default router;
