import { Request, Response, NextFunction } from "express";
import { UnauthorizedError, ValidationError } from "@errors/http-error";
import { PostStatus } from "@models/post.model";
import postService from "@services/post.service";
import newsletterService from "@services/newsletter.service";
import { addView } from "@services/view-buffer";
import { AuthenticatedAdmin } from "@app-types/authenticated-admin";
import {
  CreatePostRequest,
  EmptyRequestBody,
  EmptyRequestParams,
  IdRequestParams,
  SlugRequestParams,
  UpdatePostRequest,
} from "@app-types/http.requests";
import { auditContext, recordAudit } from "@utils/audit";
import {
  MAX_LIMIT,
  RequestQuery,
  getQueryString,
  getPositiveIntegerQuery as readPositiveInteger,
} from "@utils/query-params";

const DEFAULT_PUBLIC_LIMIT = 10;
const DEFAULT_ADMIN_LIMIT = 20;
const MAX_PAGE = 1000;
// The home page shows at most six featured posts (one per slot).
const MAX_FEATURED_LIMIT = 6;

// Post lists have always treated a blank ?page= / ?limit= as absent.
function getPositiveIntegerQuery(
  req: { query: RequestQuery },
  field: string,
  fallback: number,
  max?: number,
): number {
  return readPositiveInteger(req, field, fallback, { max, blankIsAbsent: true });
}

function getSearchQuery(req: { query: RequestQuery }): string | undefined {
  return getQueryString(req.query.search) ?? getQueryString(req.query.q);
}

function getBooleanQuery(
  req: { query: RequestQuery },
  field: string,
): boolean | undefined {
  const rawValue = getQueryString(req.query[field]);
  if (typeof rawValue === "undefined") {
    return undefined;
  }

  if (rawValue === "true") {
    return true;
  }

  if (rawValue === "false") {
    return false;
  }

  throw new ValidationError([
    { field, message: `${field} must be true or false.` },
  ]);
}

function getPostStatusQuery(
  req: { query: RequestQuery },
): PostStatus | undefined {
  const rawValue = getQueryString(req.query.status);
  if (typeof rawValue === "undefined") {
    return undefined;
  }

  // status maps to a Postgres ENUM; an unchecked cast lets a bad value reach
  // the DB and surface as a 500. Validate here so it's a 400 instead.
  if (!Object.values(PostStatus).includes(rawValue as PostStatus)) {
    throw new ValidationError([
      { field: "status", message: "status is not a valid post status." },
    ]);
  }

  return rawValue as PostStatus;
}

function getAdminId(req: { user?: AuthenticatedAdmin }): string {
  if (!req.user?.id) {
    throw new UnauthorizedError("Admin authentication is required.");
  }

  return req.user.id;
}

export async function createPost(
  req: Request<EmptyRequestParams, unknown, CreatePostRequest>,
  res: Response,
  next: NextFunction,
) {
  try {
    const post = await postService.create(getAdminId(req), req.body);
    return res.status(201).json({ success: true, data: post });
  } catch (err) {
    return next(err);
  }
}

export async function updatePost(
  req: Request<IdRequestParams, unknown, UpdatePostRequest>,
  res: Response,
  next: NextFunction,
) {
  try {
    const post = await postService.update(req.params.id, req.body);
    return res.json({ success: true, data: post });
  } catch (err) {
    return next(err);
  }
}

export async function deletePost(
  req: Request<IdRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    await postService.softDelete(req.params.id);

    const { ip, userAgent } = auditContext(req);
    await recordAudit({
      action: "post.delete",
      outcome: "success",
      actorId: req.user?.id ?? null,
      targetType: "post",
      targetId: req.params.id,
      ip,
      userAgent,
    });

    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
}

export async function listTrashedPosts(
  req: Request<EmptyRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const result = await postService.listTrashed(
      getPositiveIntegerQuery(req, "page", 1, MAX_PAGE),
      getPositiveIntegerQuery(req, "limit", DEFAULT_ADMIN_LIMIT, MAX_LIMIT),
    );
    return res.json({ success: true, data: result });
  } catch (err) {
    return next(err);
  }
}

export async function permanentlyDeletePost(
  req: Request<IdRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    await postService.permanentlyDelete(req.params.id);

    const { ip, userAgent } = auditContext(req);
    await recordAudit({
      action: "post.permanent_delete",
      outcome: "success",
      actorId: req.user?.id ?? null,
      targetType: "post",
      targetId: req.params.id,
      ip,
      userAgent,
    });

    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
}

export async function restorePost(
  req: Request<IdRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const post = await postService.restore(req.params.id);

    const { ip, userAgent } = auditContext(req);
    await recordAudit({
      action: "post.restore",
      outcome: "success",
      actorId: req.user?.id ?? null,
      targetType: "post",
      targetId: req.params.id,
      ip,
      userAgent,
    });

    return res.json({ success: true, data: post });
  } catch (err) {
    return next(err);
  }
}

export async function publishPost(
  req: Request<IdRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const post = await postService.publish(req.params.id);

    const { ip, userAgent } = auditContext(req);
    await recordAudit({
      action: "post.publish",
      outcome: "success",
      actorId: req.user?.id ?? null,
      targetType: "post",
      targetId: req.params.id,
      ip,
      userAgent,
    });

    return res.json({ success: true, data: post });
  } catch (err) {
    return next(err);
  }
}

export async function archivePost(
  req: Request<IdRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const post = await postService.archive(req.params.id);
    return res.json({ success: true, data: post });
  } catch (err) {
    return next(err);
  }
}

export async function unpublishPost(
  req: Request<IdRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const post = await postService.unpublish(req.params.id);
    return res.json({ success: true, data: post });
  } catch (err) {
    return next(err);
  }
}

export async function listPublished(
  req: Request<EmptyRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const result = await postService.getPublished({
      page: getPositiveIntegerQuery(req, "page", 1, MAX_PAGE),
      limit: getPositiveIntegerQuery(req, "limit", DEFAULT_PUBLIC_LIMIT, MAX_LIMIT),
      search: getSearchQuery(req),
      category: getQueryString(req.query.category),
      tag: getQueryString(req.query.tag),
      featured: getBooleanQuery(req, "featured"),
      hero: getBooleanQuery(req, "hero"),
    });
    return res.json({ success: true, data: result });
  } catch (err) {
    return next(err);
  }
}

export async function listFeatured(
  req: Request<EmptyRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const result = await postService.getFeatured(
      getPositiveIntegerQuery(req, "page", 1),
      // The default is clamped too: an absent limit is returned unclamped.
      getPositiveIntegerQuery(
        req,
        "limit",
        Math.min(DEFAULT_PUBLIC_LIMIT, MAX_FEATURED_LIMIT),
        MAX_FEATURED_LIMIT,
      ),
    );
    return res.json({ success: true, data: result });
  } catch (err) {
    return next(err);
  }
}

export async function getBySlug(
  req: Request<SlugRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const post = await postService.getBySlug(req.params.slug);
    return res.json({ success: true, data: post });
  } catch (err) {
    return next(err);
  }
}

// Crawlers, link previewers, scripts and headless browsers are not readers.
// Matched on the User-Agent; a client that lies about it is bounded by
// viewLimiter. A request without a User-Agent is not counted either.
const CRAWLER_USER_AGENT =
  /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|embedly|whatsapp|telegram|discord|slack|curl|wget|python-requests|axios|node-fetch|go-http|okhttp|java\//i;

// No database call: the view is buffered and saved within the hour
// (services/view-buffer.ts). The slug is checked only then, so the answer is
// always 204; drafts, trashed posts and unknown slugs are simply not counted.
export function recordView(
  req: Request<SlugRequestParams, unknown, EmptyRequestBody>,
  res: Response,
) {
  const userAgent = req.get("user-agent") ?? "";
  if (userAgent && !CRAWLER_USER_AGENT.test(userAgent)) {
    addView(req.params.slug);
  }
  return res.status(204).end();
}

export async function adminList(
  req: Request<EmptyRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const result = await postService.adminList({
      page: getPositiveIntegerQuery(req, "page", 1, MAX_PAGE),
      limit: getPositiveIntegerQuery(req, "limit", DEFAULT_ADMIN_LIMIT, MAX_LIMIT),
      search: getSearchQuery(req),
      status: getPostStatusQuery(req),
      includeDeleted: getBooleanQuery(req, "includeDeleted") ?? false,
    });
    return res.json({ success: true, data: result });
  } catch (err) {
    return next(err);
  }
}

export async function getDashboardStats(
  _req: Request<EmptyRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const [postStats, subscriberStats] = await Promise.all([
      postService.getDashboardStats(),
      newsletterService.stats(),
    ]);
    return res.json({
      success: true,
      data: {
        totalPosts: postStats.totalPosts,
        published: postStats.published,
        drafts: postStats.drafts,
        archived: postStats.archived,
        totalSubscribers: subscriberStats.total,
        activeSubscribers: subscriberStats.active,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function generatePreviewToken(
  req: Request<IdRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const result = await postService.generatePreviewToken(req.params.id);

    // The generated token grants read access to an unpublished post, so its
    // creation is recorded. The token itself is never written to the row.
    const { ip, userAgent } = auditContext(req);
    await recordAudit({
      action: "post.preview_token",
      outcome: "success",
      actorId: req.user?.id ?? null,
      targetType: "post",
      targetId: req.params.id,
      ip,
      userAgent,
    });

    return res.json({ success: true, data: result });
  } catch (err) {
    return next(err);
  }
}

export async function getByPreviewToken(
  req: Request<{ token: string }, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const post = await postService.getByPreviewToken(req.params.token);
    return res.json({ success: true, data: post });
  } catch (err) {
    return next(err);
  }
}

export async function getAdminPostById(
  req: Request<IdRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const post = await postService.getAdminById(req.params.id);
    return res.json({ success: true, data: post });
  } catch (err) {
    return next(err);
  }
}

export default {
  createPost,
  updatePost,
  deletePost,
  listTrashedPosts,
  permanentlyDeletePost,
  restorePost,
  publishPost,
  archivePost,
  unpublishPost,
  listPublished,
  listFeatured,
  getBySlug,
  recordView,
  adminList,
  getDashboardStats,
  generatePreviewToken,
  getByPreviewToken,
  getAdminPostById,
};
