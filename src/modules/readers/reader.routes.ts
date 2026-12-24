import { Router } from "express";
import { readerLoginLimiter } from "@middleware/rate-limit";
import { requireFrontendOrigin } from "@middleware/require-frontend-origin";
import {
  EmptyRequestBody,
  EmptyRequestParams,
  SlugRequestParams,
} from "@app-types/http.requests";
import * as controller from "./reader.controller";
import { readerAuthMiddleware } from "./reader-auth.middleware";
import { validateReaderLogin, type ReaderLoginRequest } from "./reader.validation";

// Reader accounts (Google sign-in) and the full text of "Requires login"
// posts. Mounted at /api/v1/reader only when FEATURE_FLAG_READER_LOGIN is on;
// off, every route here 404s. Nothing here accepts an admin token.
const router = Router();

// The only public route: a Google ID token in, a reader session out.
router.post<EmptyRequestParams, unknown, ReaderLoginRequest>(
  "/login",
  requireFrontendOrigin,
  readerLoginLimiter,
  validateReaderLogin,
  controller.login,
);

router.get<EmptyRequestParams, unknown, EmptyRequestBody>(
  "/me",
  readerAuthMiddleware,
  controller.me,
);
router.delete<EmptyRequestParams, unknown, EmptyRequestBody>(
  "/me",
  readerAuthMiddleware,
  controller.deleteAccount,
);
router.post<EmptyRequestParams, unknown, EmptyRequestBody>(
  "/logout",
  readerAuthMiddleware,
  controller.logout,
);

router.get<SlugRequestParams, unknown, EmptyRequestBody>(
  "/posts/:slug",
  readerAuthMiddleware,
  controller.getPost,
);
router.get<SlugRequestParams & { chapterId: string }, unknown, EmptyRequestBody>(
  "/posts/:slug/chapters/:chapterId",
  readerAuthMiddleware,
  controller.getChapter,
);

export default router;
