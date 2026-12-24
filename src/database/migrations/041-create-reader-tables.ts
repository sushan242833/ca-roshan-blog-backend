import { QueryInterface } from "sequelize";
import {
  ensureConstraint,
  ensureIndex,
  ensureTable,
} from "@database/utils/migration-utils";

// Readers sign in with Google to read posts marked "Requires login". They are
// kept entirely apart from admins: their own table, their own sessions, and
// nothing in the admins table changes.
//
// - readers: one row per Google account, keyed by Google's stable "sub". The
//   email is stored but never used to identify a reader, since it can change.
// - reader_sessions: opaque random tokens; only their SHA-256 hash is stored.
// - post_reads: which locked posts a reader opened, one row per reader and post.
//
// Sessions and reads cascade with the reader (account deletion) and reads with
// the post (permanent delete).
export async function up(queryInterface: QueryInterface) {
  const now = queryInterface.sequelize.literal("now()");
  const uuid = queryInterface.sequelize.literal("gen_random_uuid()");

  return queryInterface.sequelize.transaction(async (transaction) => {
    await ensureTable(
      queryInterface,
      "readers",
      {
        id: { type: "UUID", allowNull: false, primaryKey: true, defaultValue: uuid },
        google_sub: { type: "VARCHAR(255)", allowNull: false },
        email: { type: "VARCHAR(320)", allowNull: false },
        name: { type: "VARCHAR(255)", allowNull: false },
        consented_at: { type: "TIMESTAMP WITH TIME ZONE", allowNull: false },
        last_login_at: { type: "TIMESTAMP WITH TIME ZONE", allowNull: false },
        created_at: { type: "TIMESTAMP WITH TIME ZONE", allowNull: false, defaultValue: now },
        updated_at: { type: "TIMESTAMP WITH TIME ZONE", allowNull: false, defaultValue: now },
      },
      { transaction },
    );
    await ensureIndex(queryInterface, "readers", ["google_sub"], {
      name: "readers_google_sub_key",
      unique: true,
      transaction,
    });

    await ensureTable(
      queryInterface,
      "reader_sessions",
      {
        id: { type: "UUID", allowNull: false, primaryKey: true, defaultValue: uuid },
        reader_id: { type: "UUID", allowNull: false },
        token_hash: { type: "VARCHAR(64)", allowNull: false },
        expires_at: { type: "TIMESTAMP WITH TIME ZONE", allowNull: false },
        created_at: { type: "TIMESTAMP WITH TIME ZONE", allowNull: false, defaultValue: now },
      },
      { transaction },
    );
    await ensureIndex(queryInterface, "reader_sessions", ["token_hash"], {
      name: "reader_sessions_token_hash_key",
      unique: true,
      transaction,
    });
    // Expired-session cleanup at login deletes by reader.
    await ensureIndex(queryInterface, "reader_sessions", ["reader_id"], {
      name: "reader_sessions_reader_id",
      transaction,
    });
    await ensureConstraint(queryInterface, "reader_sessions", {
      fields: ["reader_id"],
      type: "foreign key",
      name: "fk_reader_sessions_reader",
      references: { table: "readers", field: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
      transaction,
    });

    await ensureTable(
      queryInterface,
      "post_reads",
      {
        id: { type: "UUID", allowNull: false, primaryKey: true, defaultValue: uuid },
        reader_id: { type: "UUID", allowNull: false },
        post_id: { type: "UUID", allowNull: false },
        first_read_at: { type: "TIMESTAMP WITH TIME ZONE", allowNull: false, defaultValue: now },
        last_read_at: { type: "TIMESTAMP WITH TIME ZONE", allowNull: false, defaultValue: now },
        read_count: { type: "INTEGER", allowNull: false, defaultValue: 1 },
      },
      { transaction },
    );
    // The upsert's ON CONFLICT target.
    await ensureIndex(queryInterface, "post_reads", ["reader_id", "post_id"], {
      name: "post_reads_reader_id_post_id_key",
      unique: true,
      transaction,
    });
    await ensureIndex(queryInterface, "post_reads", ["post_id"], {
      name: "post_reads_post_id",
      transaction,
    });
    await ensureConstraint(queryInterface, "post_reads", {
      fields: ["reader_id"],
      type: "foreign key",
      name: "fk_post_reads_reader",
      references: { table: "readers", field: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
      transaction,
    });
    await ensureConstraint(queryInterface, "post_reads", {
      fields: ["post_id"],
      type: "foreign key",
      name: "fk_post_reads_post",
      references: { table: "posts", field: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
      transaction,
    });
  });
}

export async function down(queryInterface: QueryInterface) {
  return queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.dropTable("post_reads", { transaction });
    await queryInterface.dropTable("reader_sessions", { transaction });
    await queryInterface.dropTable("readers", { transaction });
  });
}
