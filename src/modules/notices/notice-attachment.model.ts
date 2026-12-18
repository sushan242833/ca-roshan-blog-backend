import {
  AllowNull,
  BelongsTo,
  Column,
  CreatedAt,
  DataType,
  Default,
  ForeignKey,
  Model,
  PrimaryKey,
  Table,
  UpdatedAt,
} from "sequelize-typescript";
import { Optional } from "sequelize";
import { Media } from "@modules/media/media.model";
import { Notice } from "./notice.model";

// An extra file listed under a TEXT notice. Rows are rewritten as a whole on
// every save, so there is no soft delete; they cascade with the notice row.
export interface NoticeAttachmentAttributes {
  id: string;
  noticeId: string;
  mediaId: string;
  position: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export type NoticeAttachmentCreationAttributes = Optional<
  NoticeAttachmentAttributes,
  "id" | "createdAt" | "updatedAt"
>;

@Table({
  tableName: "notice_attachments",
  timestamps: true,
  underscored: true,
})
export class NoticeAttachment extends Model<
  NoticeAttachmentAttributes,
  NoticeAttachmentCreationAttributes
> {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column({ type: DataType.UUID })
  id!: string;

  @ForeignKey(() => Notice)
  @AllowNull(false)
  @Column({ type: DataType.UUID, field: "notice_id" })
  noticeId!: string;

  @ForeignKey(() => Media)
  @AllowNull(false)
  @Column({ type: DataType.UUID, field: "media_id" })
  mediaId!: string;

  @AllowNull(false)
  @Column({ type: DataType.SMALLINT })
  position!: number;

  @CreatedAt
  @Column({ field: "created_at" })
  createdAt!: Date;

  @UpdatedAt
  @Column({ field: "updated_at" })
  updatedAt!: Date;

  @BelongsTo(() => Notice)
  notice?: Notice;

  @BelongsTo(() => Media)
  media?: Media;
}

export default NoticeAttachment;
