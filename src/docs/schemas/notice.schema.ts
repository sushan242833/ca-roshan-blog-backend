import type swaggerJSDoc from "swagger-jsdoc";

type SchemaCollection = NonNullable<
  NonNullable<swaggerJSDoc.OAS3Definition["components"]>["schemas"]
>;

const dateOnly = {
  type: "string",
  format: "date",
  pattern: "^\\d{4}-\\d{2}-\\d{2}$",
  example: "2026-11-30",
} as const;

function envelope(dataRef: string) {
  return {
    type: "object",
    required: ["success", "data"],
    properties: {
      success: { type: "boolean", example: true },
      data: { $ref: dataRef },
    },
  };
}

export const noticeSchemas: SchemaCollection = {
  NoticeAuthority: {
    type: "object",
    required: ["id", "name", "shortName", "slug"],
    properties: {
      id: { type: "string", format: "uuid" },
      name: { type: "string", maxLength: 150, example: "Inland Revenue Department" },
      shortName: { type: "string", maxLength: 20, example: "IRD" },
      slug: { type: "string", maxLength: 160, example: "ird" },
    },
  },
  NoticeAuthorityListResponse: {
    type: "object",
    required: ["success", "data"],
    properties: {
      success: { type: "boolean", example: true },
      data: { type: "array", items: { $ref: "#/components/schemas/NoticeAuthority" } },
    },
  },
  NoticeAuthorityResponse: envelope("#/components/schemas/NoticeAuthority"),
  CreateNoticeAuthorityRequest: {
    type: "object",
    required: ["name", "shortName"],
    properties: {
      name: { type: "string", minLength: 1, maxLength: 150 },
      shortName: { type: "string", minLength: 1, maxLength: 20 },
      slug: {
        type: "string",
        maxLength: 160,
        description: "Optional. Defaults to the slugified short name, made unique.",
      },
    },
  },
  UpdateNoticeAuthorityRequest: {
    type: "object",
    properties: {
      name: { type: "string", minLength: 1, maxLength: 150 },
      shortName: { type: "string", minLength: 1, maxLength: 20 },
      slug: {
        type: "string",
        maxLength: 160,
        description: "Changed only when sent; renaming never changes the slug.",
      },
    },
  },
  NoticeMedia: {
    type: "object",
    required: ["id", "url", "mimeType", "size", "originalName"],
    properties: {
      id: { type: "string", format: "uuid" },
      url: { type: "string", example: "https://cdn.example.com/notices/abc.pdf" },
      mimeType: {
        type: "string",
        enum: ["application/pdf", "image/jpeg", "image/png", "image/webp"],
      },
      size: { type: "integer", example: 183422 },
      originalName: { type: "string", example: "vat-circular.pdf" },
    },
  },
  NoticeSummary: {
    type: "object",
    required: [
      "id",
      "slug",
      "title",
      "format",
      "summary",
      "referenceNo",
      "releasedOn",
      "postedAt",
      "isPinned",
      "authority",
    ],
    properties: {
      id: { type: "string", format: "uuid" },
      slug: { type: "string", example: "vat-return-deadline-extended" },
      title: { type: "string", example: "VAT return deadline extended" },
      format: { type: "string", enum: ["PDF", "IMAGE", "TEXT"] },
      summary: { type: "string", nullable: true },
      referenceNo: { type: "string", nullable: true, example: "IRD/VAT/2083/12" },
      releasedOn: { ...dateOnly, description: "Date the authority issued it." },
      postedAt: {
        type: "string",
        format: "date-time",
        nullable: true,
        description: "When it went (or goes) live on the site.",
      },
      isPinned: {
        type: "boolean",
        description:
          "Effective pin: pinned, pinUntil not passed, archiveAfter not reached, not archived.",
      },
      authority: { $ref: "#/components/schemas/NoticeAuthority" },
    },
  },
  NoticeDetail: {
    allOf: [
      { $ref: "#/components/schemas/NoticeSummary" },
      {
        type: "object",
        required: ["metaTitle", "metaDescription", "content", "media", "attachments"],
        properties: {
          metaTitle: {
            type: "string",
            nullable: true,
            description: "SEO title for the shared link. Null: the page uses the notice title.",
          },
          metaDescription: {
            type: "string",
            nullable: true,
            description:
              "SEO description. Null: the page uses the summary, else the release date and authority.",
          },
          content: {
            type: "string",
            nullable: true,
            description: "Sanitised HTML. TEXT notices only.",
          },
          media: {
            allOf: [{ $ref: "#/components/schemas/NoticeMedia" }],
            nullable: true,
            description: "The file of a PDF or IMAGE notice.",
          },
          attachments: {
            type: "array",
            maxItems: 5,
            items: { $ref: "#/components/schemas/NoticeMedia" },
          },
        },
      },
    ],
  },
  PublicNoticeDetail: {
    allOf: [
      { $ref: "#/components/schemas/NoticeDetail" },
      {
        type: "object",
        required: ["previousSlug", "nextSlug"],
        properties: {
          previousSlug: { type: "string", nullable: true },
          nextSlug: { type: "string", nullable: true },
        },
      },
    ],
  },
  NoticeAdminFields: {
    type: "object",
    required: [
      "status",
      "displayStatus",
      "isEffectivelyPinned",
      "pinUntil",
      "archiveAfter",
      "pinnedAt",
      "createdAt",
      "updatedAt",
    ],
    properties: {
      status: { type: "string", enum: ["DRAFT", "PUBLISHED", "ARCHIVED"] },
      displayStatus: {
        type: "string",
        enum: ["DRAFT", "PUBLISHED", "SCHEDULED", "ARCHIVED"],
        description:
          "SCHEDULED = PUBLISHED with a future postedAt. ARCHIVED also covers a passed archiveAfter.",
      },
      isEffectivelyPinned: { type: "boolean" },
      pinUntil: { ...dateOnly, nullable: true },
      archiveAfter: { ...dateOnly, nullable: true },
      pinnedAt: { type: "string", format: "date-time", nullable: true },
      createdAt: { type: "string", format: "date-time" },
      updatedAt: { type: "string", format: "date-time" },
    },
  },
  AdminNoticeSummary: {
    allOf: [
      { $ref: "#/components/schemas/NoticeSummary" },
      { $ref: "#/components/schemas/NoticeAdminFields" },
    ],
  },
  AdminNoticeDetail: {
    allOf: [
      { $ref: "#/components/schemas/NoticeDetail" },
      { $ref: "#/components/schemas/NoticeAdminFields" },
    ],
  },
  NoticePagination: {
    type: "object",
    required: ["page", "limit", "total", "totalPages"],
    properties: {
      page: { type: "integer", example: 1 },
      limit: { type: "integer", example: 10 },
      total: { type: "integer", example: 42 },
      totalPages: { type: "integer", example: 5 },
    },
  },
  PublicNoticeListResponse: {
    type: "object",
    required: ["success", "data"],
    properties: {
      success: { type: "boolean", example: true },
      data: {
        type: "object",
        required: ["pinned", "items", "pagination"],
        properties: {
          pinned: {
            type: "array",
            description: "Effectively pinned notices matching the filters. Page 1 only.",
            items: { $ref: "#/components/schemas/NoticeSummary" },
          },
          items: {
            type: "array",
            description: "Notices that are not effectively pinned, paginated.",
            items: { $ref: "#/components/schemas/NoticeSummary" },
          },
          pagination: { $ref: "#/components/schemas/NoticePagination" },
        },
      },
    },
  },
  LatestNoticesResponse: {
    type: "object",
    required: ["success", "data"],
    properties: {
      success: { type: "boolean", example: true },
      data: {
        type: "array",
        maxItems: 4,
        items: { $ref: "#/components/schemas/NoticeSummary" },
      },
    },
  },
  PublicNoticeDetailResponse: envelope("#/components/schemas/PublicNoticeDetail"),
  AdminNoticeListResponse: {
    type: "object",
    required: ["success", "data"],
    properties: {
      success: { type: "boolean", example: true },
      data: {
        type: "object",
        required: ["items", "pagination"],
        properties: {
          items: {
            type: "array",
            items: { $ref: "#/components/schemas/AdminNoticeSummary" },
          },
          pagination: { $ref: "#/components/schemas/NoticePagination" },
        },
      },
    },
  },
  TrashedNotice: {
    type: "object",
    required: ["id", "title", "slug", "status", "format", "authority", "deletedAt"],
    properties: {
      id: { type: "string", format: "uuid" },
      title: { type: "string" },
      slug: { type: "string" },
      status: {
        type: "string",
        enum: ["DRAFT", "PUBLISHED", "ARCHIVED"],
        description: "Status the notice had when it was deleted; a restore keeps it.",
      },
      format: { type: "string", enum: ["PDF", "IMAGE", "TEXT"] },
      authority: {
        type: "object",
        nullable: true,
        required: ["id", "name", "shortName", "deleted"],
        properties: {
          id: { type: "string", format: "uuid" },
          name: { type: "string" },
          shortName: { type: "string" },
          deleted: {
            type: "boolean",
            description: "The authority was deleted since; the notice cannot be restored.",
          },
        },
      },
      deletedAt: { type: "string", format: "date-time" },
    },
  },
  TrashedNoticeListResponse: {
    type: "object",
    required: ["success", "data"],
    properties: {
      success: { type: "boolean", example: true },
      data: {
        type: "object",
        required: ["items", "pagination"],
        properties: {
          items: {
            type: "array",
            items: { $ref: "#/components/schemas/TrashedNotice" },
          },
          pagination: { $ref: "#/components/schemas/NoticePagination" },
        },
      },
    },
  },
  AdminNoticeDetailResponse: envelope("#/components/schemas/AdminNoticeDetail"),
  NoticeStatsResponse: {
    type: "object",
    required: ["success", "data"],
    properties: {
      success: { type: "boolean", example: true },
      data: {
        type: "object",
        required: ["total", "published", "scheduled", "draft", "pinned", "archived"],
        properties: {
          total: { type: "integer", example: 12 },
          published: { type: "integer", example: 8 },
          scheduled: { type: "integer", example: 1 },
          draft: { type: "integer", example: 2 },
          pinned: { type: "integer", example: 3 },
          archived: { type: "integer", example: 1 },
        },
      },
    },
  },
  CreateNoticeRequest: {
    type: "object",
    required: ["title", "format", "authorityId", "releasedOn"],
    properties: {
      title: { type: "string", minLength: 1, maxLength: 300 },
      format: { type: "string", enum: ["PDF", "IMAGE", "TEXT"] },
      mediaId: {
        type: "string",
        format: "uuid",
        nullable: true,
        description: "Required for PDF (a PDF file) and IMAGE (a JPEG/PNG/WEBP image).",
      },
      content: {
        type: "string",
        nullable: true,
        description: "Required for TEXT. Sanitised on save; must contain readable text.",
      },
      summary: { type: "string", maxLength: 500, nullable: true },
      metaTitle: {
        type: "string",
        maxLength: 60,
        nullable: true,
        description: "Optional. Blank or null clears it (the page falls back to the title).",
      },
      metaDescription: {
        type: "string",
        maxLength: 160,
        nullable: true,
        description: "Optional. Blank or null clears it (the page falls back to the summary).",
      },
      authorityId: { type: "string", format: "uuid" },
      referenceNo: { type: "string", maxLength: 100, nullable: true },
      releasedOn: {
        ...dateOnly,
        description:
          "Must be on or before today (Asia/Kathmandu) and on or before the posted date.",
      },
      postedAt: {
        type: "string",
        format: "date-time",
        nullable: true,
        description:
          "Go-live time, with a time zone offset. Defaults to now on publish; a future value schedules.",
      },
      status: {
        type: "string",
        enum: ["DRAFT", "PUBLISHED", "ARCHIVED"],
        default: "DRAFT",
      },
      isPinned: {
        type: "boolean",
        description: "Subject to the limit of 5 effectively pinned notices (409 PIN_LIMIT_REACHED).",
      },
      pinUntil: { ...dateOnly, nullable: true },
      archiveAfter: { ...dateOnly, nullable: true },
      attachmentMediaIds: {
        type: "array",
        maxItems: 5,
        items: { type: "string", format: "uuid" },
        description: "TEXT notices only. PDFs or images. Replaces the whole list.",
      },
    },
  },
  UpdateNoticeRequest: {
    type: "object",
    description:
      "Partial update with the same rules as create. Changing format clears the fields the new format does not use.",
    properties: {
      title: { type: "string", minLength: 1, maxLength: 300 },
      format: { type: "string", enum: ["PDF", "IMAGE", "TEXT"] },
      mediaId: { type: "string", format: "uuid", nullable: true },
      content: { type: "string", nullable: true },
      summary: { type: "string", maxLength: 500, nullable: true },
      metaTitle: {
        type: "string",
        maxLength: 60,
        nullable: true,
        description: "Optional. Blank or null clears it (the page falls back to the title).",
      },
      metaDescription: {
        type: "string",
        maxLength: 160,
        nullable: true,
        description: "Optional. Blank or null clears it (the page falls back to the summary).",
      },
      authorityId: { type: "string", format: "uuid" },
      referenceNo: { type: "string", maxLength: 100, nullable: true },
      releasedOn: dateOnly,
      postedAt: { type: "string", format: "date-time", nullable: true },
      status: { type: "string", enum: ["DRAFT", "PUBLISHED", "ARCHIVED"] },
      isPinned: { type: "boolean" },
      pinUntil: { ...dateOnly, nullable: true },
      archiveAfter: { ...dateOnly, nullable: true },
      attachmentMediaIds: {
        type: "array",
        maxItems: 5,
        items: { type: "string", format: "uuid" },
      },
    },
  },
  PinNoticeRequest: {
    type: "object",
    properties: {
      pinUntil: {
        ...dateOnly,
        nullable: true,
        description: "Last day (inclusive) the pin applies. Today or later.",
      },
    },
  },
  PinLimitReachedResponse: {
    type: "object",
    required: ["success", "message", "error"],
    properties: {
      success: { type: "boolean", example: false },
      message: {
        type: "string",
        example: "Only 5 notices can be pinned at a time. Unpin one first.",
      },
      error: {
        type: "object",
        required: ["code", "details"],
        properties: {
          code: { type: "string", enum: ["PIN_LIMIT_REACHED"] },
          details: {
            type: "array",
            items: {
              type: "object",
              required: ["id", "title", "releasedOn"],
              properties: {
                id: { type: "string", format: "uuid" },
                title: { type: "string" },
                releasedOn: dateOnly,
              },
            },
          },
        },
      },
    },
  },
};
