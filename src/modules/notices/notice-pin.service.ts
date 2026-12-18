import { Transaction } from "sequelize";
import { Notice, NoticeStatus } from "./notice.model";
import noticeRepository, {
  NOTICE_PIN_LIMIT,
  NoticeRepository,
} from "./notice.repository";
import { PinNoticeDto } from "./notice.dto";
import {
  NotFoundError,
  PinLimitReachedError,
  ValidationError,
} from "./notice.errors";

export interface PinResult {
  notice: Notice;
  /** Whether is_pinned actually flipped, for the audit log. */
  changed: boolean;
}

/**
 * R3. The limit counts notices that are *effectively* pinned (see
 * EFFECTIVELY_PINNED_SQL), so expired pins, archived notices and notices past
 * their archive date free their slot without anyone clearing them.
 *
 * Every caller holds NoticeRepository.lockWrites for the whole transaction, so
 * the check-then-write cannot race: concurrent pins queue on the lock and each
 * sees the previous one's result.
 */
export class NoticePinService {
  constructor(private readonly repository: NoticeRepository = noticeRepository) {}

  /**
   * Call after the notice row has been written, inside the same transaction.
   * If the write made this notice newly count toward the limit and that pushes
   * the total over it, throws, which rolls the whole write back.
   */
  async enforceLimit(
    noticeId: string,
    wasEffectivelyPinned: boolean,
    transaction: Transaction,
  ): Promise<void> {
    if (wasEffectivelyPinned) {
      return;
    }
    if (!(await this.repository.isEffectivelyPinned(noticeId, transaction))) {
      return;
    }

    const pinned = await this.repository.findEffectivelyPinned(transaction);
    if (pinned.length > NOTICE_PIN_LIMIT) {
      throw new PinLimitReachedError(
        NOTICE_PIN_LIMIT,
        pinned.filter((ref) => ref.id !== noticeId),
      );
    }
  }

  async pin(id: string, dto: PinNoticeDto): Promise<PinResult> {
    const changed = await this.repository.transaction(async (transaction) => {
      await this.repository.lockWrites(transaction);
      const notice = await this.findForUpdate(id, transaction);

      if (notice.status === NoticeStatus.ARCHIVED) {
        throw new ValidationError([
          { field: "isPinned", message: "An archived notice cannot be pinned." },
        ]);
      }

      const clock = await this.repository.getClock(null, transaction);
      if (dto.pinUntil && dto.pinUntil < clock.today) {
        throw new ValidationError([
          { field: "pinUntil", message: "pinUntil must be today or later." },
        ]);
      }

      const wasPinned = notice.isPinned;
      const wasEffective = await this.repository.isEffectivelyPinned(id, transaction);

      notice.isPinned = true;
      // A fresh pin (or reviving an expired one) goes to the top of the block.
      if (!wasEffective || !notice.pinnedAt) {
        notice.pinnedAt = clock.now;
        notice.pinUntil = dto.pinUntil ?? null;
      } else if (dto.pinUntil !== undefined) {
        notice.pinUntil = dto.pinUntil;
      }

      await this.repository.save(notice, transaction);
      await this.enforceLimit(id, wasEffective, transaction);
      return !wasPinned;
    });

    return { notice: await this.reload(id), changed };
  }

  // Idempotent: unpinning a notice that is not pinned succeeds unchanged.
  async unpin(id: string): Promise<PinResult> {
    const changed = await this.repository.transaction(async (transaction) => {
      await this.repository.lockWrites(transaction);
      const notice = await this.findForUpdate(id, transaction);
      const wasPinned = notice.isPinned;
      clearPin(notice);
      await this.repository.save(notice, transaction);
      return wasPinned;
    });

    return { notice: await this.reload(id), changed };
  }

  private async findForUpdate(id: string, transaction: Transaction): Promise<Notice> {
    const notice = await this.repository.findByIdForUpdate(id, transaction);
    if (!notice) {
      throw new NotFoundError("Notice not found.");
    }
    return notice;
  }

  private async reload(id: string): Promise<Notice> {
    const notice = await this.repository.findDetailById(id);
    if (!notice) {
      throw new NotFoundError("Notice not found.");
    }
    return notice;
  }
}

// Unpinning always clears all three pin columns together.
export function clearPin(notice: Notice): void {
  notice.isPinned = false;
  notice.pinnedAt = null;
  notice.pinUntil = null;
}

const noticePinService = new NoticePinService();

export default noticePinService;
