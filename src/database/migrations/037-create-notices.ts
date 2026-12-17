import { DataTypes, QueryInterface, QueryTypes, Transaction } from "sequelize";
import { ensureIndex, ensureTable } from "@database/utils/migration-utils";

const PAYLOAD_CHECK = "notices_format_payload_check";
const SLUG_INDEX = "notices_slug_unique";
const PINNED_INDEX = "notices_pinned_at_active";

async function constraintExists(
  queryInterface: QueryInterface,
  constraintName: string,
  transaction: Transaction,
): Promise<boolean> {
  const rows = await queryInterface.sequelize.query<{ conname: string }>(
    `SELECT conname FROM pg_constraint WHERE conname = :constraintName`,
    {
      replacements: { constraintName },
      type: QueryTypes.SELECT,
      transaction,
    },
  );
  return rows.length > 0;
}

export async function up(queryInterface: QueryInterface) {
  return queryInterface.sequelize.transaction(async (transaction) => {
    await ensureTable(
      queryInterface,
      "notices",
      {
        id: {
          type: "UUID",
          allowNull: false,
          primaryKey: true,
          defaultValue: queryInterface.sequelize.literal("gen_random_uuid()"),
        },
        title: { type: "VARCHAR(300)", allowNull: false },
        slug: { type: "VARCHAR(320)", allowNull: false },
        format: {
          type: DataTypes.ENUM("PDF", "IMAGE", "TEXT"),
          allowNull: false,
        },
        // RESTRICT rather than CASCADE: a media row is only ever soft-deleted,
        // and the media-usage check refuses even that while a notice uses it.
        media_id: {
          type: "UUID",
          allowNull: true,
          references: { model: "media", key: "id" },
          onUpdate: "CASCADE",
          onDelete: "RESTRICT",
        },
        content: { type: "TEXT", allowNull: true },
        summary: { type: "VARCHAR(500)", allowNull: true },
        authority_id: {
          type: "UUID",
          allowNull: false,
          references: { model: "notice_authorities", key: "id" },
          onUpdate: "CASCADE",
          onDelete: "RESTRICT",
        },
        reference_no: { type: "VARCHAR(100)", allowNull: true },
        // The date the issuing body released the notice, as printed on it.
        // A plain DATE so it is never shifted by a time zone.
        released_on: { type: "DATE", allowNull: false },
        // When the notice goes live on the site. A future value on a
        // PUBLISHED row is what the admin sees as "Scheduled".
        posted_at: { type: "TIMESTAMP WITH TIME ZONE", allowNull: true },
        first_published_at: {
          type: "TIMESTAMP WITH TIME ZONE",
          allowNull: true,
        },
        status: {
          type: DataTypes.ENUM("DRAFT", "PUBLISHED", "ARCHIVED"),
          allowNull: false,
          defaultValue: "DRAFT",
        },
        is_pinned: { type: "BOOLEAN", allowNull: false, defaultValue: false },
        pinned_at: { type: "TIMESTAMP WITH TIME ZONE", allowNull: true },
        pin_until: { type: "DATE", allowNull: true },
        archive_after: { type: "DATE", allowNull: true },
        created_at: {
          type: "TIMESTAMP WITH TIME ZONE",
          allowNull: false,
          defaultValue: queryInterface.sequelize.literal("now()"),
        },
        updated_at: {
          type: "TIMESTAMP WITH TIME ZONE",
          allowNull: false,
          defaultValue: queryInterface.sequelize.literal("now()"),
        },
        deleted_at: { type: "TIMESTAMP WITH TIME ZONE", allowNull: true },
      },
      { transaction },
    );

    // A file notice must point at its file; a text notice must carry a body.
    if (!(await constraintExists(queryInterface, PAYLOAD_CHECK, transaction))) {
      await queryInterface.sequelize.query(
        `ALTER TABLE "notices" ADD CONSTRAINT "${PAYLOAD_CHECK}" CHECK (` +
          `(format IN ('PDF', 'IMAGE') AND media_id IS NOT NULL) OR ` +
          `(format = 'TEXT' AND content IS NOT NULL))`,
        { transaction },
      );
    }

    // Partial, so a trashed notice never blocks a live one from taking its slug.
    await queryInterface.sequelize.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "${SLUG_INDEX}" ON "notices" (slug) ` +
        `WHERE deleted_at IS NULL`,
      { transaction },
    );

    await ensureIndex(queryInterface, "notices", ["status", "posted_at"], {
      name: "notices_status_posted_at",
      transaction,
    });
    await ensureIndex(queryInterface, "notices", ["released_on"], {
      name: "notices_released_on",
      transaction,
    });
    await ensureIndex(queryInterface, "notices", ["authority_id"], {
      name: "notices_authority_id",
      transaction,
    });

    // Serves the pinned block and the pin-limit count, which only ever look at
    // live pinned rows.
    await queryInterface.sequelize.query(
      `CREATE INDEX IF NOT EXISTS "${PINNED_INDEX}" ON "notices" (pinned_at) ` +
        `WHERE is_pinned AND deleted_at IS NULL`,
      { transaction },
    );
  });
}

export async function down(queryInterface: QueryInterface) {
  return queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.sequelize.query(`DROP TABLE IF EXISTS "notices"`, {
      transaction,
    });
    await queryInterface.sequelize.query(
      `DROP TYPE IF EXISTS "enum_notices_format"`,
      { transaction },
    );
    await queryInterface.sequelize.query(
      `DROP TYPE IF EXISTS "enum_notices_status"`,
      { transaction },
    );
  });
}
