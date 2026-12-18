import { QueryInterface } from "sequelize";
import { ensureColumn } from "@database/utils/migration-utils";

export async function up(queryInterface: QueryInterface) {
  return queryInterface.sequelize.transaction(async (transaction) => {
    // Optional SEO overrides for a notice's shared link. NULL means "use the
    // fallback" (the title, and the summary or release line), worked out when
    // the page renders, so existing notices need no backfill. Same limits as
    // posts.meta_title / posts.meta_description.
    await ensureColumn(
      queryInterface,
      "notices",
      "meta_title",
      { type: "VARCHAR(60)", allowNull: true },
      { transaction },
    );
    await ensureColumn(
      queryInterface,
      "notices",
      "meta_description",
      { type: "VARCHAR(160)", allowNull: true },
      { transaction },
    );
  });
}

export async function down(queryInterface: QueryInterface) {
  return queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface
      .removeColumn("notices", "meta_description", { transaction })
      .catch(() => {});
    await queryInterface
      .removeColumn("notices", "meta_title", { transaction })
      .catch(() => {});
  });
}
