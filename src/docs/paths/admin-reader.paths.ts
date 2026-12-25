import type { PathCollection } from "../types";

// Admin reporting on reader accounts. Mounted only while
// FEATURE_FLAG_READER_LOGIN is on; off, every path here returns 404. Admin
// access token required (the default bearerAuth); reader session tokens are
// rejected. Every response, errors included, is sent with
// Cache-Control: private, no-store. No response carries google_sub, session
// data or token hashes.

const unauthorized = { "$ref": "#/components/responses/UnauthorizedError" };
const notFound = { "$ref": "#/components/responses/NotFoundError" };
const validation = { "$ref": "#/components/responses/ValidationError" };

const page = { "$ref": "#/components/parameters/PageQueryParam" };
const limit = { "$ref": "#/components/parameters/LimitQueryParam" };

const search = {
  "in": "query",
  "name": "search",
  "required": false,
  "schema": { "type": "string" },
  "description": "Matches name or email anywhere, ignoring case. % and _ are plain characters.",
};

const sort = {
  "in": "query",
  "name": "sort",
  "required": false,
  "schema": { "type": "string", "enum": ["newest", "lastSignIn", "mostRead"], "default": "newest" },
};

const uuidPath = (name: string) => ({
  "in": "path",
  "name": name,
  "required": true,
  "schema": { "type": "string", "format": "uuid" },
});

const paginated = (item: string) => ({
  "type": "object",
  "properties": {
    "items": { "type": "array", "items": { "$ref": `#/components/schemas/${item}` } },
    "pagination": {
      "type": "object",
      "properties": {
        "page": { "type": "integer" },
        "limit": { "type": "integer" },
        "total": { "type": "integer" },
        "totalPages": { "type": "integer" },
      },
    },
  },
});

const ok = (description: string, data: object) => ({
  "description": description,
  "content": {
    "application/json": {
      "schema": {
        "type": "object",
        "properties": { "success": { "type": "boolean", "example": true }, "data": data },
      },
    },
  },
});

export const adminReaderPaths: PathCollection = {
  "/api/v1/admin/readers": {
    "get": {
      "tags": ["Readers"],
      "summary": "List readers",
      "description": "Paginated readers with first and last sign-in, number of posts read and whether an active, non-deleted newsletter subscriber has the same email (ignoring case).",
      "parameters": [page, limit, search, sort],
      "responses": {
        "200": ok("Readers.", paginated("AdminReader")),
        "400": validation,
        "401": unauthorized,
      },
    },
  },
  "/api/v1/admin/readers/stats": {
    "get": {
      "tags": ["Readers"],
      "summary": "Reader totals",
      "description": "Total readers; new in the last 30 days (first sign-in); active in the last 30 days (signed in or read a locked post).",
      "responses": {
        "200": ok("Totals.", {
          "type": "object",
          "properties": {
            "total": { "type": "integer" },
            "newLast30Days": { "type": "integer" },
            "activeLast30Days": { "type": "integer" },
          },
        }),
        "401": unauthorized,
      },
    },
  },
  "/api/v1/admin/readers/export": {
    "get": {
      "tags": ["Readers"],
      "summary": "Export readers as CSV",
      "description": "Every reader matching the search, as CSV: Name, Email, First sign-in, Last sign-in (both Nepal time), Posts read, Newsletter subscriber (Yes or No). Starts with a UTF-8 BOM. Values are quoted; values starting with =, +, -, @, tab or carriage return get a leading apostrophe. Recorded in the audit log without any reader's name or email.",
      "parameters": [search, sort],
      "responses": {
        "200": {
          "description": "The CSV file.",
          "content": { "text/csv": { "schema": { "type": "string" } } },
        },
        "400": validation,
        "401": unauthorized,
      },
    },
  },
  "/api/v1/admin/readers/{id}": {
    "get": {
      "tags": ["Readers"],
      "summary": "One reader and the locked posts they read",
      "description": "Reading history keeps posts that were later unpublished, unlocked or moved to the trash, with their current state.",
      "parameters": [uuidPath("id")],
      "responses": {
        "200": ok("The reader.", { "$ref": "#/components/schemas/AdminReaderDetail" }),
        "400": validation,
        "401": unauthorized,
        "404": notFound,
      },
    },
    "delete": {
      "tags": ["Readers"],
      "summary": "Delete a reader",
      "description": "Removes the reader, their sessions and reading history, for privacy requests. A newsletter subscription with the same email is kept. Recorded in the audit log with the reader id only.",
      "parameters": [uuidPath("id")],
      "responses": {
        "200": { "description": "Deleted." },
        "400": validation,
        "401": unauthorized,
        "404": notFound,
      },
    },
  },
  "/api/v1/admin/reader-posts": {
    "get": {
      "tags": ["Readers"],
      "summary": "Locked posts with reader numbers",
      "description": "Posts that require login (not trashed), plus any post with reading history whatever its state, with unique readers and total reads. Most-read first.",
      "parameters": [page, limit],
      "responses": {
        "200": ok("Posts.", paginated("AdminReaderPost")),
        "400": validation,
        "401": unauthorized,
      },
    },
  },
  "/api/v1/admin/reader-posts/{postId}/readers": {
    "get": {
      "tags": ["Readers"],
      "summary": "Who read a post",
      "parameters": [uuidPath("postId"), page, limit],
      "responses": {
        "200": ok("The post and its readers.", {
          "allOf": [
            paginated("AdminPostReader"),
            {
              "type": "object",
              "properties": { "post": { "$ref": "#/components/schemas/AdminReaderPostState" } },
            },
          ],
        }),
        "400": validation,
        "401": unauthorized,
        "404": notFound,
      },
    },
  },
};

const dateTime = { "type": "string", "format": "date-time" };

const postState = {
  "type": "object",
  "properties": {
    "id": { "type": "string", "format": "uuid" },
    "title": { "type": "string" },
    "slug": { "type": "string" },
    "status": { "type": "string", "enum": ["DRAFT", "PUBLISHED", "ARCHIVED"] },
    "requiresLogin": { "type": "boolean" },
    "trashed": { "type": "boolean" },
  },
};

const reader = {
  "type": "object",
  "properties": {
    "id": { "type": "string", "format": "uuid" },
    "name": { "type": "string" },
    "email": { "type": "string" },
    "firstSignInAt": dateTime,
    "lastSignInAt": dateTime,
    "postsRead": { "type": "integer" },
    "newsletterSubscriber": { "type": "boolean" },
  },
};

export const adminReaderSchemas = {
  AdminReader: reader,
  AdminReaderPostState: postState,
  AdminReaderDetail: {
    "allOf": [
      reader,
      {
        "type": "object",
        "properties": {
          "reads": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "post": postState,
                "readCount": { "type": "integer" },
                "firstReadAt": dateTime,
                "lastReadAt": dateTime,
              },
            },
          },
        },
      },
    ],
  },
  AdminReaderPost: {
    "allOf": [
      postState,
      {
        "type": "object",
        "properties": {
          "uniqueReaders": { "type": "integer" },
          "totalReads": { "type": "integer" },
          "lastReadAt": { ...dateTime, "nullable": true },
        },
      },
    ],
  },
  AdminPostReader: {
    "type": "object",
    "properties": {
      "id": { "type": "string", "format": "uuid" },
      "name": { "type": "string" },
      "email": { "type": "string" },
      "readCount": { "type": "integer" },
      "firstReadAt": dateTime,
      "lastReadAt": dateTime,
      "newsletterSubscriber": { "type": "boolean" },
    },
  },
};
