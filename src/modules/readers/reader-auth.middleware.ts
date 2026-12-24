import { NextFunction, Request, Response } from "express";
import { ParamsDictionary } from "express-serve-static-core";
import readerService from "./reader.service";

// Session tokens are 64 hex characters (32 random bytes). Anything else, an
// admin JWT included, is rejected before the database is asked.
const SESSION_TOKEN_RE = /^[a-f0-9]{64}$/;

export function readBearerToken(req: Request<ParamsDictionary, unknown, unknown>): string | null {
  const header = req.headers["authorization"];
  if (typeof header !== "string") return null;
  const parts = header.split(" ");
  if (parts.length !== 2 || parts[0] !== "Bearer") return null;
  return parts[1];
}

/**
 * Reader routes only. Resolves the Bearer session token to a reader and sets
 * req.reader. It never looks at admin tokens, and authMiddleware never looks
 * at reader sessions, so neither kind of token works on the other's routes.
 */
export async function readerAuthMiddleware(
  req: Request<ParamsDictionary, unknown, unknown>,
  res: Response,
  next: NextFunction,
) {
  try {
    const token = readBearerToken(req);
    if (!token || !SESSION_TOKEN_RE.test(token)) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }
    const reader = await readerService.authenticate(token);
    if (!reader) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }
    req.reader = reader;
    req.readerSessionToken = token;
    return next();
  } catch (error: unknown) {
    return next(error);
  }
}

export default readerAuthMiddleware;
