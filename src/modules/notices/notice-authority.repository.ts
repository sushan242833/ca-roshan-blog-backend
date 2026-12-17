import { Op, Transaction, literal } from "sequelize";
import { sequelize } from "@models/index";
import {
  NoticeAuthority,
  NoticeAuthorityCreationAttributes,
} from "./notice-authority.model";

export class NoticeAuthorityRepository {
  async transaction<T>(
    callback: (transaction: Transaction) => Promise<T>,
  ): Promise<T> {
    return sequelize.transaction(callback);
  }

  // Alphabetical, with the catch-all "Others" always last so it never sits
  // between two real authorities in the filter chips.
  async findAll(): Promise<NoticeAuthority[]> {
    return NoticeAuthority.findAll({
      order: [
        [literal(`(lower("NoticeAuthority"."name") = 'others')`), "ASC"],
        ["name", "ASC"],
      ],
    });
  }

  async findById(
    id: string,
    transaction?: Transaction,
  ): Promise<NoticeAuthority | null> {
    return NoticeAuthority.findByPk(id, { transaction });
  }

  // Live rows only, matching the partial unique index.
  async slugTaken(
    slug: string,
    excludeId: string | null,
    transaction: Transaction,
  ): Promise<boolean> {
    const existing = await NoticeAuthority.findOne({
      attributes: ["id"],
      where: excludeId ? { slug, id: { [Op.ne]: excludeId } } : { slug },
      transaction,
    });
    return existing !== null;
  }

  async create(
    payload: NoticeAuthorityCreationAttributes,
    transaction: Transaction,
  ): Promise<NoticeAuthority> {
    return NoticeAuthority.create(payload, { transaction });
  }

  async save(
    authority: NoticeAuthority,
    transaction: Transaction,
  ): Promise<NoticeAuthority> {
    return authority.save({ transaction });
  }

  async softDelete(
    authority: NoticeAuthority,
    transaction: Transaction,
  ): Promise<void> {
    await authority.destroy({ transaction });
  }

  // Serialises authority writes so slug generation cannot race.
  async lockWrites(transaction: Transaction): Promise<void> {
    await sequelize.query(
      `SELECT pg_advisory_xact_lock(hashtext('notice_authorities.write'))`,
      { transaction },
    );
  }
}

const noticeAuthorityRepository = new NoticeAuthorityRepository();

export default noticeAuthorityRepository;
