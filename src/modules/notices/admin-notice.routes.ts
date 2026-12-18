import { Router } from "express";
import { authMiddleware } from "@middleware/auth.middleware";
import {
  createNotice,
  deleteNotice,
  getAdminNotice,
  getAdminNoticeStats,
  listAdminNotices,
  listTrashedNotices,
  permanentlyDeleteNotice,
  restoreNotice,
  pinNotice,
  unpinNotice,
  updateNotice,
} from "./notice.controller";
import {
  validateAdminNoticeListQuery,
  validateCreateNotice,
  validateIdParam,
  validateNoticeTrashQuery,
  validatePinNotice,
  validateUpdateNotice,
} from "./notice.validation";

// Admin notices, mounted at /api/v1/admin/notices. Auth is applied to the whole
// router so no route added here can be reached without a token.
const router = Router();

router.use(authMiddleware);

router.get("/", validateAdminNoticeListQuery, listAdminNotices);
router.get("/stats", getAdminNoticeStats);
// Literal path, so it must stay above GET /:id.
router.get("/trash", validateNoticeTrashQuery, listTrashedNotices);
router.get("/:id", validateIdParam, getAdminNotice);
router.post("/", validateCreateNotice, createNotice);
router.patch("/:id", validateIdParam, validateUpdateNotice, updateNotice);
router.delete("/:id", validateIdParam, deleteNotice);
router.post("/:id/restore", validateIdParam, restoreNotice);
router.delete("/:id/permanent", validateIdParam, permanentlyDeleteNotice);
router.post("/:id/pin", validateIdParam, validatePinNotice, pinNotice);
router.delete("/:id/pin", validateIdParam, unpinNotice);

export default router;
