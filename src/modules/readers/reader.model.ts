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
  UpdatedAt,
  HasMany,
} from "sequelize-typescript";
import { Optional } from "sequelize";
import { ReaderSession } from "./reader-session.model";
import { PostRead } from "./post-read.model";

// A reader who signed in with Google. Separate from Admin in every way: own
// table, own sessions, own middleware. Identified by Google's stable `sub`,
// never by email (a Google account's email can change).
export interface ReaderAttributes {
  id: string;
  googleSub: string;
  email: string;
  name: string;
  // Set by the server at the first login (when the reader accepted the notice
  // next to the Google button) and never changed afterwards.
  consentedAt: Date;
  lastLoginAt: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

export type ReaderCreationAttributes = Optional<
  ReaderAttributes,
  "id" | "createdAt" | "updatedAt"
>;

@Table({ tableName: "readers", timestamps: true, underscored: true })
export class Reader extends Model<ReaderAttributes, ReaderCreationAttributes> {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column({ type: DataType.UUID })
  id!: string;

  @Unique
  @AllowNull(false)
  @Column({ type: DataType.STRING(255), field: "google_sub" })
  googleSub!: string;

  @AllowNull(false)
  @Column({ type: DataType.STRING(320) })
  email!: string;

  @AllowNull(false)
  @Column({ type: DataType.STRING(255) })
  name!: string;

  @AllowNull(false)
  @Column({ type: DataType.DATE, field: "consented_at" })
  consentedAt!: Date;

  @AllowNull(false)
  @Column({ type: DataType.DATE, field: "last_login_at" })
  lastLoginAt!: Date;

  @CreatedAt
  @Column({ field: "created_at" })
  createdAt!: Date;

  @UpdatedAt
  @Column({ field: "updated_at" })
  updatedAt!: Date;

  @HasMany(() => ReaderSession, { onDelete: "CASCADE" })
  sessions?: ReaderSession[];

  @HasMany(() => PostRead, { onDelete: "CASCADE" })
  reads?: PostRead[];
}

export default Reader;
