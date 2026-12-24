import type { AuthenticatedAdmin } from "./authenticated-admin";
import type { Reader } from "@modules/readers/reader.model";

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedAdmin;
      // Set by readerAuthMiddleware on /api/v1/reader routes only. Never set
      // alongside `user`: admins and readers are separate.
      reader?: Reader;
      readerSessionToken?: string;
    }
  }
}

export {};
