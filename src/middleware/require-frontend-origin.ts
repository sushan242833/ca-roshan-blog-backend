import { NextFunction, Request, Response } from "express";
import { ParamsDictionary } from "express-serve-static-core";
import { env } from "@config/env";

// Guards the cookie-authenticated auth endpoints (refresh, logout). The refresh
// cookie is SameSite=None in production, so any site can make the browser send
// it; the Origin header is what tells our own frontend apart. Browsers always
// set Origin on cross-origin POSTs, so a missing header is rejected too.
// Also guards POST /posts/:slug/view, so a view is only counted for a request
// a browser sent from our own pages, and POST /reader/login.
export function requireFrontendOrigin(
  req: Request<ParamsDictionary, unknown, unknown>,
  res: Response,
  next: NextFunction,
) {
  if (req.get("origin") !== env.FRONTEND_URL) {
    return res.status(403).json({ success: false });
  }
  return next();
}

export default requireFrontendOrigin;
