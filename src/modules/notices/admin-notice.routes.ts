import { Router } from "express";
import { authMiddleware } from "@middleware/auth.middleware";
import {
  createNotice,
  deleteNotice,
  getAdminNotice,
  getAdminNoticeStats,
  listAdminNotices,
  pinNotice,
  unpinNotice,
  updateNotice,
} from "./notice.controller";
import {
  validateAdminNoticeListQuery,
  validateCreateNotice,
  validateIdParam,
  validatePinNotice,
  validateUpdateNotice,
} from "./notice.validation";

// Admin notices, mounted at /api/v1/admin/notices. Auth is applied to the whole
// router so no route added here can be reached without a token.
const router = Router();

router.use(authMiddleware);

router.get("/", validateAdminNoticeListQuery, listAdminNotices);
router.get("/stats", getAdminNoticeStats);
router.get("/:id", validateIdParam, getAdminNotice);
router.post("/", validateCreateNotice, createNotice);
router.patch("/:id", validateIdParam, validateUpdateNotice, updateNotice);
router.delete("/:id", validateIdParam, deleteNotice);
router.post("/:id/pin", validateIdParam, validatePinNotice, pinNotice);
router.delete("/:id/pin", validateIdParam, unpinNotice);

export default router;
