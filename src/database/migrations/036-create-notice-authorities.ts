import { QueryInterface } from "sequelize";
import { ensureTable } from "@database/utils/migration-utils";

const SLUG_INDEX = "notice_authorities_slug_unique";

// The issuing bodies a notice can be filed under. Slugs are derived from the
// short name, since that is what visitors see in the filter chips and URLs
// (?authority=ird).
const SEED_AUTHORITIES: { name: string; shortName: string; slug: string }[] = [
  { name: "Inland Revenue Department", shortName: "IRD", slug: "ird" },
  { name: "Nepal Rastra Bank", shortName: "NRB", slug: "nrb" },
  {
    name: "Institute of Chartered Accountants of Nepal",
    shortName: "ICAN",
    slug: "ican",
  },
  { name: "Office of the Company Registrar", shortName: "OCR", slug: "ocr" },
  { name: "Securities Board of Nepal", shortName: "SEBON", slug: "sebon" },
  { name: "Ministry of Finance", shortName: "MoF", slug: "mof" },
  { name: "Others", shortName: "Others", slug: "others" },
];

export async function up(queryInterface: QueryInterface) {
  return queryInterface.sequelize.transaction(async (transaction) => {
    await ensureTable(
      queryInterface,
      "notice_authorities",
      {
        id: {
          type: "UUID",
          allowNull: false,
          primaryKey: true,
          defaultValue: queryInterface.sequelize.literal("gen_random_uuid()"),
        },
        name: { type: "VARCHAR(150)", allowNull: false },
        short_name: { type: "VARCHAR(20)", allowNull: false },
        slug: { type: "VARCHAR(160)", allowNull: false },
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

    // Partial, so a soft-deleted authority never blocks reusing its slug.
    await queryInterface.sequelize.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "${SLUG_INDEX}" ON "notice_authorities" (slug) ` +
        `WHERE deleted_at IS NULL`,
      { transaction },
    );

    // Insert-if-missing, so re-running never duplicates a row or resurrects
    // one the owner renamed (matched on the live slug).
    for (const authority of SEED_AUTHORITIES) {
      await queryInterface.sequelize.query(
        `INSERT INTO "notice_authorities" (name, short_name, slug)
         SELECT :name, :shortName, :slug
         WHERE NOT EXISTS (
           SELECT 1 FROM "notice_authorities"
           WHERE slug = :slug AND deleted_at IS NULL
         )`,
        { replacements: authority, transaction },
      );
    }
  });
}

export async function down(queryInterface: QueryInterface) {
  return queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.sequelize.query(
      `DROP TABLE IF EXISTS "notice_authorities"`,
      { transaction },
    );
  });
}
