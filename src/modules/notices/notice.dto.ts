import { Media } from "@modules/media/media.model";
import { PaginationMeta } from "@dto/pagination.dto";
import {
  Notice,
  NoticeDisplayStatus,
  NoticeFormat,
  NoticeStatus,
} from "./notice.model";
import { NoticeAuthority } from "./notice-authority.model";
import {
  NOTICE_ADMIN_TABS,
  NOTICE_SORTS,
  NoticeAdminTab,
  NoticeFilters,
  NoticeSort,
} from "./notice.repository";

// ---------------------------------------------------------------------------
// Limits shared by the validation middleware and the service.
// ---------------------------------------------------------------------------

export const NOTICE_TITLE_MAX = 300;
export const NOTICE_SUMMARY_MAX = 500;
// Same limits as a post's meta title / description.
export const NOTICE_META_TITLE_MAX = 60;
export const NOTICE_META_DESCRIPTION_MAX = 160;
export const NOTICE_REFERENCE_NO_MAX = 100;
export const NOTICE_MAX_ATTACHMENTS = 5;
export const NOTICE_DEFAULT_PAGE_SIZE = 10;
export const NOTICE_MAX_PAGE_SIZE = 50;
export const NOTICE_LATEST_COUNT = 4;

export const AUTHORITY_NAME_MAX = 150;
export const AUTHORITY_SHORT_NAME_MAX = 20;
export const AUTHORITY_SLUG_MAX = 160;

/** ?format= on the public list uses lowercase values. */
export const NOTICE_FORMAT_QUERY_VALUES = ["pdf", "image", "text"] as const;
export type NoticeFormatQuery = (typeof NOTICE_FORMAT_QUERY_VALUES)[number];

// ---------------------------------------------------------------------------
// Request DTOs. Built from a body/query the validation middleware has already
// shape-checked; existence and business rules are the service's job.
// ---------------------------------------------------------------------------

export interface CreateNoticeDto {
  title: string;
  format: NoticeFormat;
  mediaId?: string | null;
  content?: string | null;
  summary?: string | null;
  metaTitle?: string | null;
  metaDescription?: string | null;
  authorityId: string;
  referenceNo?: string | null;
  releasedOn: string;
  postedAt?: Date | null;
  status?: NoticeStatus;
  isPinned?: boolean;
  pinUntil?: string | null;
  archiveAfter?: string | null;
  attachmentMediaIds?: string[];
}

export type UpdateNoticeDto = Partial<CreateNoticeDto>;

export interface PinNoticeDto {
  pinUntil?: string | null;
}

export interface CreateNoticeAuthorityDto {
  name: string;
  shortName: string;
  slug?: string;
}

export type UpdateNoticeAuthorityDto = Partial<CreateNoticeAuthorityDto>;

export interface PublicNoticeListQuery {
  page: number;
  limit: number;
  sort: NoticeSort;
  filters: NoticeFilters;
}

export interface PublicNoticeDetailQuery {
  sort: NoticeSort;
  filters: NoticeFilters;
}

export interface AdminNoticeListQuery {
  page: number;
  limit: number;
  tab: NoticeAdminTab;
  filters: NoticeFilters;
}

type Body = Record<string, unknown>;
type Query = Record<string, unknown>;

function has(body: Body, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined;
}

function trimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

// Optional text: absent stays undefined (PATCH leaves it alone), while null or
// a blank string clears it.
function optionalText(body: Body, key: string): string | null | undefined {
  if (!has(body, key)) {
    return undefined;
  }
  const value = trimmed(body[key]);
  return value ? value : null;
}

function optionalNullable<T>(
  body: Body,
  key: string,
  map: (value: unknown) => T,
): T | null | undefined {
  if (!has(body, key)) {
    return undefined;
  }
  return body[key] === null ? null : map(body[key]);
}

function toUpdateNoticeDtoInternal(body: Body): UpdateNoticeDto {
  const dto: UpdateNoticeDto = {};

  if (has(body, "title")) dto.title = trimmed(body.title);
  if (has(body, "format")) dto.format = body.format as NoticeFormat;
  if (has(body, "authorityId")) dto.authorityId = String(body.authorityId);
  if (has(body, "releasedOn")) dto.releasedOn = String(body.releasedOn);
  if (has(body, "status")) dto.status = body.status as NoticeStatus;
  if (has(body, "isPinned")) dto.isPinned = body.isPinned === true;

  const mediaId = optionalNullable(body, "mediaId", String);
  if (mediaId !== undefined) dto.mediaId = mediaId;

  // Content is kept verbatim (not trimmed); the service sanitises it.
  const content = optionalNullable(body, "content", String);
  if (content !== undefined) dto.content = content;

  const summary = optionalText(body, "summary");
  if (summary !== undefined) dto.summary = summary;

  // Blank means "no override": stored as null so the page uses its fallback.
  const metaTitle = optionalText(body, "metaTitle");
  if (metaTitle !== undefined) dto.metaTitle = metaTitle;

  const metaDescription = optionalText(body, "metaDescription");
  if (metaDescription !== undefined) dto.metaDescription = metaDescription;

  const referenceNo = optionalText(body, "referenceNo");
  if (referenceNo !== undefined) dto.referenceNo = referenceNo;

  const postedAt = optionalNullable(body, "postedAt", (value) => new Date(String(value)));
  if (postedAt !== undefined) dto.postedAt = postedAt;

  const pinUntil = optionalNullable(body, "pinUntil", String);
  if (pinUntil !== undefined) dto.pinUntil = pinUntil;

  const archiveAfter = optionalNullable(body, "archiveAfter", String);
  if (archiveAfter !== undefined) dto.archiveAfter = archiveAfter;

  if (has(body, "attachmentMediaIds")) {
    dto.attachmentMediaIds =
      body.attachmentMediaIds === null
        ? []
        : (body.attachmentMediaIds as unknown[]).map((id) => String(id).toLowerCase());
  }

  return dto;
}

export function toCreateNoticeDto(body: Body): CreateNoticeDto {
  const dto = toUpdateNoticeDtoInternal(body);
  return {
    ...dto,
    title: dto.title ?? "",
    format: dto.format ?? NoticeFormat.TEXT,
    authorityId: dto.authorityId ?? "",
    releasedOn: dto.releasedOn ?? "",
  };
}

export function toUpdateNoticeDto(body: Body): UpdateNoticeDto {
  return toUpdateNoticeDtoInternal(body);
}

export function toPinNoticeDto(body: unknown): PinNoticeDto {
  if (typeof body !== "object" || body === null) {
    return {};
  }
  const pinUntil = optionalNullable(body as Body, "pinUntil", String);
  return pinUntil === undefined ? {} : { pinUntil };
}

export function toCreateNoticeAuthorityDto(body: Body): CreateNoticeAuthorityDto {
  const slug = trimmed(body.slug);
  return {
    name: trimmed(body.name),
    shortName: trimmed(body.shortName),
    ...(slug ? { slug } : {}),
  };
}

export function toUpdateNoticeAuthorityDto(body: Body): UpdateNoticeAuthorityDto {
  const dto: UpdateNoticeAuthorityDto = {};
  if (has(body, "name")) dto.name = trimmed(body.name);
  if (has(body, "shortName")) dto.shortName = trimmed(body.shortName);
  if (has(body, "slug") && trimmed(body.slug)) dto.slug = trimmed(body.slug);
  return dto;
}

function firstString(value: unknown): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") {
    return undefined;
  }
  const normalized = raw.trim();
  return normalized || undefined;
}

function positiveInt(value: unknown, fallback: number): number {
  const raw = firstString(value);
  return raw ? Number(raw) : fallback;
}

function parseSort(value: unknown): NoticeSort {
  const raw = firstString(value);
  return raw && (NOTICE_SORTS as readonly string[]).includes(raw)
    ? (raw as NoticeSort)
    : "released_desc";
}

function parseFormat(value: unknown): NoticeFormat | undefined {
  const raw = firstString(value)?.toUpperCase();
  return raw && raw in NoticeFormat ? (raw as NoticeFormat) : undefined;
}

function parsePublicFilters(query: Query): NoticeFilters {
  return {
    search: firstString(query.search),
    authoritySlug: firstString(query.authority)?.toLowerCase(),
    format: parseFormat(query.format),
  };
}

export function toPublicNoticeListQuery(query: Query): PublicNoticeListQuery {
  return {
    page: positiveInt(query.page, 1),
    limit: positiveInt(query.limit, NOTICE_DEFAULT_PAGE_SIZE),
    sort: parseSort(query.sort),
    filters: parsePublicFilters(query),
  };
}

export function toPublicNoticeDetailQuery(query: Query): PublicNoticeDetailQuery {
  return { sort: parseSort(query.sort), filters: parsePublicFilters(query) };
}

export interface NoticeTrashQuery {
  page: number;
  limit: number;
}

export function toNoticeTrashQuery(query: Query): NoticeTrashQuery {
  return {
    page: positiveInt(query.page, 1),
    limit: positiveInt(query.limit, NOTICE_DEFAULT_PAGE_SIZE),
  };
}

// One row of the admin Trash.
export interface TrashedNoticeResponse {
  id: string;
  title: string;
  slug: string;
  status: NoticeStatus;
  format: NoticeFormat;
  authority: { id: string; name: string; shortName: string; deleted: boolean } | null;
  deletedAt: string;
}

export function toTrashedNoticeResponse(notice: Notice): TrashedNoticeResponse {
  const authority = notice.authority;
  return {
    id: notice.id,
    title: notice.title,
    slug: notice.slug,
    status: notice.status,
    format: notice.format,
    authority: authority
      ? {
          id: authority.id,
          name: authority.name,
          shortName: authority.shortName,
          deleted: Boolean(authority.deletedAt),
        }
      : null,
    deletedAt: (notice.deletedAt as Date).toISOString(),
  };
}

export function toAdminNoticeListQuery(query: Query): AdminNoticeListQuery {
  const tab = firstString(query.tab);
  return {
    page: positiveInt(query.page, 1),
    limit: positiveInt(query.limit, NOTICE_DEFAULT_PAGE_SIZE),
    tab:
      tab && (NOTICE_ADMIN_TABS as readonly string[]).includes(tab)
        ? (tab as NoticeAdminTab)
        : "all",
    filters: {
      ...parsePublicFilters(query),
      releasedFrom: firstString(query.releasedFrom),
      releasedTo: firstString(query.releasedTo),
    },
  };
}

// ---------------------------------------------------------------------------
// Responses. Mapped field by field so deleted_at, first_published_at, raw
// foreign keys and storage details never leak.
// ---------------------------------------------------------------------------

export interface NoticeAuthorityResponse {
  id: string;
  name: string;
  shortName: string;
  slug: string;
}

export interface NoticeMediaResponse {
  id: string;
  url: string;
  mimeType: string;
  size: number;
  originalName: string;
}

export interface NoticeSummaryResponse {
  id: string;
  slug: string;
  title: string;
  format: NoticeFormat;
  summary: string | null;
  referenceNo: string | null;
  releasedOn: string;
  postedAt: string | null;
  /** Effective: pinned, pin not expired, not archived. */
  isPinned: boolean;
  authority: NoticeAuthorityResponse | null;
}

export interface NoticeDetailResponse extends NoticeSummaryResponse {
  metaTitle: string | null;
  metaDescription: string | null;
  content: string | null;
  media: NoticeMediaResponse | null;
  attachments: NoticeMediaResponse[];
}

export interface PublicNoticeDetailResponse extends NoticeDetailResponse {
  previousSlug: string | null;
  nextSlug: string | null;
}

interface AdminNoticeFields {
  status: NoticeStatus;
  displayStatus: NoticeDisplayStatus;
  isEffectivelyPinned: boolean;
  pinUntil: string | null;
  archiveAfter: string | null;
  pinnedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AdminNoticeSummaryResponse = NoticeSummaryResponse & AdminNoticeFields;
export type AdminNoticeDetailResponse = NoticeDetailResponse & AdminNoticeFields;

export interface PublicNoticeListResponse {
  pinned: NoticeSummaryResponse[];
  items: NoticeSummaryResponse[];
  pagination: PaginationMeta;
}

export interface AdminNoticeListResponse {
  items: AdminNoticeSummaryResponse[];
  pagination: PaginationMeta;
}

function toIso(value: Date | null | undefined): string | null {
  return value ? new Date(value).toISOString() : null;
}

function readBoolean(notice: Notice, key: string): boolean {
  return notice.get(key) === true;
}

function readDisplayStatus(notice: Notice): NoticeDisplayStatus {
  const value = notice.get("displayStatus");
  return value === "PUBLISHED" ||
    value === "SCHEDULED" ||
    value === "ARCHIVED" ||
    value === "DRAFT"
    ? value
    : "DRAFT";
}

export function toNoticeAuthorityResponse(
  authority: NoticeAuthority,
): NoticeAuthorityResponse {
  return {
    id: authority.id,
    name: authority.name,
    shortName: authority.shortName,
    slug: authority.slug,
  };
}

function toNoticeMediaResponse(media: Media): NoticeMediaResponse {
  return {
    id: media.id,
    url: media.url,
    mimeType: media.mimeType,
    size: media.size,
    originalName: media.originalName,
  };
}

export function toNoticeSummaryResponse(notice: Notice): NoticeSummaryResponse {
  return {
    id: notice.id,
    slug: notice.slug,
    title: notice.title,
    format: notice.format,
    summary: notice.summary,
    referenceNo: notice.referenceNo,
    releasedOn: notice.releasedOn,
    postedAt: toIso(notice.postedAt),
    isPinned: readBoolean(notice, "isEffectivelyPinned"),
    authority: notice.authority ? toNoticeAuthorityResponse(notice.authority) : null,
  };
}

export function toNoticeDetailResponse(notice: Notice): NoticeDetailResponse {
  return {
    ...toNoticeSummaryResponse(notice),
    metaTitle: notice.metaTitle ?? null,
    metaDescription: notice.metaDescription ?? null,
    content: notice.format === NoticeFormat.TEXT ? notice.content : null,
    media: notice.media ? toNoticeMediaResponse(notice.media) : null,
    attachments: (notice.attachments ?? [])
      .filter((attachment) => attachment.media)
      .map((attachment) => toNoticeMediaResponse(attachment.media as Media)),
  };
}

function toAdminFields(notice: Notice): AdminNoticeFields {
  return {
    status: notice.status,
    displayStatus: readDisplayStatus(notice),
    isEffectivelyPinned: readBoolean(notice, "isEffectivelyPinned"),
    pinUntil: notice.pinUntil,
    archiveAfter: notice.archiveAfter,
    pinnedAt: toIso(notice.pinnedAt),
    createdAt: toIso(notice.createdAt) ?? "",
    updatedAt: toIso(notice.updatedAt) ?? "",
  };
}

export function toAdminNoticeSummaryResponse(
  notice: Notice,
): AdminNoticeSummaryResponse {
  return { ...toNoticeSummaryResponse(notice), ...toAdminFields(notice) };
}

export function toAdminNoticeDetailResponse(notice: Notice): AdminNoticeDetailResponse {
  return { ...toNoticeDetailResponse(notice), ...toAdminFields(notice) };
}
