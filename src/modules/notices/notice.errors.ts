import { HttpError } from "@errors/http-error";
import { PinnedNoticeRef } from "./notice.repository";

export {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "@errors/http-error";
export type { ValidationIssue } from "@errors/http-error";

// 409 with the notices currently holding a pin, so the admin UI can offer to
// unpin one of them instead of just failing.
export class PinLimitReachedError extends HttpError {
  constructor(limit: number, pinned: PinnedNoticeRef[]) {
    super(
      409,
      `Only ${limit} notices can be pinned at a time. Unpin one first.`,
      "PIN_LIMIT_REACHED",
      pinned,
    );
  }
}
