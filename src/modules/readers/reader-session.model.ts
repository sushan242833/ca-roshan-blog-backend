import {
  Table,
  Column,
  Model,
  DataType,
  PrimaryKey,
  Default,
  AllowNull,
  Unique,
  CreatedAt,
  ForeignKey,
  BelongsTo,
} from "sequelize-typescript";
import { Optional } from "sequelize";
import { Reader } from "./reader.model";

// One signed-in device. The token itself is never stored: only its SHA-256
// digest (utils/token-hash.ts), looked up on every reader request.
export interface ReaderSessionAttributes {
  id: string;
  readerId: string;
  tokenHash: string;
  expiresAt: Date;
  createdAt?: Date;
}

export type ReaderSessionCreationAttributes = Optional<
  ReaderSessionAttributes,
  "id" | "createdAt"
>;

@Table({
  tableName: "reader_sessions",
  timestamps: true,
  updatedAt: false,
  underscored: true,
})
export class ReaderSession extends Model<
  ReaderSessionAttributes,
  ReaderSessionCreationAttributes
> {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column({ type: DataType.UUID })
  id!: string;

  @ForeignKey(() => Reader)
  @AllowNull(false)
  @Column({ type: DataType.UUID, field: "reader_id" })
  readerId!: string;

  @Unique
  @AllowNull(false)
  @Column({ type: DataType.STRING(64), field: "token_hash" })
  tokenHash!: string;

  @AllowNull(false)
  @Column({ type: DataType.DATE, field: "expires_at" })
  expiresAt!: Date;

  @CreatedAt
  @Column({ field: "created_at" })
  createdAt!: Date;

  @BelongsTo(() => Reader, { onDelete: "CASCADE" })
  reader?: Reader;
}

export default ReaderSession;
