import { NextFunction, Request, Response } from "express";
import { ValidationError, ValidationIssue } from "@errors/http-error";
import { EmptyRequestParams } from "@app-types/http.requests";

// A Google ID token is a JWT of roughly 1-1.5 KB; this only bounds the input.
const MAX_CREDENTIAL_LENGTH = 4096;

export interface ReaderLoginRequest {
  credential: string;
  newsletter?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

// Body: { credential, newsletter? }. Any other field, an email included, is
// ignored: the reader's identity and email come from the verified token only.
export function validateReaderLogin(
  req: Request<EmptyRequestParams, unknown, unknown>,
  _res: Response,
  next: NextFunction,
) {
  const body = req.body;
  const errors: ValidationIssue[] = [];

  if (!isRecord(body)) {
    return next(
      new ValidationError([{ field: "body", message: "Request body is required." }]),
    );
  }

  if (
    typeof body.credential !== "string" ||
    !body.credential.trim() ||
    body.credential.length > MAX_CREDENTIAL_LENGTH
  ) {
    errors.push({
      field: "credential",
      message: "credential must be a Google ID token.",
    });
  }

  if (typeof body.newsletter !== "undefined" && typeof body.newsletter !== "boolean") {
    errors.push({ field: "newsletter", message: "newsletter must be true or false." });
  }

  if (errors.length > 0) {
    return next(new ValidationError(errors));
  }
  return next();
}
