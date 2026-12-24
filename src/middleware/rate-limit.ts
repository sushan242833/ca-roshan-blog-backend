import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import type { Request, Response } from "express";
import { env } from "@config/env";

// Tight limiter for endpoints that send email (subscribe, contact) so an
// unauthenticated caller can't bomb an inbox or burn the email provider's
// quota. Kept active in every environment (including tests) because it is a
// security control, not incidental middleware.
export const emailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      success: false,
      message: "Too many requests. Please try again later.",
      error: { code: "RATE_LIMITED" },
    });
  },
});

// Brute-force guard for the credential-checking routes: POST /auth/login and
// POST /auth/password, which both compare an attacker-supplied password
// against a stored hash. Shared deliberately, so the two cannot be used as
// separate budgets against the same account.
//
// skipSuccessfulRequests means a legitimate admin working normally never
// spends the budget; only failures count toward it. The test escape hatch
// raises the cap so integration tests don't trip it.
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.NODE_ENV === "test" ? 1_000_000 : 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      success: false,
      message: "Too many login attempts. Please try again later.",
      error: { code: "RATE_LIMITED" },
    });
  },
});

// Reader sign-in. Only failed attempts count (skipSuccessfulRequests): many
// readers can share one mobile network address, and a successful Google login
// is no threat. A failure is a token that did not verify, which is what a
// script replaying or forging tokens produces. Active in tests, which check it.
export const READER_LOGIN_FAILURES_PER_WINDOW = 20;

export const readerLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: READER_LOGIN_FAILURES_PER_WINDOW,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      success: false,
      message: "Too many sign-in attempts. Please try again later.",
      error: { code: "RATE_LIMITED" },
    });
  },
});

// Caps how many views one IP can add to one post: 100 an hour. Over the cap
// the request still gets the same 204 as a counted view, without counting, so
// the endpoint never tells a script it is being ignored and a real reader
// behind a shared IP sees no error. Kept active in tests, which check the cap.
export const VIEW_LIMIT_PER_HOUR = 100;

export const viewLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: VIEW_LIMIT_PER_HOUR,
  standardHeaders: false,
  legacyHeaders: false,
  // ipKeyGenerator groups an IPv6 address by its /56 subnet, so rotating
  // addresses within one allocation does not buy a fresh budget.
  keyGenerator: (req: Request) =>
    `${ipKeyGenerator(req.ip ?? "")}:${String(req.params.slug)}`,
  handler: (_req: Request, res: Response) => {
    res.status(204).end();
  },
});

export default emailLimiter;
