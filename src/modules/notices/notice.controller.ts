import { NextFunction, Request, Response } from "express";
import { ParamsDictionary } from "express-serve-static-core";
import { IdRequestParams, SlugRequestParams } from "@app-types/http.requests";
import { AuditAction, auditContext, recordAudit } from "@utils/audit";
import { paginationMeta } from "@utils/pagination";
import noticeService from "./notice.service";
import noticePinService from "./notice-pin.service";
import noticeAuthorityService from "./notice-authority.service";
import {
  AdminNoticeListResponse,
  PublicNoticeDetailResponse,
  PublicNoticeListResponse,
  toAdminNoticeDetailResponse,
  toAdminNoticeListQuery,
  toAdminNoticeSummaryResponse,
  toCreateNoticeAuthorityDto,
  toCreateNoticeDto,
  toNoticeAuthorityResponse,
  toNoticeDetailResponse,
  toNoticeSummaryResponse,
  toPinNoticeDto,
  toPublicNoticeDetailQuery,
  toPublicNoticeListQuery,
  toUpdateNoticeAuthorityDto,
  toUpdateNoticeDto,
  toNoticeTrashQuery,
  toTrashedNoticeResponse,
} from "./notice.dto";

type AnyRequest<P extends ParamsDictionary = ParamsDictionary> = Request<
  P,
  unknown,
  Record<string, unknown>
>;

function query(req: Request<ParamsDictionary, unknown, unknown>): Record<string, unknown> {
  return req.query as Record<string, unknown>;
}

// Audit failures are swallowed inside recordAudit, so awaiting this never
// turns a successful write into an error.
async function audit(
  req: Request<ParamsDictionary, unknown, unknown>,
  action: AuditAction,
  targetId: string,
): Promise<void> {
  const { ip, userAgent } = auditContext(req);
  await recordAudit({
    action,
    outcome: "success",
    actorId: req.user?.id ?? null,
    targetType: "notice",
    targetId,
    ip,
    userAgent,
  });
}

// ---------------------------------------------------------------------------
// Public
// ---------------------------------------------------------------------------

export async function listPublicNotices(
  req: AnyRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const listQuery = toPublicNoticeListQuery(query(req));
    const result = await noticeService.listPublic(listQuery);
    const data: PublicNoticeListResponse = {
      pinned: result.pinned.map(toNoticeSummaryResponse),
      items: result.items.map(toNoticeSummaryResponse),
      pagination: paginationMeta(listQuery.page, listQuery.limit, result.total),
    };
    return res.json({ success: true, data });
  } catch (err) {
    return next(err);
  }
}

export async function listLatestNotices(
  _req: AnyRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const notices = await noticeService.listLatest();
    return res.json({ success: true, data: notices.map(toNoticeSummaryResponse) });
  } catch (err) {
    return next(err);
  }
}

export async function getPublicNotice(
  req: AnyRequest<SlugRequestParams>,
  res: Response,
  next: NextFunction,
) {
  try {
    const result = await noticeService.getPublicBySlug(
      req.params.slug,
      toPublicNoticeDetailQuery(query(req)),
    );
    const data: PublicNoticeDetailResponse = {
      ...toNoticeDetailResponse(result.notice),
      previousSlug: result.previousSlug,
      nextSlug: result.nextSlug,
    };
    return res.json({ success: true, data });
  } catch (err) {
    return next(err);
  }
}

export async function listNoticeAuthorities(
  req: AnyRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const authorities = await noticeAuthorityService.list({
      withPublicNotices: req.query.hasNotices === "true",
    });
    return res.json({
      success: true,
      data: authorities.map(toNoticeAuthorityResponse),
    });
  } catch (err) {
    return next(err);
  }
}

// ---------------------------------------------------------------------------
// Admin: notices
// ---------------------------------------------------------------------------

export async function listAdminNotices(
  req: AnyRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const listQuery = toAdminNoticeListQuery(query(req));
    const result = await noticeService.listAdmin(listQuery);
    const data: AdminNoticeListResponse = {
      items: result.items.map(toAdminNoticeSummaryResponse),
      pagination: paginationMeta(listQuery.page, listQuery.limit, result.total),
    };
    return res.json({ success: true, data });
  } catch (err) {
    return next(err);
  }
}

export async function getAdminNoticeStats(
  _req: AnyRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    return res.json({ success: true, data: await noticeService.stats() });
  } catch (err) {
    return next(err);
  }
}

export async function getAdminNotice(
  req: AnyRequest<IdRequestParams>,
  res: Response,
  next: NextFunction,
) {
  try {
    const notice = await noticeService.getById(req.params.id);
    return res.json({ success: true, data: toAdminNoticeDetailResponse(notice) });
  } catch (err) {
    return next(err);
  }
}

export async function createNotice(
  req: AnyRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const result = await noticeService.create(toCreateNoticeDto(req.body));
    // Publishing and pinning change what visitors see, so both are audited
    // like post.publish and post.featured_slots.
    if (result.published) {
      await audit(req, "notice.publish", result.notice.id);
    }
    if (result.pinChanged) {
      await audit(req, "notice.pin", result.notice.id);
    }
    return res
      .status(201)
      .json({ success: true, data: toAdminNoticeDetailResponse(result.notice) });
  } catch (err) {
    return next(err);
  }
}

export async function updateNotice(
  req: AnyRequest<IdRequestParams>,
  res: Response,
  next: NextFunction,
) {
  try {
    const result = await noticeService.update(
      req.params.id,
      toUpdateNoticeDto(req.body),
    );
    if (result.published) {
      await audit(req, "notice.publish", result.notice.id);
    }
    if (result.pinChanged) {
      await audit(req, "notice.pin", result.notice.id);
    }
    return res.json({ success: true, data: toAdminNoticeDetailResponse(result.notice) });
  } catch (err) {
    return next(err);
  }
}

export async function deleteNotice(
  req: AnyRequest<IdRequestParams>,
  res: Response,
  next: NextFunction,
) {
  try {
    await noticeService.delete(req.params.id);
    await audit(req, "notice.delete", req.params.id);
    return res.status(204).send();
  } catch (err) {
    return next(err);
  }
}

export async function listTrashedNotices(
  req: AnyRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const trashQuery = toNoticeTrashQuery(query(req));
    const result = await noticeService.listTrashed(trashQuery.page, trashQuery.limit);
    return res.json({
      success: true,
      data: {
        items: result.items.map(toTrashedNoticeResponse),
        pagination: paginationMeta(trashQuery.page, trashQuery.limit, result.total),
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function restoreNotice(
  req: AnyRequest<IdRequestParams>,
  res: Response,
  next: NextFunction,
) {
  try {
    const notice = await noticeService.restore(req.params.id);
    await audit(req, "notice.restore", req.params.id);
    return res.json({ success: true, data: toAdminNoticeDetailResponse(notice) });
  } catch (err) {
    return next(err);
  }
}

export async function permanentlyDeleteNotice(
  req: AnyRequest<IdRequestParams>,
  res: Response,
  next: NextFunction,
) {
  try {
    await noticeService.permanentlyDelete(req.params.id);
    await audit(req, "notice.permanent_delete", req.params.id);
    return res.status(204).send();
  } catch (err) {
    return next(err);
  }
}

export async function pinNotice(
  req: AnyRequest<IdRequestParams>,
  res: Response,
  next: NextFunction,
) {
  try {
    const result = await noticePinService.pin(req.params.id, toPinNoticeDto(req.body));
    await audit(req, "notice.pin", req.params.id);
    return res.json({ success: true, data: toAdminNoticeDetailResponse(result.notice) });
  } catch (err) {
    return next(err);
  }
}

export async function unpinNotice(
  req: AnyRequest<IdRequestParams>,
  res: Response,
  next: NextFunction,
) {
  try {
    const result = await noticePinService.unpin(req.params.id);
    if (result.changed) {
      await audit(req, "notice.pin", req.params.id);
    }
    return res.json({ success: true, data: toAdminNoticeDetailResponse(result.notice) });
  } catch (err) {
    return next(err);
  }
}

// ---------------------------------------------------------------------------
// Admin: authorities
// ---------------------------------------------------------------------------

export async function createNoticeAuthority(
  req: AnyRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const authority = await noticeAuthorityService.create(
      toCreateNoticeAuthorityDto(req.body),
    );
    return res
      .status(201)
      .json({ success: true, data: toNoticeAuthorityResponse(authority) });
  } catch (err) {
    return next(err);
  }
}

export async function updateNoticeAuthority(
  req: AnyRequest<IdRequestParams>,
  res: Response,
  next: NextFunction,
) {
  try {
    const authority = await noticeAuthorityService.update(
      req.params.id,
      toUpdateNoticeAuthorityDto(req.body),
    );
    return res.json({ success: true, data: toNoticeAuthorityResponse(authority) });
  } catch (err) {
    return next(err);
  }
}

export async function deleteNoticeAuthority(
  req: AnyRequest<IdRequestParams>,
  res: Response,
  next: NextFunction,
) {
  try {
    await noticeAuthorityService.delete(req.params.id);
    return res.status(204).send();
  } catch (err) {
    return next(err);
  }
}
