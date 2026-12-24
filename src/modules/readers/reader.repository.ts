import { Op, QueryTypes, Transaction } from "sequelize";
import { sequelize } from "@models/index";
import { Reader } from "./reader.model";
import { ReaderSession } from "./reader-session.model";
import { PostRead } from "./post-read.model";

// A read counts again only after this long without one, the same 30-minute
// visit rule as the public view counter. Opening ten chapters of one guide in
// a sitting is one read.
export const READ_VISIT_GAP_MINUTES = 30;

interface ReaderRow {
  id: string;
}

export class ReaderRepository {
  transaction<T>(work: (transaction: Transaction) => Promise<T>): Promise<T> {
    return sequelize.transaction(work);
  }

  /**
   * Creates the reader on first login or refreshes email, name and
   * last_login_at on later ones, in one statement keyed by google_sub, so two
   * simultaneous first logins cannot create two readers. consented_at is set
   * only by the INSERT and never by the UPDATE.
   */
  async upsertFromGoogle(
    identity: { sub: string; email: string; name: string },
    transaction: Transaction,
  ): Promise<Reader> {
    const rows = await sequelize.query<ReaderRow>(
      `
        INSERT INTO readers (id, google_sub, email, name, consented_at, last_login_at, created_at, updated_at)
        VALUES (gen_random_uuid(), :sub, :email, :name, now(), now(), now(), now())
        ON CONFLICT (google_sub) DO UPDATE SET
          email = EXCLUDED.email,
          name = EXCLUDED.name,
          last_login_at = now(),
          updated_at = now()
        RETURNING id
      `,
      {
        replacements: identity,
        type: QueryTypes.SELECT,
        transaction,
      },
    );
    const reader = await Reader.findByPk(rows[0].id, { transaction });
    if (!reader) throw new Error("Reader upsert returned no row.");
    return reader;
  }

  async deleteExpiredSessions(
    readerId: string,
    transaction: Transaction,
  ): Promise<void> {
    await ReaderSession.destroy({
      where: { readerId, expiresAt: { [Op.lte]: new Date() } },
      transaction,
    });
  }

  async createSession(
    readerId: string,
    tokenHash: string,
    expiresAt: Date,
    transaction: Transaction,
  ): Promise<void> {
    await ReaderSession.create({ readerId, tokenHash, expiresAt }, { transaction });
  }

  /** The reader behind an unexpired session, or null. */
  async findReaderBySessionHash(tokenHash: string): Promise<Reader | null> {
    const session = await ReaderSession.findOne({
      where: { tokenHash, expiresAt: { [Op.gt]: new Date() } },
      include: [{ model: Reader, required: true }],
    });
    return session?.reader ?? null;
  }

  async deleteSession(tokenHash: string): Promise<void> {
    await ReaderSession.destroy({ where: { tokenHash } });
  }

  /** Removes the reader; sessions and reading history cascade with it. */
  async deleteReader(readerId: string): Promise<void> {
    await Reader.destroy({ where: { id: readerId } });
  }

  /**
   * Records that a reader opened a locked post, in one upsert. The first read
   * inserts the row; later reads always move last_read_at, and add one to
   * read_count only when the previous read is over READ_VISIT_GAP_MINUTES old.
   * In ON CONFLICT DO UPDATE every post_reads.* reference is the row as it was
   * before this statement, so the gap is measured from the previous read.
   * Nothing here touches the posts table, so updated_at never moves.
   */
  async recordRead(readerId: string, postId: string): Promise<void> {
    await sequelize.query(
      `
        INSERT INTO post_reads (id, reader_id, post_id, first_read_at, last_read_at, read_count)
        VALUES (gen_random_uuid(), :readerId, :postId, now(), now(), 1)
        ON CONFLICT (reader_id, post_id) DO UPDATE SET
          read_count = post_reads.read_count + CASE
            WHEN post_reads.last_read_at < now() - make_interval(mins => :gapMinutes)
            THEN 1 ELSE 0 END,
          last_read_at = now()
      `,
      {
        replacements: { readerId, postId, gapMinutes: READ_VISIT_GAP_MINUTES },
      },
    );
  }

  async findRead(readerId: string, postId: string): Promise<PostRead | null> {
    return PostRead.findOne({ where: { readerId, postId } });
  }
}

const readerRepository = new ReaderRepository();
export default readerRepository;
