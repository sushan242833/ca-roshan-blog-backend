import { NotFoundError } from "@errors/http-error";
import { PaginatedResponse } from "@dto/pagination.dto";
import { paginate } from "@utils/pagination";
import { formatNepalDateTime, toCsv } from "@utils/csv";
import adminReaderRepository, {
  AdminReaderRepository,
  PostReaderRow,
  ReaderListFilters,
  ReaderPostRow,
  ReaderReadRow,
  ReaderRow,
} from "./admin-reader.repository";

// Response shapes for the admin readers page. Fields are copied one by one
// from the selected columns: google_sub, session data and token hashes are
// never selected and so can never be added by a spread.

export interface AdminReaderResponse {
  id: string;
  name: string;
  email: string;
  firstSignInAt: Date;
  lastSignInAt: Date;
  postsRead: number;
  newsletterSubscriber: boolean;
}

export interface AdminReaderStatsResponse {
  total: number;
  newLast30Days: number;
  activeLast30Days: number;
}

export interface AdminReaderPostState {
  id: string;
  title: string;
  slug: string;
  status: string;
  requiresLogin: boolean;
  trashed: boolean;
}

export interface AdminReaderReadResponse {
  post: AdminReaderPostState;
  readCount: number;
  firstReadAt: Date;
  lastReadAt: Date;
}

export interface AdminReaderDetailResponse extends AdminReaderResponse {
  reads: AdminReaderReadResponse[];
}

export interface AdminReaderPostResponse extends AdminReaderPostState {
  uniqueReaders: number;
  totalReads: number;
  lastReadAt: Date | null;
}

export interface AdminPostReaderResponse {
  id: string;
  name: string;
  email: string;
  readCount: number;
  firstReadAt: Date;
  lastReadAt: Date;
  newsletterSubscriber: boolean;
}

export interface AdminPostReadersResponse
  extends PaginatedResponse<AdminPostReaderResponse> {
  post: AdminReaderPostState;
}

export const READER_CSV_HEADER = [
  "Name",
  "Email",
  "First sign-in (Nepal time)",
  "Last sign-in (Nepal time)",
  "Posts read",
  "Newsletter subscriber",
] as const;

function toReader(row: ReaderRow): AdminReaderResponse {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    firstSignInAt: row.first_sign_in_at,
    lastSignInAt: row.last_sign_in_at,
    postsRead: Number(row.posts_read),
    newsletterSubscriber: row.newsletter_subscriber === true,
  };
}

function toPostState(row: {
  post_id: string;
  title: string;
  slug: string;
  status: string;
  requires_login: boolean;
  deleted_at: Date | null;
}): AdminReaderPostState {
  return {
    id: row.post_id,
    title: row.title,
    slug: row.slug,
    status: row.status,
    requiresLogin: row.requires_login === true,
    trashed: row.deleted_at !== null,
  };
}

function toRead(row: ReaderReadRow): AdminReaderReadResponse {
  return {
    post: toPostState(row),
    readCount: Number(row.read_count),
    firstReadAt: row.first_read_at,
    lastReadAt: row.last_read_at,
  };
}

function toReaderPost(row: ReaderPostRow): AdminReaderPostResponse {
  return {
    ...toPostState(row),
    uniqueReaders: Number(row.unique_readers),
    totalReads: Number(row.total_reads),
    lastReadAt: row.last_read_at,
  };
}

function toPostReader(row: PostReaderRow): AdminPostReaderResponse {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    readCount: Number(row.read_count),
    firstReadAt: row.first_read_at,
    lastReadAt: row.last_read_at,
    newsletterSubscriber: row.newsletter_subscriber === true,
  };
}

export class AdminReaderService {
  constructor(
    private readonly repository: AdminReaderRepository = adminReaderRepository,
  ) {}

  async list(
    filters: ReaderListFilters,
    page: number,
    limit: number,
  ): Promise<PaginatedResponse<AdminReaderResponse>> {
    const { rows, count } = await this.repository.listReaders(filters, {
      limit,
      offset: (page - 1) * limit,
    });
    return paginate(rows.map(toReader), count, page, limit);
  }

  async stats(): Promise<AdminReaderStatsResponse> {
    const row = await this.repository.stats();
    return {
      total: Number(row.total),
      newLast30Days: Number(row.new_last_30_days),
      activeLast30Days: Number(row.active_last_30_days),
    };
  }

  /** CSV of every reader matching the search, with the row count. */
  async exportCsv(filters: ReaderListFilters): Promise<{ csv: string; count: number }> {
    const rows = await this.repository.exportReaders(filters);
    const csv = toCsv(
      READER_CSV_HEADER,
      rows.map((row) => [
        row.name,
        row.email,
        formatNepalDateTime(row.first_sign_in_at),
        formatNepalDateTime(row.last_sign_in_at),
        Number(row.posts_read),
        row.newsletter_subscriber === true ? "Yes" : "No",
      ]),
    );
    return { csv, count: rows.length };
  }

  async getReader(readerId: string): Promise<AdminReaderDetailResponse> {
    const reader = await this.repository.findReader(readerId);
    if (!reader) throw new NotFoundError("Reader not found.");
    const reads = await this.repository.findReads(readerId);
    return { ...toReader(reader), reads: reads.map(toRead) };
  }

  /** Removes the reader, their sessions and reading history. A newsletter subscription is kept. */
  async deleteReader(readerId: string): Promise<void> {
    const removed = await this.repository.deleteReader(readerId);
    if (!removed) throw new NotFoundError("Reader not found.");
  }

  async listPosts(
    page: number,
    limit: number,
  ): Promise<PaginatedResponse<AdminReaderPostResponse>> {
    const { rows, count } = await this.repository.listReaderPosts({
      limit,
      offset: (page - 1) * limit,
    });
    return paginate(rows.map(toReaderPost), count, page, limit);
  }

  async listPostReaders(
    postId: string,
    page: number,
    limit: number,
  ): Promise<AdminPostReadersResponse> {
    const post = await this.repository.findPostState(postId);
    if (!post) throw new NotFoundError("Post not found.");
    const { rows, count } = await this.repository.listPostReaders(postId, {
      limit,
      offset: (page - 1) * limit,
    });
    return { post: toPostState(post), ...paginate(rows.map(toPostReader), count, page, limit) };
  }
}

export default new AdminReaderService();
