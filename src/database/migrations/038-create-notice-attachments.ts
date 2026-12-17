import { QueryInterface } from "sequelize";
import { ensureIndex, ensureTable } from "@database/utils/migration-utils";

export async function up(queryInterface: QueryInterface) {
  return queryInterface.sequelize.transaction(async (transaction) => {
    // Extra files (PDF or image) shown under a TEXT notice. Rows are replaced
    // as a whole on every save, so they carry no soft-delete column.
    await ensureTable(
      queryInterface,
      "notice_attachments",
      {
        id: {
          type: "UUID",
          allowNull: false,
          primaryKey: true,
          defaultValue: queryInterface.sequelize.literal("gen_random_uuid()"),
        },
        notice_id: {
          type: "UUID",
          allowNull: false,
          references: { model: "notices", key: "id" },
          onUpdate: "CASCADE",
          onDelete: "CASCADE",
        },
        media_id: {
          type: "UUID",
          allowNull: false,
          references: { model: "media", key: "id" },
          onUpdate: "CASCADE",
          onDelete: "RESTRICT",
        },
        position: { type: "SMALLINT", allowNull: false },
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
      },
      { transaction },
    );

    await ensureIndex(
      queryInterface,
      "notice_attachments",
      ["notice_id", "media_id"],
      { name: "notice_attachments_notice_media_unique", unique: true, transaction },
    );
    await ensureIndex(
      queryInterface,
      "notice_attachments",
      ["notice_id", "position"],
      {
        name: "notice_attachments_notice_position_unique",
        unique: true,
        transaction,
      },
    );
    // The media-usage lookup searches by media id alone.
    await ensureIndex(queryInterface, "notice_attachments", ["media_id"], {
      name: "notice_attachments_media_id",
      transaction,
    });
  });
}

export async function down(queryInterface: QueryInterface) {
  return queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.sequelize.query(
      `DROP TABLE IF EXISTS "notice_attachments"`,
      { transaction },
    );
  });
}
