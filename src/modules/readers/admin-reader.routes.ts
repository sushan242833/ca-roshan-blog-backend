import { NextFunction, Request, Response, Router } from "express";
import { authMiddleware } from "@middleware/auth.middleware";
import {
  EmptyRequestBody,
  EmptyRequestParams,
  IdRequestParams,
} from "@app-types/http.requests";
import * as controller from "./admin-reader.controller";
import type { PostIdRequestParams } from "./admin-reader.controller";

// Admin reporting on reader accounts. Mounted only when
// FEATURE_FLAG_READER_LOGIN is on; off, every path here 404s. Every route
// needs an admin access token: a reader session token is not a JWT and is
// rejected by authMiddleware like any other bad token.

// Names, emails and reading history: never stored by a browser cache, CDN or
// proxy. Set before authentication, so it covers the 401s too.
function privateNoStore(_req: Request, res: Response, next: NextFunction) {
  res.set("Cache-Control", "private, no-store");
  next();
}

/** /api/v1/admin/readers */
export const adminReaderRouter = Router();
adminReaderRouter.use(privateNoStore);

adminReaderRouter.get<EmptyRequestParams, unknown, EmptyRequestBody>(
  "/",
  authMiddleware,
  controller.listReaders,
);
// Fixed paths before "/:id", so "stats" and "export" are never read as an id.
adminReaderRouter.get<EmptyRequestParams, unknown, EmptyRequestBody>(
  "/stats",
  authMiddleware,
  controller.readerStats,
);
adminReaderRouter.get<EmptyRequestParams, unknown, EmptyRequestBody>(
  "/export",
  authMiddleware,
  controller.exportReaders,
);
adminReaderRouter.get<IdRequestParams, unknown, EmptyRequestBody>(
  "/:id",
  authMiddleware,
  controller.getReader,
);
adminReaderRouter.delete<IdRequestParams, unknown, EmptyRequestBody>(
  "/:id",
  authMiddleware,
  controller.deleteReader,
);

/** /api/v1/admin/reader-posts */
export const adminReaderPostRouter = Router();
adminReaderPostRouter.use(privateNoStore);

adminReaderPostRouter.get<EmptyRequestParams, unknown, EmptyRequestBody>(
  "/",
  authMiddleware,
  controller.listReaderPosts,
);
adminReaderPostRouter.get<PostIdRequestParams, unknown, EmptyRequestBody>(
  "/:postId/readers",
  authMiddleware,
  controller.listPostReaders,
);
