import { Transaction } from "sequelize";
import { slugify } from "@utils/index";
import { uniqueSlug } from "@utils/unique-slug";
import { NoticeAuthority } from "./notice-authority.model";
import noticeAuthorityRepository, {
  NoticeAuthorityRepository,
} from "./notice-authority.repository";
import noticeRepository, { NoticeRepository } from "./notice.repository";
import {
  AUTHORITY_SLUG_MAX,
  CreateNoticeAuthorityDto,
  UpdateNoticeAuthorityDto,
} from "./notice.dto";
import { ConflictError, NotFoundError } from "./notice.errors";

// Room left for a "-NN" suffix inside the 160-character column.
const SLUG_BASE_MAX = AUTHORITY_SLUG_MAX - 10;

function toSlug(value: string): string {
  return slugify(value, "authority").slice(0, SLUG_BASE_MAX).replace(/-+$/g, "");
}

/**
 * Follows the SlugEntityService pattern (transactional CRUD, unique slug) but
 * is not built on it: authorities have a short name, slugs come from the short
 * name, and a delete must first check the notices still filed under it.
 */
export class NoticeAuthorityService {
  constructor(
    private readonly repository: NoticeAuthorityRepository = noticeAuthorityRepository,
    private readonly notices: NoticeRepository = noticeRepository,
  ) {}

  // withPublicNotices: only authorities that have at least one publicly
  // visible notice (the public filter chips hide empty ones).
  async list(options: { withPublicNotices?: boolean } = {}): Promise<NoticeAuthority[]> {
    const authorities = await this.repository.findAll();
    if (!options.withPublicNotices) return authorities;

    const used = new Set(await this.notices.findAuthorityIdsWithPublicNotices());
    return authorities.filter((authority) => used.has(authority.id));
  }

  async create(dto: CreateNoticeAuthorityDto): Promise<NoticeAuthority> {
    return this.repository.transaction(async (transaction) => {
      await this.repository.lockWrites(transaction);
      const slug = dto.slug
        ? await this.claimExplicitSlug(dto.slug, null, transaction)
        : await this.generateUniqueSlug(dto.shortName, null, transaction);

      return this.repository.create(
        { name: dto.name, shortName: dto.shortName, slug },
        transaction,
      );
    });
  }

  // The slug is only changed when one is sent: it is in public URLs
  // (?authority=ird), so renaming an authority must not silently break them.
  async update(id: string, dto: UpdateNoticeAuthorityDto): Promise<NoticeAuthority> {
    return this.repository.transaction(async (transaction) => {
      await this.repository.lockWrites(transaction);
      const authority = await this.repository.findById(id, transaction);
      if (!authority) {
        throw new NotFoundError("Notice authority not found.");
      }

      if (dto.name !== undefined) authority.name = dto.name;
      if (dto.shortName !== undefined) authority.shortName = dto.shortName;
      if (dto.slug !== undefined) {
        authority.slug = await this.claimExplicitSlug(dto.slug, id, transaction);
      }

      return this.repository.save(authority, transaction);
    });
  }

  // R10: refused while any live notice is filed under it. Trashed notices do
  // not block it; the RESTRICT foreign key is never hit because this is a
  // soft delete.
  async delete(id: string): Promise<void> {
    await this.repository.transaction(async (transaction) => {
      await this.repository.lockWrites(transaction);
      const authority = await this.repository.findById(id, transaction);
      if (!authority) {
        throw new NotFoundError("Notice authority not found.");
      }

      const inUse = await this.notices.countByAuthority(id);
      if (inUse > 0) {
        throw new ConflictError(
          `“${authority.name}” is used by ${inUse} ${inUse === 1 ? "notice" : "notices"} and cannot be deleted. Move them to another authority first.`,
          { noticeCount: inUse },
        );
      }

      await this.repository.softDelete(authority, transaction);
    });
  }

  private async claimExplicitSlug(
    value: string,
    excludeId: string | null,
    transaction: Transaction,
  ): Promise<string> {
    const slug = toSlug(value);
    if (await this.repository.slugTaken(slug, excludeId, transaction)) {
      throw new ConflictError("Notice authority slug already exists.");
    }
    return slug;
  }

  private async generateUniqueSlug(
    value: string,
    excludeId: string | null,
    transaction: Transaction,
  ): Promise<string> {
    return uniqueSlug(toSlug(value), (slug) =>
      this.repository.slugTaken(slug, excludeId, transaction),
    );
  }
}

const noticeAuthorityService = new NoticeAuthorityService();

export default noticeAuthorityService;
