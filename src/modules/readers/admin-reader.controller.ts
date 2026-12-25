import { NextFunction, Request, Response } from "express";
import { ParamsDictionary } from "express-serve-static-core";
import { ValidationError } from "@errors/http-error";
import {
  EmptyRequestBody,
  EmptyRequestParams,
  IdRequestParams,
} from "@app-types/http.requests";
import { auditContext, recordAudit } from "@utils/audit";
import { isUuid } from "@utils/uuid";
import {
  MAX_LIMIT,
  RequestQuery,
  getPositiveIntegerQuery,
  getQueryString,
} from "@utils/query-params";
import adminReaderService from "./admin-reader.service";
import { READER_SORTS, ReaderListFilters, ReaderSort } from "./admin-reader.repository";

const DEFAULT_ADMIN_LIMIT = 20;

export interface PostIdRequestParams extends ParamsDictionary {
  postId: string;
}

function getSort(req: { query: RequestQuery }): ReaderSort {
  const raw = getQueryString(req.query.sort);
  if (raw === undefined || raw.trim() === "") return "newest";
  if ((READER_SORTS as readonly string[]).includes(raw)) return raw as ReaderSort;
  throw new ValidationError([
    { field: "sort", message: `sort must be one of: ${READER_SORTS.join(", ")}.` },
  ]);
}

function getFilters(req: { query: RequestQuery }): ReaderListFilters {
  return {
    search: getQueryString(req.query.search) ?? getQueryString(req.query.q),
    sort: getSort(req),
  };
}

function getPage(req: { query: RequestQuery }): { page: number; limit: number } {
  return {
    page: getPositiveIntegerQuery(req, "page", 1, { blankIsAbsent: true }),
    limit: getPositiveIntegerQuery(req, "limit", DEFAULT_ADMIN_LIMIT, {
      max: MAX_LIMIT,
      blankIsAbsent: true,
    }),
  };
}

function requireUuid(value: string, field: string): string {
  if (!isUuid(value)) {
    throw new ValidationError([{ field, message: `${field} must be a valid UUID.` }]);
  }
  return value;
}

// Today in Nepal, for the export's suggested file name.
function nepalToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kathmandu",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export async function listReaders(
  req: Request<EmptyRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const { page, limit } = getPage(req);
    const result = await adminReaderService.list(getFilters(req), page, limit);
    return res.json({ success: true, data: result });
  } catch (err) {
    return next(err);
  }
}

export async function readerStats(
  _req: Request<EmptyRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    return res.json({ success: true, data: await adminReaderService.stats() });
  } catch (err) {
    return next(err);
  }
}

export async function exportReaders(
  req: Request<EmptyRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const { csv } = await adminReaderService.exportCsv(getFilters(req));

    // Who exported, never whose rows: the audit row holds no name or email.
    const { ip, userAgent } = auditContext(req);
    await recordAudit({
      action: "readers.export",
      outcome: "success",
      actorId: req.user?.id ?? null,
      targetType: "reader",
      ip,
      userAgent,
    });

    // The frontend is on another origin and does not read this header (it
    // names the file itself); it is here for direct API use.
    res.set("Content-Type", "text/csv; charset=utf-8");
    res.set("Content-Disposition", `attachment; filename="readers-${nepalToday()}.csv"`);
    return res.send(csv);
  } catch (err) {
    return next(err);
  }
}

export async function getReader(
  req: Request<IdRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const id = requireUuid(req.params.id, "id");
    return res.json({ success: true, data: await adminReaderService.getReader(id) });
  } catch (err) {
    return next(err);
  }
}

export async function deleteReader(
  req: Request<IdRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const id = requireUuid(req.params.id, "id");
    await adminReaderService.deleteReader(id);

    // The reader id only: the name and email are gone with the row.
    const { ip, userAgent } = auditContext(req);
    await recordAudit({
      action: "readers.delete",
      outcome: "success",
      actorId: req.user?.id ?? null,
      targetType: "reader",
      targetId: id,
      ip,
      userAgent,
    });

    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
}

export async function listReaderPosts(
  req: Request<EmptyRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const { page, limit } = getPage(req);
    return res.json({ success: true, data: await adminReaderService.listPosts(page, limit) });
  } catch (err) {
    return next(err);
  }
}

export async function listPostReaders(
  req: Request<PostIdRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const postId = requireUuid(req.params.postId, "postId");
    const { page, limit } = getPage(req);
    return res.json({
      success: true,
      data: await adminReaderService.listPostReaders(postId, page, limit),
    });
  } catch (err) {
    return next(err);
  }
}
