import {
  AllowNull,
  BelongsTo,
  Column,
  CreatedAt,
  DataType,
  Default,
  DeletedAt,
  ForeignKey,
  HasMany,
  Model,
  PrimaryKey,
  Table,
  UpdatedAt,
} from "sequelize-typescript";
import { Optional } from "sequelize";
import { Media } from "@modules/media/media.model";
import { NoticeAuthority } from "./notice-authority.model";
import { NoticeAttachment } from "./notice-attachment.model";

export enum NoticeFormat {
  PDF = "PDF",
  IMAGE = "IMAGE",
  TEXT = "TEXT",
}

// What is stored. "SCHEDULED" is never stored: it is PUBLISHED with a future
// posted_at, derived at query time (see NoticeDisplayStatus).
export enum NoticeStatus {
  DRAFT = "DRAFT",
  PUBLISHED = "PUBLISHED",
  ARCHIVED = "ARCHIVED",
}

export type NoticeDisplayStatus = "DRAFT" | "PUBLISHED" | "SCHEDULED" | "ARCHIVED";

export interface NoticeAttributes {
  id: string;
  title: string;
  slug: string;
  format: NoticeFormat;
  mediaId: string | null;
  content: string | null;
  summary: string | null;
  /** SEO override for the shared link; null falls back to the title. */
  metaTitle: string | null;
  /** SEO override; null falls back to the summary or the release line. */
  metaDescription: string | null;
  authorityId: string;
  referenceNo: string | null;
  /** "YYYY-MM-DD": the date the issuing body released it. */
  releasedOn: string;
  /** When it goes live on the site; a future value means scheduled. */
  postedAt: Date | null;
  firstPublishedAt: Date | null;
  status: NoticeStatus;
  isPinned: boolean;
  pinnedAt: Date | null;
  /** "YYYY-MM-DD", inclusive. */
  pinUntil: string | null;
  /** "YYYY-MM-DD": hidden from the public site from this date on. */
  archiveAfter: string | null;
  createdAt?: Date;
  updatedAt?: Date;
  deletedAt?: Date | null;
}

export type NoticeCreationAttributes = Optional<
  NoticeAttributes,
  | "id"
  | "mediaId"
  | "content"
  | "summary"
  | "metaTitle"
  | "metaDescription"
  | "referenceNo"
  | "postedAt"
  | "firstPublishedAt"
  | "status"
  | "isPinned"
  | "pinnedAt"
  | "pinUntil"
  | "archiveAfter"
  | "createdAt"
  | "updatedAt"
  | "deletedAt"
>;

@Table({
  tableName: "notices",
  timestamps: true,
  underscored: true,
  paranoid: true,
})
export class Notice extends Model<NoticeAttributes, NoticeCreationAttributes> {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column({ type: DataType.UUID })
  id!: string;

  @AllowNull(false)
  @Column({ type: DataType.STRING(300) })
  title!: string;

  @AllowNull(false)
  @Column({ type: DataType.STRING(320) })
  slug!: string;

  @AllowNull(false)
  @Column({
    type: DataType.ENUM(NoticeFormat.PDF, NoticeFormat.IMAGE, NoticeFormat.TEXT),
  })
  format!: NoticeFormat;

  @ForeignKey(() => Media)
  @AllowNull(true)
  @Column({ type: DataType.UUID, field: "media_id" })
  mediaId!: string | null;

  @AllowNull(true)
  @Column({ type: DataType.TEXT })
  content!: string | null;

  @AllowNull(true)
  @Column({ type: DataType.STRING(500) })
  summary!: string | null;

  @AllowNull(true)
  @Column({ type: DataType.STRING(60), field: "meta_title" })
  metaTitle!: string | null;

  @AllowNull(true)
  @Column({ type: DataType.STRING(160), field: "meta_description" })
  metaDescription!: string | null;

  @ForeignKey(() => NoticeAuthority)
  @AllowNull(false)
  @Column({ type: DataType.UUID, field: "authority_id" })
  authorityId!: string;

  @AllowNull(true)
  @Column({ type: DataType.STRING(100), field: "reference_no" })
  referenceNo!: string | null;

  @AllowNull(false)
  @Column({ type: DataType.DATEONLY, field: "released_on" })
  releasedOn!: string;

  @AllowNull(true)
  @Column({ type: DataType.DATE, field: "posted_at" })
  postedAt!: Date | null;

  @AllowNull(true)
  @Column({ type: DataType.DATE, field: "first_published_at" })
  firstPublishedAt!: Date | null;

  @AllowNull(false)
  @Default(NoticeStatus.DRAFT)
  @Column({
    type: DataType.ENUM(
      NoticeStatus.DRAFT,
      NoticeStatus.PUBLISHED,
      NoticeStatus.ARCHIVED,
    ),
  })
  status!: NoticeStatus;

  @AllowNull(false)
  @Default(false)
  @Column({ type: DataType.BOOLEAN, field: "is_pinned" })
  isPinned!: boolean;

  @AllowNull(true)
  @Column({ type: DataType.DATE, field: "pinned_at" })
  pinnedAt!: Date | null;

  @AllowNull(true)
  @Column({ type: DataType.DATEONLY, field: "pin_until" })
  pinUntil!: string | null;

  @AllowNull(true)
  @Column({ type: DataType.DATEONLY, field: "archive_after" })
  archiveAfter!: string | null;

  @CreatedAt
  @Column({ field: "created_at" })
  createdAt!: Date;

  @UpdatedAt
  @Column({ field: "updated_at" })
  updatedAt!: Date;

  @DeletedAt
  @Column({ field: "deleted_at", type: DataType.DATE })
  deletedAt?: Date | null;

  @BelongsTo(() => NoticeAuthority)
  authority?: NoticeAuthority;

  @BelongsTo(() => Media)
  media?: Media | null;

  @HasMany(() => NoticeAttachment)
  attachments?: NoticeAttachment[];
}

export default Notice;
