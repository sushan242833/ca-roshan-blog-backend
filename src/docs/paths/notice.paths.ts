import type { PathCollection } from "../types";

// Every path below is mounted only when FEATURE_FLAG_NOTICES is on; otherwise
// they 404.

const TAG = "Notices";

function json(ref: string) {
  return { "application/json": { schema: { $ref: ref } } };
}

function ok(description: string, ref: string) {
  return { description, content: json(ref) };
}

const validation = { $ref: "#/components/responses/ValidationError" };
const unauthorized = { $ref: "#/components/responses/UnauthorizedError" };
const notFound = { $ref: "#/components/responses/NotFoundError" };
const conflict = { $ref: "#/components/responses/ConflictError" };
const idParam = { $ref: "#/components/parameters/IdPathParam" };
const pinLimit = {
  description: "Pinning would exceed the limit of 5 effectively pinned notices.",
  content: json("#/components/schemas/PinLimitReachedResponse"),
};

function query(
  name: string,
  schema: Record<string, unknown>,
  description: string,
) {
  return { in: "query", name, required: false, schema, description };
}

const publicFilterParams = [
  query("search", { type: "string" }, "Title, reference number or summary. Ignored under 2 characters."),
  query("authority", { type: "string" }, "Authority slug, e.g. ird."),
  query("format", { type: "string", enum: ["pdf", "image", "text"] }, "Notice format."),
  query(
    "sort",
    { type: "string", enum: ["released_desc", "released_asc", "posted_desc"], default: "released_desc" },
    "Order of the non-pinned notices.",
  ),
];

const pageParams = [
  query("page", { type: "integer", minimum: 1, default: 1 }, "Page number."),
  query("limit", { type: "integer", minimum: 1, maximum: 50, default: 10 }, "Page size."),
];

export const noticePaths: PathCollection = {
  "/api/v1/notices": {
    get: {
      tags: [TAG],
      summary: "List public notices",
      description:
        "Visible notices only (published, posted, not past archiveAfter). `pinned` holds the effectively pinned notices matching the filters and is filled on page 1 only; `items` holds the rest, paginated.",
      security: [],
      parameters: [...pageParams, ...publicFilterParams],
      responses: {
        200: ok("Notices fetched.", "#/components/schemas/PublicNoticeListResponse"),
        400: validation,
      },
    },
  },
  "/api/v1/notices/latest": {
    get: {
      tags: [TAG],
      summary: "Latest notices",
      description:
        "Up to 4 visible notices: effectively pinned first (newest pin first), then the most recently released.",
      security: [],
      responses: {
        200: ok("Latest notices fetched.", "#/components/schemas/LatestNoticesResponse"),
      },
    },
  },
  "/api/v1/notices/{slug}": {
    get: {
      tags: [TAG],
      summary: "Get a public notice",
      description:
        "A visible notice with previousSlug/nextSlug computed over the same filtered order the list uses (pinned block, then the sorted rest).",
      security: [],
      parameters: [{ $ref: "#/components/parameters/SlugPathParam" }, ...publicFilterParams.slice(1)],
      responses: {
        200: ok("Notice fetched.", "#/components/schemas/PublicNoticeDetailResponse"),
        400: validation,
        404: notFound,
      },
    },
  },
  "/api/v1/notice-authorities": {
    get: {
      tags: [TAG],
      summary: "List notice authorities",
      description: "Ordered by name, with Others last.",
      security: [],
      parameters: [
        query(
          "hasNotices",
          { type: "string", enum: ["true"] },
          "Only authorities with at least one publicly visible notice.",
        ),
      ],
      responses: {
        200: ok("Authorities fetched.", "#/components/schemas/NoticeAuthorityListResponse"),
      },
    },
  },
  "/api/v1/admin/notices": {
    get: {
      tags: [TAG],
      summary: "List notices (admin)",
      description:
        "Effectively pinned first, then by release date, newest first. Includes drafts, scheduled and archived notices.",
      parameters: [
        ...pageParams,
        query(
          "tab",
          {
            type: "string",
            enum: ["all", "published", "scheduled", "draft", "pinned", "archived"],
            default: "all",
          },
          "Which notices to list.",
        ),
        ...publicFilterParams.slice(0, 3),
        query("releasedFrom", { type: "string", format: "date" }, "Released on or after (YYYY-MM-DD)."),
        query("releasedTo", { type: "string", format: "date" }, "Released on or before (YYYY-MM-DD)."),
      ],
      responses: {
        200: ok("Notices fetched.", "#/components/schemas/AdminNoticeListResponse"),
        400: validation,
        401: unauthorized,
      },
    },
    post: {
      tags: [TAG],
      summary: "Create a notice",
      requestBody: {
        required: true,
        content: json("#/components/schemas/CreateNoticeRequest"),
      },
      responses: {
        201: ok("Notice created.", "#/components/schemas/AdminNoticeDetailResponse"),
        400: validation,
        401: unauthorized,
        409: pinLimit,
      },
    },
  },
  "/api/v1/admin/notices/stats": {
    get: {
      tags: [TAG],
      summary: "Notice counts per tab",
      responses: {
        200: ok("Stats fetched.", "#/components/schemas/NoticeStatsResponse"),
        401: unauthorized,
      },
    },
  },
  "/api/v1/admin/notices/trash": {
    get: {
      tags: [TAG],
      summary: "Trashed notices",
      description: "Soft-deleted notices, most recently deleted first.",
      parameters: [
        { $ref: "#/components/parameters/PageQueryParam" },
        { $ref: "#/components/parameters/LimitQueryParam" },
      ],
      responses: {
        200: ok("Trashed notices fetched.", "#/components/schemas/TrashedNoticeListResponse"),
        400: validation,
        401: unauthorized,
      },
    },
  },
  "/api/v1/admin/notices/{id}/restore": {
    post: {
      tags: [TAG],
      summary: "Restore a notice from the Trash",
      description:
        "Brings the notice back with its previous status, unpinned. If a live notice took its slug meanwhile, it gets a new one. Refused when its issuing authority has been deleted. A live notice is returned unchanged.",
      parameters: [idParam],
      responses: {
        200: ok("Notice restored.", "#/components/schemas/AdminNoticeDetailResponse"),
        400: validation,
        401: unauthorized,
        404: notFound,
        409: conflict,
      },
    },
  },
  "/api/v1/admin/notices/{id}/permanent": {
    delete: {
      tags: [TAG],
      summary: "Delete a notice permanently",
      description:
        "Removes a notice that is already in the Trash, with its attachment rows. Media files are kept and can then be deleted from the Media Library if nothing else uses them.",
      parameters: [idParam],
      responses: {
        204: { description: "Notice deleted permanently." },
        400: validation,
        401: unauthorized,
        404: notFound,
        409: conflict,
      },
    },
  },
  "/api/v1/admin/notices/{id}": {
    get: {
      tags: [TAG],
      summary: "Get a notice (admin)",
      parameters: [idParam],
      responses: {
        200: ok("Notice fetched.", "#/components/schemas/AdminNoticeDetailResponse"),
        400: validation,
        401: unauthorized,
        404: notFound,
      },
    },
    patch: {
      tags: [TAG],
      summary: "Update a notice",
      description:
        "The slug follows the title until the notice is first published, then never changes. Archiving unpins.",
      parameters: [idParam],
      requestBody: {
        required: true,
        content: json("#/components/schemas/UpdateNoticeRequest"),
      },
      responses: {
        200: ok("Notice updated.", "#/components/schemas/AdminNoticeDetailResponse"),
        400: validation,
        401: unauthorized,
        404: notFound,
        409: pinLimit,
      },
    },
    delete: {
      tags: [TAG],
      summary: "Delete a notice",
      description: "Soft delete. Unpins the notice; its media files are kept.",
      parameters: [idParam],
      responses: {
        204: { description: "Notice deleted." },
        400: validation,
        401: unauthorized,
        404: notFound,
      },
    },
  },
  "/api/v1/admin/notices/{id}/pin": {
    post: {
      tags: [TAG],
      summary: "Pin a notice",
      parameters: [idParam],
      requestBody: {
        required: false,
        content: json("#/components/schemas/PinNoticeRequest"),
      },
      responses: {
        200: ok("Notice pinned.", "#/components/schemas/AdminNoticeDetailResponse"),
        400: validation,
        401: unauthorized,
        404: notFound,
        409: pinLimit,
      },
    },
    delete: {
      tags: [TAG],
      summary: "Unpin a notice",
      description: "Clears isPinned, pinnedAt and pinUntil. Idempotent.",
      parameters: [idParam],
      responses: {
        200: ok("Notice unpinned.", "#/components/schemas/AdminNoticeDetailResponse"),
        400: validation,
        401: unauthorized,
        404: notFound,
      },
    },
  },
  "/api/v1/admin/notice-authorities": {
    post: {
      tags: [TAG],
      summary: "Create a notice authority",
      requestBody: {
        required: true,
        content: json("#/components/schemas/CreateNoticeAuthorityRequest"),
      },
      responses: {
        201: ok("Authority created.", "#/components/schemas/NoticeAuthorityResponse"),
        400: validation,
        401: unauthorized,
        409: conflict,
      },
    },
  },
  "/api/v1/admin/notice-authorities/{id}": {
    patch: {
      tags: [TAG],
      summary: "Update a notice authority",
      parameters: [idParam],
      requestBody: {
        required: true,
        content: json("#/components/schemas/UpdateNoticeAuthorityRequest"),
      },
      responses: {
        200: ok("Authority updated.", "#/components/schemas/NoticeAuthorityResponse"),
        400: validation,
        401: unauthorized,
        404: notFound,
        409: conflict,
      },
    },
    delete: {
      tags: [TAG],
      summary: "Delete a notice authority",
      description: "Soft delete. Refused with 409 while any live notice uses it.",
      parameters: [idParam],
      responses: {
        204: { description: "Authority deleted." },
        400: validation,
        401: unauthorized,
        404: notFound,
        409: conflict,
      },
    },
  },
};
