import { NextFunction, Request, Response } from "express";
import { UnauthorizedError } from "@errors/http-error";
import {
  EmptyRequestBody,
  EmptyRequestParams,
  SlugRequestParams,
} from "@app-types/http.requests";
import readerService from "./reader.service";
import type { ReaderLoginRequest } from "./reader.validation";
import type { Reader } from "./reader.model";

// Full article text for one signed-in reader: never stored by a browser cache,
// a CDN or a proxy.
const PRIVATE_NO_STORE = "private, no-store";

function requireReader(req: { reader?: Reader }): Reader {
  if (!req.reader) throw new UnauthorizedError();
  return req.reader;
}

export async function login(
  req: Request<EmptyRequestParams, unknown, ReaderLoginRequest>,
  res: Response,
  next: NextFunction,
) {
  try {
    const result = await readerService.login(
      req.body.credential,
      req.body.newsletter === true,
    );
    res.set("Cache-Control", PRIVATE_NO_STORE);
    return res.json({ success: true, data: result });
  } catch (err) {
    return next(err);
  }
}

export async function me(
  req: Request<EmptyRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    res.set("Cache-Control", PRIVATE_NO_STORE);
    return res.json({
      success: true,
      data: readerService.getProfile(requireReader(req)),
    });
  } catch (err) {
    return next(err);
  }
}

export async function logout(
  req: Request<EmptyRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    requireReader(req);
    await readerService.logout(req.readerSessionToken as string);
    return res.json({ success: true, message: "Signed out." });
  } catch (err) {
    return next(err);
  }
}

export async function deleteAccount(
  req: Request<EmptyRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    await readerService.deleteAccount(requireReader(req));
    return res.json({ success: true, message: "Your account has been deleted." });
  } catch (err) {
    return next(err);
  }
}

export async function getPost(
  req: Request<SlugRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const post = await readerService.getPost(requireReader(req), req.params.slug);
    res.set("Cache-Control", PRIVATE_NO_STORE);
    return res.json({ success: true, data: post });
  } catch (err) {
    return next(err);
  }
}

export async function getChapter(
  req: Request<SlugRequestParams & { chapterId: string }, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const chapter = await readerService.getChapter(
      requireReader(req),
      req.params.slug,
      req.params.chapterId,
    );
    res.set("Cache-Control", PRIVATE_NO_STORE);
    return res.json({ success: true, data: chapter });
  } catch (err) {
    return next(err);
  }
}
