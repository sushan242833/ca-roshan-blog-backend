import { Transaction } from "sequelize";
import { slugify } from "@utils/index";
import { uniqueSlug } from "@utils/unique-slug";
import sanitizeArticleHtml from "@utils/sanitize-content";
import { isDocumentMimeType, isImageMimeType } from "@modules/media/media.dto";
import { Media } from "@modules/media/media.model";
import { Notice, NoticeFormat, NoticeStatus } from "./notice.model";
import noticeRepository, {
  NoticeClock,
  NoticeRepository,
  NoticeStats,
} from "./notice.repository";
import noticeAuthorityRepository, {
  NoticeAuthorityRepository,
} from "./notice-authority.repository";
import noticePinService, { NoticePinService, clearPin } from "./notice-pin.service";
import {
  AdminNoticeListQuery,
  CreateNoticeDto,
  NOTICE_LATEST_COUNT,
  PublicNoticeDetailQuery,
  PublicNoticeListQuery,
  UpdateNoticeDto,
} from "./notice.dto";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  ValidationIssue,
} from "./notice.errors";

// Room left for a "-NN" suffix inside the 320-character column. slugify()
// already caps at 200, so this is belt and braces.
const SLUG_BASE_MAX = 300;

// Clock tolerance for "Posted on cannot be in the past": a time picked as "now"
// in the browser is a little old by the time it reaches the database.
const POSTED_AT_TOLERANCE_MS = 2 * 60 * 1000;

const POSTED_AT_IN_PAST = "Posted on cannot be in the past.";
const POSTED_AT_LOCKED = "Posted on cannot be changed after the notice is live.";

function sameInstant(a: Date | null, b: Date | null): boolean {
  if (!a || !b) return a === b;
  return a.getTime() === b.getTime();
}

export interface NoticeWriteResult {
  notice: Notice;
  /** The write moved the notice into PUBLISHED (audited as notice.publish). */
  published: boolean;
  /** The write flipped is_pinned (audited as notice.pin). */
  pinChanged: boolean;
}

export interface PublicNoticeList {
  pinned: Notice[];
  items: Notice[];
  total: number;
}

export interface AdminNoticeList {
  items: Notice[];
  total: number;
}

export interface PublicNoticeDetail {
  notice: Notice;
  previousSlug: string | null;
  nextSlug: string | null;
}

// The fields that decide what a notice shows, after merging a PATCH over the
// stored row (or defaults, on create).
interface NoticePayload {
  format: NoticeFormat;
  mediaId: string | null;
  content: string | null;
  /** undefined = leave the stored attachments alone. */
  attachmentMediaIds: string[] | undefined;
}

// Visible text left after sanitising and dropping every tag. A TEXT notice made
// only of markup (or an <img>) has nothing to read in the popup.
function hasReadableText(html: string): boolean {
  return (
    html
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;|&#160;/gi, " ")
      .trim().length > 0
  );
}

export class NoticeService {
  constructor(
    private readonly repository: NoticeRepository = noticeRepository,
    private readonly authorities: NoticeAuthorityRepository = noticeAuthorityRepository,
    private readonly pins: NoticePinService = noticePinService,
  ) {}

  // ---------------------------------------------------------------------------
  // Public reads
  // ---------------------------------------------------------------------------

  async listPublic(query: PublicNoticeListQuery): Promise<PublicNoticeList> {
    const [pinned, page] = await Promise.all([
      // The pinned block sits above page 1 only, so later pages are just the
      // regular list.
      query.page === 1
        ? this.repository.listPublicPinned(query.filters)
        : Promise.resolve([]),
      this.repository.listPublicUnpinned(
        query.filters,
        query.sort,
        query.page,
        query.limit,
      ),
    ]);

    return { pinned, items: page.rows, total: page.total };
  }

  async listLatest(): Promise<Notice[]> {
    return this.repository.listLatest(NOTICE_LATEST_COUNT);
  }

  // previous/next walk the same filtered order the list shows, so the popup's
  // arrows move through exactly what the visitor was looking at. A visible
  // notice that falls outside the filters still opens, with no neighbours.
  async getPublicBySlug(
    slug: string,
    query: PublicNoticeDetailQuery,
  ): Promise<PublicNoticeDetail> {
    const notice = await this.repository.findVisibleBySlug(slug);
    if (!notice) {
      throw new NotFoundError("Notice not found.");
    }

    const slugs = await this.repository.listPublicOrderedSlugs(query.filters, query.sort);
    const index = slugs.indexOf(notice.slug);

    return {
      notice,
      previousSlug: index > 0 ? slugs[index - 1] : null,
      nextSlug: index >= 0 && index < slugs.length - 1 ? slugs[index + 1] : null,
    };
  }

  // ---------------------------------------------------------------------------
  // Admin reads
  // ---------------------------------------------------------------------------

  async listAdmin(query: AdminNoticeListQuery): Promise<AdminNoticeList> {
    const page = await this.repository.listAdmin(
      query.tab,
      query.filters,
      query.page,
      query.limit,
    );
    return { items: page.rows, total: page.total };
  }

  async stats(): Promise<NoticeStats> {
    return this.repository.stats();
  }

  async getById(id: string): Promise<Notice> {
    const notice = await this.repository.findDetailById(id);
    if (!notice) {
      throw new NotFoundError("Notice not found.");
    }
    return notice;
  }

  // ---------------------------------------------------------------------------
  // Writes
  // ---------------------------------------------------------------------------

  async create(dto: CreateNoticeDto): Promise<NoticeWriteResult> {
    const result = await this.repository.transaction(async (transaction) => {
      await this.repository.lockWrites(transaction);

      // R6: drafts by default; publishing without a time means "now".
      const status = dto.status ?? NoticeStatus.DRAFT;
      let clock = await this.repository.getClock(dto.postedAt ?? null, transaction);
      let postedAt = dto.postedAt ?? null;
      if (status === NoticeStatus.PUBLISHED && !postedAt) {
        postedAt = clock.now;
        clock = { ...clock, postedOn: clock.today };
      }

      const isPinned = dto.isPinned === true;
      const errors: ValidationIssue[] = [];

      if (dto.postedAt) {
        this.checkPostedAtNotPast(dto.postedAt, clock, errors);
      }
      await this.checkAuthority(dto.authorityId, errors, transaction);
      const payload = await this.resolvePayload(
        {
          format: dto.format,
          mediaId: dto.mediaId ?? null,
          content: dto.content ?? null,
          attachmentMediaIds: dto.attachmentMediaIds ?? [],
        },
        errors,
        transaction,
      );
      this.checkReleasedOn(dto.releasedOn, clock, errors);
      this.checkPin(status, isPinned, dto.pinUntil, clock, errors);

      if (errors.length > 0) {
        throw new ValidationError(errors);
      }

      const notice = await this.repository.create(
        {
          title: dto.title,
          slug: await this.generateUniqueSlug(dto.title, null, transaction),
          format: payload.format,
          mediaId: payload.mediaId,
          content: payload.content,
          summary: dto.summary ?? null,
          metaTitle: dto.metaTitle ?? null,
          metaDescription: dto.metaDescription ?? null,
          authorityId: dto.authorityId,
          referenceNo: dto.referenceNo ?? null,
          releasedOn: dto.releasedOn,
          postedAt,
          firstPublishedAt: status === NoticeStatus.PUBLISHED ? clock.now : null,
          status,
          isPinned,
          pinnedAt: isPinned ? clock.now : null,
          pinUntil: isPinned ? (dto.pinUntil ?? null) : null,
          archiveAfter: dto.archiveAfter ?? null,
        },
        transaction,
      );

      await this.repository.replaceAttachments(
        notice.id,
        payload.attachmentMediaIds ?? [],
        transaction,
      );
      await this.pins.enforceLimit(notice.id, false, transaction);

      return {
        id: notice.id,
        published: status === NoticeStatus.PUBLISHED,
        pinChanged: isPinned,
      };
    });

    return {
      notice: await this.getById(result.id),
      published: result.published,
      pinChanged: result.pinChanged,
    };
  }

  async update(id: string, dto: UpdateNoticeDto): Promise<NoticeWriteResult> {
    const result = await this.repository.transaction(async (transaction) => {
      await this.repository.lockWrites(transaction);
      const notice = await this.repository.findByIdForUpdate(id, transaction);
      if (!notice) {
        throw new NotFoundError("Notice not found.");
      }

      const wasEffectivelyPinned = await this.repository.isEffectivelyPinned(
        id,
        transaction,
      );
      const wasPinned = notice.isPinned;
      const previousStatus = notice.status;

      const status = dto.status ?? notice.status;
      const publishing =
        status === NoticeStatus.PUBLISHED && previousStatus !== NoticeStatus.PUBLISHED;

      let postedAt = dto.postedAt !== undefined ? dto.postedAt : notice.postedAt;
      let clock = await this.repository.getClock(postedAt, transaction);
      const errors: ValidationIssue[] = [];

      // Posted on is when the notice appears on the site: it can be moved to
      // another future time (or cleared) until then, but never backdated, and
      // it is fixed once the notice is live. Re-sending the stored value is
      // not a change.
      if (dto.postedAt !== undefined && !sameInstant(dto.postedAt, notice.postedAt)) {
        const isLive =
          previousStatus === NoticeStatus.PUBLISHED &&
          notice.postedAt !== null &&
          notice.postedAt.getTime() <= clock.now.getTime();
        if (isLive) {
          errors.push({ field: "postedAt", message: POSTED_AT_LOCKED });
        } else if (dto.postedAt) {
          this.checkPostedAtNotPast(dto.postedAt, clock, errors);
        }
      }

      // A published notice always has a go-live time (R6).
      if (status === NoticeStatus.PUBLISHED && !postedAt) {
        postedAt = clock.now;
        clock = { ...clock, postedOn: clock.today };
      }

      if (dto.authorityId !== undefined && dto.authorityId !== notice.authorityId) {
        await this.checkAuthority(dto.authorityId, errors, transaction);
      }

      const payload = await this.resolvePayload(
        {
          format: dto.format ?? notice.format,
          mediaId: dto.mediaId !== undefined ? dto.mediaId : notice.mediaId,
          content: dto.content !== undefined ? dto.content : notice.content,
          attachmentMediaIds: dto.attachmentMediaIds,
        },
        errors,
        transaction,
      );

      const releasedOn = dto.releasedOn ?? notice.releasedOn;
      this.checkReleasedOn(releasedOn, clock, errors);

      const isPinned =
        status === NoticeStatus.ARCHIVED ? false : (dto.isPinned ?? notice.isPinned);
      if (dto.isPinned === true || (dto.pinUntil && isPinned)) {
        this.checkPin(status, dto.isPinned === true, dto.pinUntil, clock, errors);
      }

      if (errors.length > 0) {
        throw new ValidationError(errors);
      }

      // R7: the slug follows the title until the notice is first published,
      // then it is frozen so shared links keep working.
      if (dto.title !== undefined && dto.title !== notice.title) {
        if (!notice.firstPublishedAt) {
          notice.slug = await this.generateUniqueSlug(dto.title, id, transaction);
        }
        notice.title = dto.title;
      }

      notice.format = payload.format;
      notice.mediaId = payload.mediaId;
      notice.content = payload.content;
      if (dto.summary !== undefined) notice.summary = dto.summary;
      if (dto.metaTitle !== undefined) notice.metaTitle = dto.metaTitle;
      if (dto.metaDescription !== undefined) notice.metaDescription = dto.metaDescription;
      if (dto.authorityId !== undefined) notice.authorityId = dto.authorityId;
      if (dto.referenceNo !== undefined) notice.referenceNo = dto.referenceNo;
      if (dto.archiveAfter !== undefined) notice.archiveAfter = dto.archiveAfter;
      notice.releasedOn = releasedOn;
      notice.postedAt = postedAt;
      notice.status = status;
      if (status === NoticeStatus.PUBLISHED && !notice.firstPublishedAt) {
        notice.firstPublishedAt = clock.now;
      }

      // R8: archiving unpins. Otherwise apply the requested pin state.
      if (!isPinned) {
        clearPin(notice);
      } else {
        if (!wasPinned || (dto.isPinned === true && !wasEffectivelyPinned)) {
          notice.pinnedAt = clock.now;
          notice.pinUntil = dto.pinUntil ?? null;
        } else if (dto.pinUntil !== undefined) {
          notice.pinUntil = dto.pinUntil;
        }
        notice.isPinned = true;
      }

      await this.repository.save(notice, transaction);

      if (payload.attachmentMediaIds !== undefined) {
        await this.repository.replaceAttachments(
          id,
          payload.attachmentMediaIds,
          transaction,
        );
      }

      // Also catches a pin revived indirectly, e.g. by extending an expired
      // pinUntil or clearing a passed archiveAfter.
      await this.pins.enforceLimit(id, wasEffectivelyPinned, transaction);

      return { published: publishing, pinChanged: wasPinned !== notice.isPinned };
    });

    return { notice: await this.getById(id), ...result };
  }

  async listTrashed(
    page: number,
    limit: number,
  ): Promise<{ items: Notice[]; total: number }> {
    const { rows, count } = await this.repository.listTrashed(page, limit);
    return { items: rows, total: count };
  }

  // Brings a trashed notice back with its previous status; the pin cleared on
  // delete stays cleared. A notice whose authority has since been deleted is
  // refused, since every list joins on a live authority. If a live notice has
  // taken its slug meanwhile, it gets a fresh one (the old links then point at
  // that other notice, which owns the slug now).
  async restore(id: string): Promise<Notice> {
    await this.repository.transaction(async (transaction) => {
      await this.repository.lockWrites(transaction);
      const notice = await this.repository.findAnyByIdForUpdate(id, transaction);
      if (!notice) {
        throw new NotFoundError("Notice not found.");
      }
      if (!notice.deletedAt) {
        return;
      }
      if (!(await this.authorities.findById(notice.authorityId, transaction))) {
        throw new ConflictError(
          "This notice's issuing authority has been deleted, so the notice cannot be restored.",
        );
      }
      if (await this.repository.slugTaken(notice.slug, notice.id, transaction)) {
        // Renamed while still trashed, so the partial unique index never sees
        // two live rows with one slug.
        const slug = await this.generateUniqueSlug(notice.title, notice.id, transaction);
        await this.repository.setSlug(notice.id, slug, transaction);
      }
      await this.repository.restore(notice, transaction);
    });
    return this.getById(id);
  }

  // Only a notice already in the Trash can be deleted for good, so a single
  // misclick on a live notice can never destroy it.
  async permanentlyDelete(id: string): Promise<void> {
    await this.repository.transaction(async (transaction) => {
      await this.repository.lockWrites(transaction);
      const notice = await this.repository.findAnyByIdForUpdate(id, transaction);
      if (!notice) {
        throw new NotFoundError("Notice not found.");
      }
      if (!notice.deletedAt) {
        throw new ConflictError(
          "Only a notice in the Trash can be deleted permanently. Move it to the Trash first.",
        );
      }
      await this.repository.hardDelete(notice, transaction);
    });
  }

  // R8: soft delete. The media file stays; the notice is unpinned so a trashed
  // row can never hold a pin.
  async delete(id: string): Promise<void> {
    await this.repository.transaction(async (transaction) => {
      await this.repository.lockWrites(transaction);
      const notice = await this.repository.findByIdForUpdate(id, transaction);
      if (!notice) {
        throw new NotFoundError("Notice not found.");
      }
      clearPin(notice);
      await this.repository.save(notice, transaction);
      await this.repository.softDelete(notice, transaction);
    });
  }

  // ---------------------------------------------------------------------------
  // Rules
  // ---------------------------------------------------------------------------

  private async checkAuthority(
    authorityId: string,
    errors: ValidationIssue[],
    transaction: Transaction,
  ): Promise<void> {
    if (!(await this.authorities.findById(authorityId, transaction))) {
      errors.push({ field: "authorityId", message: "Authority does not exist." });
    }
  }

  // R5. Also clears whatever no longer applies to the format: a file notice
  // carries no body or attachments, a text notice no main file.
  private async resolvePayload(
    input: NoticePayload,
    errors: ValidationIssue[],
    transaction: Transaction,
  ): Promise<NoticePayload> {
    if (input.format !== NoticeFormat.TEXT) {
      if (input.attachmentMediaIds && input.attachmentMediaIds.length > 0) {
        errors.push({
          field: "attachmentMediaIds",
          message: "Attachments are only allowed on TEXT notices.",
        });
      }

      if (!input.mediaId) {
        errors.push({
          field: "mediaId",
          message: `A ${input.format} notice needs an uploaded file.`,
        });
      } else {
        const [media] = await this.repository.findMediaByIds([input.mediaId], transaction);
        const fits =
          media &&
          (input.format === NoticeFormat.PDF
            ? isDocumentMimeType(media.mimeType)
            : isImageMimeType(media.mimeType));
        if (!media) {
          errors.push({ field: "mediaId", message: "Media does not exist." });
        } else if (!fits) {
          errors.push({
            field: "mediaId",
            message:
              input.format === NoticeFormat.PDF
                ? "A PDF notice needs a PDF file."
                : "An IMAGE notice needs a JPEG, PNG or WEBP image.",
          });
        }
      }

      return {
        format: input.format,
        mediaId: input.mediaId,
        content: null,
        attachmentMediaIds: [],
      };
    }

    const content = sanitizeArticleHtml(input.content ?? "");
    if (!hasReadableText(content)) {
      errors.push({ field: "content", message: "A TEXT notice needs some text." });
    }

    if (input.attachmentMediaIds && input.attachmentMediaIds.length > 0) {
      await this.checkAttachments(input.attachmentMediaIds, errors, transaction);
    }

    return {
      format: input.format,
      mediaId: null,
      content,
      attachmentMediaIds: input.attachmentMediaIds,
    };
  }

  private async checkAttachments(
    mediaIds: string[],
    errors: ValidationIssue[],
    transaction: Transaction,
  ): Promise<void> {
    const found = new Map<string, Media>(
      (await this.repository.findMediaByIds(mediaIds, transaction)).map((media) => [
        media.id.toLowerCase(),
        media,
      ]),
    );

    mediaIds.forEach((mediaId, index) => {
      const media = found.get(mediaId.toLowerCase());
      const field = `attachmentMediaIds[${index}]`;
      if (!media) {
        errors.push({ field, message: "Media does not exist." });
      } else if (!isDocumentMimeType(media.mimeType) && !isImageMimeType(media.mimeType)) {
        errors.push({ field, message: "Attachments must be PDF files or images." });
      }
    });
  }

  private checkPostedAtNotPast(
    postedAt: Date,
    clock: NoticeClock,
    errors: ValidationIssue[],
  ): void {
    if (postedAt.getTime() < clock.now.getTime() - POSTED_AT_TOLERANCE_MS) {
      errors.push({ field: "postedAt", message: POSTED_AT_IN_PAST });
    }
  }

  // R4: an authority cannot have released a notice in the future, or after
  // the site posted it. Both dates are Kathmandu calendar dates; the strings
  // are YYYY-MM-DD, so they compare correctly as text.
  private checkReleasedOn(
    releasedOn: string,
    clock: NoticeClock,
    errors: ValidationIssue[],
  ): void {
    if (releasedOn > clock.today) {
      errors.push({
        field: "releasedOn",
        message: "The release date cannot be in the future.",
      });
    } else if (clock.postedOn && releasedOn > clock.postedOn) {
      errors.push({
        field: "releasedOn",
        message: "The release date cannot be after the date the notice is posted.",
      });
    }
  }

  private checkPin(
    status: NoticeStatus,
    pinning: boolean,
    pinUntil: string | null | undefined,
    clock: NoticeClock,
    errors: ValidationIssue[],
  ): void {
    if (pinning && status === NoticeStatus.ARCHIVED) {
      errors.push({ field: "isPinned", message: "An archived notice cannot be pinned." });
    }
    if (pinUntil && pinUntil < clock.today) {
      errors.push({ field: "pinUntil", message: "pinUntil must be today or later." });
    }
  }

  // R7: unique among live notices, by appending -2, -3, ... The caller holds
  // lockWrites, so two notices with the same title cannot both claim one slug.
  private async generateUniqueSlug(
    title: string,
    excludeId: string | null,
    transaction: Transaction,
  ): Promise<string> {
    const base = slugify(title, "notice").slice(0, SLUG_BASE_MAX).replace(/-+$/g, "");
    return uniqueSlug(base, (slug) =>
      this.repository.slugTaken(slug, excludeId, transaction),
    );
  }
}

const noticeService = new NoticeService();

export default noticeService;
