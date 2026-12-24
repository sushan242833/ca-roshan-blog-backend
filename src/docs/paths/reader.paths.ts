import type { PathCollection } from "../types";

// Reader accounts (Google sign-in) and the full text of "Requires login"
// posts. Mounted only while FEATURE_FLAG_READER_LOGIN is on; off, every path
// here returns 404. Reader routes take a reader session token as
// "Authorization: Bearer <token>"; admin access tokens are rejected here, and
// reader tokens are rejected on every admin route.
const readerBearer = [{ readerSession: [] }];

const unauthorized = {
  "$ref": "#/components/responses/UnauthorizedError"
};

export const readerPaths: PathCollection = {
  "/api/v1/reader/login": {
    "post": {
      "tags": ["Readers"],
      "summary": "Sign in with Google",
      "description": "Verifies a Google ID token (signature, audience = GOOGLE_CLIENT_ID, issuer, expiry, and email_verified) and returns an opaque 30-day session token. Readers are identified by Google's sub, never by email. consented_at is set at the first login only. Expired sessions of the reader are deleted. When newsletter is true the reader's verified Google email is subscribed; no email in the body is ever used. The Origin header must equal the frontend URL. Failed attempts are rate limited per IP (20 per 15 minutes); successful ones are not counted.",
      "security": [],
      "requestBody": {
        "required": true,
        "content": {
          "application/json": {
            "schema": {
              "type": "object",
              "required": ["credential"],
              "properties": {
                "credential": { "type": "string", "description": "The Google ID token from the Sign in with Google button." },
                "newsletter": { "type": "boolean", "default": false }
              }
            }
          }
        }
      },
      "responses": {
        "200": {
          "description": "Signed in.",
          "content": {
            "application/json": {
              "schema": {
                "type": "object",
                "properties": {
                  "success": { "type": "boolean", "example": true },
                  "data": {
                    "type": "object",
                    "properties": {
                      "token": { "type": "string", "example": "3f9c…(64 hex characters)" },
                      "expiresAt": { "type": "string", "format": "date-time" },
                      "reader": { "$ref": "#/components/schemas/ReaderProfile" }
                    }
                  }
                }
              }
            }
          }
        },
        "400": { "$ref": "#/components/responses/ValidationError" },
        "401": unauthorized,
        "403": { "description": "Origin header missing or not the frontend URL." },
        "429": { "description": "Too many failed sign-in attempts." }
      }
    }
  },
  "/api/v1/reader/me": {
    "get": {
      "tags": ["Readers"],
      "summary": "The signed-in reader",
      "security": readerBearer,
      "responses": {
        "200": {
          "description": "Name and email.",
          "content": {
            "application/json": {
              "schema": {
                "type": "object",
                "properties": {
                  "success": { "type": "boolean", "example": true },
                  "data": { "$ref": "#/components/schemas/ReaderProfile" }
                }
              }
            }
          }
        },
        "401": unauthorized
      }
    },
    "delete": {
      "tags": ["Readers"],
      "summary": "Delete my account",
      "description": "Deletes the reader, every session and the reading history. A newsletter subscription is kept; it has its own unsubscribe link.",
      "security": readerBearer,
      "responses": {
        "200": { "description": "Deleted." },
        "401": unauthorized
      }
    }
  },
  "/api/v1/reader/logout": {
    "post": {
      "tags": ["Readers"],
      "summary": "Sign out",
      "description": "Ends the session whose token is sent. Other devices stay signed in.",
      "security": readerBearer,
      "responses": {
        "200": { "description": "Signed out." },
        "401": unauthorized
      }
    }
  },
  "/api/v1/reader/posts/{slug}": {
    "get": {
      "tags": ["Readers"],
      "summary": "Full post for a signed-in reader",
      "description": "The whole published, non-deleted post, PDF link included, with Cache-Control: private, no-store. Drafts, archived and trashed posts are 404. Opening a post that requires login records the read: one post_reads row per reader and post; read_count rises only when the previous read is over 30 minutes old. updated_at never changes.",
      "security": readerBearer,
      "parameters": [{ "$ref": "#/components/parameters/SlugPathParam" }],
      "responses": {
        "200": {
          "description": "The post.",
          "content": { "application/json": { "schema": { "$ref": "#/components/schemas/PostResponse" } } }
        },
        "401": unauthorized,
        "404": { "$ref": "#/components/responses/NotFoundError" }
      }
    }
  },
  "/api/v1/reader/posts/{slug}/chapters/{chapterId}": {
    "get": {
      "tags": ["Readers"],
      "summary": "Full chapter for a signed-in reader",
      "description": "One chapter in full, with the same rules as the post route above.",
      "security": readerBearer,
      "parameters": [
        { "$ref": "#/components/parameters/SlugPathParam" },
        { "name": "chapterId", "in": "path", "required": true, "schema": { "type": "string" } }
      ],
      "responses": {
        "200": { "description": "The chapter, in the shape of GET /api/v1/posts/{slug}/chapters/{chapterId}." },
        "401": unauthorized,
        "404": { "$ref": "#/components/responses/NotFoundError" }
      }
    }
  }
};
