import {
  Table,
  Column,
  Model,
  DataType,
  PrimaryKey,
  Default,
  AllowNull,
  ForeignKey,
  BelongsTo,
} from "sequelize-typescript";
import { Optional } from "sequelize";
import Post from "@models/post.model";
import { Reader } from "./reader.model";

// Which locked posts a reader opened. One row per reader and post, written by
// a single upsert (reader.repository.ts recordRead). readCount counts visits,
// not requests: it rises only after READ_VISIT_GAP_MINUTES without a read.
export interface PostReadAttributes {
  id: string;
  readerId: string;
  postId: string;
  firstReadAt: Date;
  lastReadAt: Date;
  readCount: number;
}

export type PostReadCreationAttributes = Optional<
  PostReadAttributes,
  "id" | "firstReadAt" | "lastReadAt" | "readCount"
>;

@Table({ tableName: "post_reads", timestamps: false, underscored: true })
export class PostRead extends Model<
  PostReadAttributes,
  PostReadCreationAttributes
> {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column({ type: DataType.UUID })
  id!: string;

  @ForeignKey(() => Reader)
  @AllowNull(false)
  @Column({ type: DataType.UUID, field: "reader_id" })
  readerId!: string;

  @ForeignKey(() => Post)
  @AllowNull(false)
  @Column({ type: DataType.UUID, field: "post_id" })
  postId!: string;

  @AllowNull(false)
  @Column({ type: DataType.DATE, field: "first_read_at" })
  firstReadAt!: Date;

  @AllowNull(false)
  @Column({ type: DataType.DATE, field: "last_read_at" })
  lastReadAt!: Date;

  @AllowNull(false)
  @Default(1)
  @Column({ type: DataType.INTEGER, field: "read_count" })
  readCount!: number;

  @BelongsTo(() => Reader, { onDelete: "CASCADE" })
  reader?: Reader;

  @BelongsTo(() => Post, { onDelete: "CASCADE" })
  post?: Post;
}

export default PostRead;
