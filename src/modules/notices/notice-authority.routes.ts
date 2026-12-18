import { Router } from "express";
import { authMiddleware } from "@middleware/auth.middleware";
import {
  createNoticeAuthority,
  deleteNoticeAuthority,
  listNoticeAuthorities,
  updateNoticeAuthority,
} from "./notice.controller";
import {
  validateCreateNoticeAuthority,
  validateIdParam,
  validateUpdateNoticeAuthority,
} from "./notice.validation";

// Public list, mounted at /api/v1/notice-authorities.
const publicRouter = Router();
publicRouter.get("/", listNoticeAuthorities);

// Admin writes, mounted at /api/v1/admin/notice-authorities.
const adminRouter = Router();
adminRouter.use(authMiddleware);
adminRouter.post("/", validateCreateNoticeAuthority, createNoticeAuthority);
adminRouter.patch(
  "/:id",
  validateIdParam,
  validateUpdateNoticeAuthority,
  updateNoticeAuthority,
);
adminRouter.delete("/:id", validateIdParam, deleteNoticeAuthority);

export { publicRouter as noticeAuthorityRoutes, adminRouter as adminNoticeAuthorityRoutes };
export default publicRouter;
