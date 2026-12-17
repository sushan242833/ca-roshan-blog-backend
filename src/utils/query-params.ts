import { Request } from "express";
import { ValidationError } from "@errors/http-error";
import { EmptyRequestBody, EmptyRequestParams } from "@app-types/http.requests";

export type RequestQuery = Request<
  EmptyRequestParams,
  unknown,
  EmptyRequestBody
>["query"];

export const MAX_LIMIT = 100;

/** The first string value of a query parameter (?a=1&a=2 gives "1"). */
export function getQueryString(value: RequestQuery[string]): string | undefined {
  if (typeof value === "string") {
    return value;
  }

  if (Array.isArray(value) && typeof value[0] === "string") {
    return value[0];
  }

  return undefined;
}

export interface PositiveIntegerQueryOptions {
  /** Values above this are clamped to it. The fallback is never clamped. */
  max?: number;
  /**
   * Treat an empty or whitespace-only value (e.g. ?page= from a frontend that
   * always emits the param) as absent rather than Number("") === 0. Off by
   * default: the subscriber list has always rejected a blank value.
   */
  blankIsAbsent?: boolean;
}

export function getPositiveIntegerQuery(
  req: { query: RequestQuery },
  field: string,
  fallback: number,
  options: PositiveIntegerQueryOptions = {},
): number {
  const rawValue = getQueryString(req.query[field]);
  if (
    typeof rawValue === "undefined" ||
    (options.blankIsAbsent === true && rawValue.trim() === "")
  ) {
    return fallback;
  }

  const parsed = Number(rawValue);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new ValidationError([
      { field, message: `${field} must be a positive integer.` },
    ]);
  }

  return typeof options.max === "number" ? Math.min(parsed, options.max) : parsed;
}
