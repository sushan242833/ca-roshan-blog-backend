import {
  AllowNull,
  Column,
  CreatedAt,
  DataType,
  Default,
  DeletedAt,
  Model,
  PrimaryKey,
  Table,
  UpdatedAt,
} from "sequelize-typescript";
import { Optional } from "sequelize";

// A body that issues notices (IRD, NRB, ICAN, ...). Seeded by migration 036.
export interface NoticeAuthorityAttributes {
  id: string;
  name: string;
  shortName: string;
  slug: string;
  createdAt?: Date;
  updatedAt?: Date;
  deletedAt?: Date | null;
}

export type NoticeAuthorityCreationAttributes = Optional<
  NoticeAuthorityAttributes,
  "id" | "createdAt" | "updatedAt" | "deletedAt"
>;

@Table({
  tableName: "notice_authorities",
  timestamps: true,
  underscored: true,
  paranoid: true,
})
export class NoticeAuthority extends Model<
  NoticeAuthorityAttributes,
  NoticeAuthorityCreationAttributes
> {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column({ type: DataType.UUID })
  id!: string;

  @AllowNull(false)
  @Column({ type: DataType.STRING(150) })
  name!: string;

  @AllowNull(false)
  @Column({ type: DataType.STRING(20), field: "short_name" })
  shortName!: string;

  @AllowNull(false)
  @Column({ type: DataType.STRING(160) })
  slug!: string;

  @CreatedAt
  @Column({ field: "created_at" })
  createdAt!: Date;

  @UpdatedAt
  @Column({ field: "updated_at" })
  updatedAt!: Date;

  @DeletedAt
  @Column({ field: "deleted_at", type: DataType.DATE })
  deletedAt?: Date | null;
}

export default NoticeAuthority;
