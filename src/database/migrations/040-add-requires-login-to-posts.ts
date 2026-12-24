import { QueryInterface } from "sequelize";
import { ensureColumn } from "@database/utils/migration-utils";

// "Requires login": readers see a preview of the post and continue with Google
// to read the rest. Default false, so every existing post stays fully open.
export async function up(queryInterface: QueryInterface) {
  return queryInterface.sequelize.transaction(async (transaction) => {
    await ensureColumn(
      queryInterface,
      "posts",
      "requires_login",
      { type: "BOOLEAN", allowNull: false, defaultValue: false },
      { transaction },
    );
  });
}

export async function down(queryInterface: QueryInterface) {
  return queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface
      .removeColumn("posts", "requires_login", { transaction })
      .catch(() => {});
  });
}
