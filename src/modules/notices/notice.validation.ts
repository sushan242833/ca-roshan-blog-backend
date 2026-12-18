import { NextFunction, Request, Response } from "express";
import { ParamsDictionary } from "express-serve-static-core";
import { ValidationError, ValidationIssue } from "@errors/http-error";
import { isUuid } from "@utils/uuid";
import { NoticeFormat, NoticeStatus } from "./notice.model";
import {
  AUTHORITY_NAME_MAX,
  AUTHORITY_SHORT_NAME_MAX,
  AUTHORITY_SLUG_MAX,
  NOTICE_FORMAT_QUERY_VALUES,
  NOTICE_MAX_ATTACHMENTS,
  NOTICE_MAX_PAGE_SIZE,
  NOTICE_REFERENCE_NO_MAX,
  NOTICE_SUMMARY_MAX,
  NOTICE_META_TITLE_MAX,
  NOTICE_META_DESCRIPTION_MAX,
  NOTICE_TITLE_MAX,
} from "./notice.dto";
import { NOTICE_ADMIN_TABS, NOTICE_SORTS } from "./notice.repository";

// Shape checks only: types, lengths, formats and enums. Whether the authority
// or media exists, and every date/format rule, is decided by the service.

const DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
// An explicit offset is required, so "10:00" is never read in the server's zone.
const DATE_TIME_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;

type Body = Record<string, unknown>;

function isRecord(value: unknown): value is Body {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// A real calendar date, so 2026-02-30 is rejected rather than rolled over.
export function isDateOnly(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  const match = DATE_REGEX.exec(value);
  if (!match) {
    return false;
  }
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function isDateTime(value: unknown): value is string {
  return (
    typeof value === "string" &&
    DATE_TIME_REGEX.test(value) &&
    !Number.isNaN(new Date(value).getTime())
  );
}

function present(body: Body, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined;
}

function checkString(
  body: Body,
  key: string,
  errors: ValidationIssue[],
  options: { required: boolean; nullable: boolean; min?: number; max: number },
): void {
  if (!present(body, key)) {
    if (options.required) {
      errors.push({ field: key, message: `${key} is required.` });
    }
    return;
  }
  const value = body[key];
  if (value === null) {
    if (!options.nullable) {
      errors.push({ field: key, message: `${key} must not be null.` });
    }
    return;
  }
  if (typeof value !== "string") {
    errors.push({ field: key, message: `${key} must be a string.` });
    return;
  }
  const length = value.trim().length;
  const min = options.min ?? 0;
  if (length < min || length > options.max) {
    errors.push({
      field: key,
      message:
        min > 0
          ? `${key} must be between ${min} and ${options.max} characters.`
          : `${key} must be at most ${options.max} characters.`,
    });
  }
}

function checkEnum(
  body: Body,
  key: string,
  values: readonly string[],
  errors: ValidationIssue[],
  required: boolean,
): void {
  if (!present(body, key)) {
    if (required) {
      errors.push({ field: key, message: `${key} is required.` });
    }
    return;
  }
  if (typeof body[key] !== "string" || !values.includes(body[key] as string)) {
    errors.push({ field: key, message: `${key} must be one of: ${values.join(", ")}.` });
  }
}

// Absent: an error only when required. Null: accepted when nullable, otherwise
// it falls through to the format check (and gets the format message).
function checkField(
  body: Body,
  key: string,
  errors: ValidationIssue[],
  options: { required: boolean; nullable: boolean },
  isValid: (value: unknown) => boolean,
  message: string,
): void {
  if (!present(body, key)) {
    if (options.required) {
      errors.push({ field: key, message: `${key} is required.` });
    }
    return;
  }
  if (body[key] === null && options.nullable) {
    return;
  }
  if (!isValid(body[key])) {
    errors.push({ field: key, message });
  }
}

function checkUuid(
  body: Body,
  key: string,
  errors: ValidationIssue[],
  options: { required: boolean; nullable: boolean },
): void {
  checkField(body, key, errors, options, isUuid, `${key} must be a valid UUID.`);
}

function checkDate(
  body: Body,
  key: string,
  errors: ValidationIssue[],
  options: { required: boolean; nullable: boolean },
): void {
  checkField(body, key, errors, options, isDateOnly, `${key} must be a valid date (YYYY-MM-DD).`);
}

function checkNoticeBody(body: Body, isCreate: boolean): ValidationIssue[] {
  const errors: ValidationIssue[] = [];

  checkString(body, "title", errors, {
    required: isCreate,
    nullable: false,
    min: 1,
    max: NOTICE_TITLE_MAX,
  });
  checkEnum(body, "format", Object.values(NoticeFormat), errors, isCreate);
  checkUuid(body, "mediaId", errors, { required: false, nullable: true });

  if (present(body, "content") && body.content !== null && typeof body.content !== "string") {
    errors.push({ field: "content", message: "content must be a string." });
  }

  checkString(body, "summary", errors, {
    required: false,
    nullable: true,
    max: NOTICE_SUMMARY_MAX,
  });
  checkString(body, "metaTitle", errors, {
    required: false,
    nullable: true,
    max: NOTICE_META_TITLE_MAX,
  });
  checkString(body, "metaDescription", errors, {
    required: false,
    nullable: true,
    max: NOTICE_META_DESCRIPTION_MAX,
  });
  checkUuid(body, "authorityId", errors, { required: isCreate, nullable: false });
  checkString(body, "referenceNo", errors, {
    required: false,
    nullable: true,
    max: NOTICE_REFERENCE_NO_MAX,
  });
  checkDate(body, "releasedOn", errors, { required: isCreate, nullable: false });

  if (present(body, "postedAt") && body.postedAt !== null && !isDateTime(body.postedAt)) {
    errors.push({
      field: "postedAt",
      message: "postedAt must be an ISO 8601 date-time with a time zone.",
    });
  }

  checkEnum(body, "status", Object.values(NoticeStatus), errors, false);

  if (present(body, "isPinned") && typeof body.isPinned !== "boolean") {
    errors.push({ field: "isPinned", message: "isPinned must be a boolean." });
  }

  checkDate(body, "pinUntil", errors, { required: false, nullable: true });
  checkDate(body, "archiveAfter", errors, { required: false, nullable: true });

  if (present(body, "attachmentMediaIds") && body.attachmentMediaIds !== null) {
    const ids = body.attachmentMediaIds;
    if (!Array.isArray(ids)) {
      errors.push({
        field: "attachmentMediaIds",
        message: "attachmentMediaIds must be an array of media ids.",
      });
    } else if (ids.length > NOTICE_MAX_ATTACHMENTS) {
      errors.push({
        field: "attachmentMediaIds",
        message: `A notice can have at most ${NOTICE_MAX_ATTACHMENTS} attachments.`,
      });
    } else if (!ids.every(isUuid)) {
      errors.push({
        field: "attachmentMediaIds",
        message: "attachmentMediaIds must contain valid UUIDs.",
      });
    } else if (
      new Set(ids.map((id: string) => id.toLowerCase())).size !== ids.length
    ) {
      errors.push({
        field: "attachmentMediaIds",
        message: "An attachment can be listed only once.",
      });
    }
  }

  return errors;
}

function bodyValidator(check: (body: Body) => ValidationIssue[]) {
  return (
    req: Request<ParamsDictionary, unknown, unknown>,
    _res: Response,
    next: NextFunction,
  ) => {
    if (!isRecord(req.body)) {
      return next(
        new ValidationError([{ field: "body", message: "Request body must be an object." }]),
      );
    }
    const errors = check(req.body);
    return errors.length > 0 ? next(new ValidationError(errors)) : next();
  };
}

export const validateCreateNotice = bodyValidator((body) => checkNoticeBody(body, true));
export const validateUpdateNotice = bodyValidator((body) => checkNoticeBody(body, false));

// The pin body is optional; an absent or empty body pins with no end date.
export function validatePinNotice(
  req: Request<ParamsDictionary, unknown, unknown>,
  _res: Response,
  next: NextFunction,
) {
  const body = isRecord(req.body) ? req.body : {};
  const errors: ValidationIssue[] = [];
  checkDate(body, "pinUntil", errors, { required: false, nullable: true });
  return errors.length > 0 ? next(new ValidationError(errors)) : next();
}

export const validateCreateNoticeAuthority = bodyValidator((body) => {
  const errors: ValidationIssue[] = [];
  checkString(body, "name", errors, {
    required: true,
    nullable: false,
    min: 1,
    max: AUTHORITY_NAME_MAX,
  });
  checkString(body, "shortName", errors, {
    required: true,
    nullable: false,
    min: 1,
    max: AUTHORITY_SHORT_NAME_MAX,
  });
  checkString(body, "slug", errors, {
    required: false,
    nullable: false,
    max: AUTHORITY_SLUG_MAX,
  });
  return errors;
});

export const validateUpdateNoticeAuthority = bodyValidator((body) => {
  const errors: ValidationIssue[] = [];
  checkString(body, "name", errors, {
    required: false,
    nullable: false,
    min: 1,
    max: AUTHORITY_NAME_MAX,
  });
  checkString(body, "shortName", errors, {
    required: false,
    nullable: false,
    min: 1,
    max: AUTHORITY_SHORT_NAME_MAX,
  });
  checkString(body, "slug", errors, {
    required: false,
    nullable: false,
    max: AUTHORITY_SLUG_MAX,
  });
  return errors;
});

export function validateIdParam(
  req: Request<ParamsDictionary, unknown, unknown>,
  _res: Response,
  next: NextFunction,
) {
  if (!isUuid(req.params.id)) {
    return next(new ValidationError([{ field: "id", message: "id must be a valid UUID." }]));
  }
  return next();
}

// ---------------------------------------------------------------------------
// Query strings
// ---------------------------------------------------------------------------

function queryValue(value: unknown): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") {
    return undefined;
  }
  const normalized = raw.trim();
  return normalized || undefined;
}

function checkQueryInt(
  query: Body,
  key: string,
  max: number | null,
  errors: ValidationIssue[],
): void {
  const raw = queryValue(query[key]);
  if (raw === undefined) {
    return;
  }
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < 1 || (max !== null && value > max)) {
    errors.push({
      field: key,
      message:
        max === null
          ? `${key} must be a positive integer.`
          : `${key} must be an integer from 1 to ${max}.`,
    });
  }
}

function checkQueryEnum(
  query: Body,
  key: string,
  values: readonly string[],
  errors: ValidationIssue[],
  normalize: (value: string) => string = (value) => value,
): void {
  const raw = queryValue(query[key]);
  if (raw !== undefined && !values.includes(normalize(raw))) {
    errors.push({ field: key, message: `${key} must be one of: ${values.join(", ")}.` });
  }
}

function checkPublicFilters(query: Body, errors: ValidationIssue[]): void {
  checkQueryEnum(query, "format", NOTICE_FORMAT_QUERY_VALUES, errors, (value) =>
    value.toLowerCase(),
  );
  checkQueryEnum(query, "sort", NOTICE_SORTS, errors);
}

function queryValidator(check: (query: Body, errors: ValidationIssue[]) => void) {
  return (
    req: Request<ParamsDictionary, unknown, unknown>,
    _res: Response,
    next: NextFunction,
  ) => {
    const errors: ValidationIssue[] = [];
    check(req.query as Body, errors);
    return errors.length > 0 ? next(new ValidationError(errors)) : next();
  };
}

export const validatePublicNoticeListQuery = queryValidator((query, errors) => {
  checkQueryInt(query, "page", null, errors);
  checkQueryInt(query, "limit", NOTICE_MAX_PAGE_SIZE, errors);
  checkPublicFilters(query, errors);
});

export const validatePublicNoticeDetailQuery = queryValidator((query, errors) => {
  checkPublicFilters(query, errors);
});

export const validateNoticeTrashQuery = queryValidator((query, errors) => {
  checkQueryInt(query, "page", null, errors);
  checkQueryInt(query, "limit", NOTICE_MAX_PAGE_SIZE, errors);
});

export const validateAdminNoticeListQuery = queryValidator((query, errors) => {
  checkQueryInt(query, "page", null, errors);
  checkQueryInt(query, "limit", NOTICE_MAX_PAGE_SIZE, errors);
  checkQueryEnum(query, "tab", NOTICE_ADMIN_TABS, errors);
  checkQueryEnum(query, "format", NOTICE_FORMAT_QUERY_VALUES, errors, (value) =>
    value.toLowerCase(),
  );
  for (const key of ["releasedFrom", "releasedTo"]) {
    const raw = queryValue(query[key]);
    if (raw !== undefined && !isDateOnly(raw)) {
      errors.push({ field: key, message: `${key} must be a valid date (YYYY-MM-DD).` });
    }
  }
});
