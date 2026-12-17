import { NextFunction, Request, Response } from "express";
import { ValidationError } from "@errors/http-error";
import { SubscriberStatus } from "@models/subscriber.model";
import newsletterService from "@services/newsletter.service";
import {
  EmptyRequestBody,
  EmptyRequestParams,
  SubscribeRequest,
  SubscriberTokenRequest,
} from "@app-types/http.requests";
import {
  MAX_LIMIT,
  RequestQuery,
  getQueryString,
  getPositiveIntegerQuery,
} from "@utils/query-params";

const DEFAULT_ADMIN_LIMIT = 20;

function getStatusQuery(req: { query: RequestQuery }): SubscriberStatus | undefined {
  const rawValue = getQueryString(req.query.status);
  if (typeof rawValue === "undefined") {
    return undefined;
  }

  if (Object.values(SubscriberStatus).includes(rawValue as SubscriberStatus)) {
    return rawValue as SubscriberStatus;
  }

  throw new ValidationError([
    {
      field: "status",
      message: "status must be ACTIVE or UNSUBSCRIBED.",
    },
  ]);
}

export async function createSubscriber(
  req: Request<EmptyRequestParams, unknown, SubscribeRequest>,
  res: Response,
  next: NextFunction,
) {
  try {
    // Generic response for every outcome (new or already-active) so it can't be
    // used to enumerate which addresses are subscribed.
    await newsletterService.subscribe(req.body);
    return res.status(201).json({
      success: true,
      message: "You're subscribed. New posts will be sent to this address.",
    });
  } catch (err) {
    return next(err);
  }
}

export async function getUnsubscribeStatus(
  req: Request<SubscriberTokenRequest, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const subscriber = await newsletterService.getByUnsubscribeToken(
      req.params.token,
    );
    return res.json({ success: true, data: subscriber });
  } catch (err) {
    return next(err);
  }
}

export async function unsubscribeSubscriber(
  req: Request<SubscriberTokenRequest, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const subscriber = await newsletterService.unsubscribe(req.params.token);
    return res.json({ success: true, data: subscriber });
  } catch (err) {
    return next(err);
  }
}

export async function adminListSubscribers(
  req: Request<EmptyRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const result = await newsletterService.adminList({
      page: getPositiveIntegerQuery(req, "page", 1),
      limit: getPositiveIntegerQuery(req, "limit", DEFAULT_ADMIN_LIMIT, { max: MAX_LIMIT }),
      status: getStatusQuery(req),
      search: getQueryString(req.query.search) ?? getQueryString(req.query.q),
    });
    return res.json({ success: true, data: result });
  } catch (err) {
    return next(err);
  }
}

export async function adminSubscriberStats(
  _req: Request<EmptyRequestParams, unknown, EmptyRequestBody>,
  res: Response,
  next: NextFunction,
) {
  try {
    const stats = await newsletterService.stats();
    return res.json({ success: true, data: stats });
  } catch (err) {
    return next(err);
  }
}

export default {
  createSubscriber,
  getUnsubscribeStatus,
  unsubscribeSubscriber,
  adminListSubscribers,
  adminSubscriberStats,
};
