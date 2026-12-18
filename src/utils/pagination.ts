import { PaginatedResponse, PaginationMeta } from "@dto/pagination.dto";

// Key order is part of the API response: page, limit, total, totalPages.
export function paginationMeta(page: number, limit: number, total: number): PaginationMeta {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

export function paginate<T>(
  items: T[],
  total: number,
  page: number,
  limit: number,
): PaginatedResponse<T> {
  return { items, pagination: paginationMeta(page, limit, total) };
}
