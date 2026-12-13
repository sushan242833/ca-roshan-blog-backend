import { Router } from "express";
import {
  getPublicNotice,
  listLatestNotices,
  listPublicNotices,
} from "./notice.controller";
import {
  validatePublicNoticeDetailQuery,
  validatePublicNoticeListQuery,
} from "./notice.validation";

// Public notices. Mounted at /api/v1/notices only when FEATURE_FLAG_NOTICES is
// on; /latest is declared before /:slug so it is never read as a slug.
const router = Router();

router.get("/", validatePublicNoticeListQuery, listPublicNotices);
router.get("/latest", listLatestNotices);
router.get("/:slug", validatePublicNoticeDetailQuery, getPublicNotice);

export default router;
