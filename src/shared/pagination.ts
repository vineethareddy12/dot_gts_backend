const PAGE_SIZE = 10;
const MAX_PAGE = 1_000_000;

export class PaginationError extends Error {
  readonly statusCode = 400;
}
function positiveInteger(value: unknown, fallback: number, max: number, name: string): number {
  if (value === undefined) return fallback;
  if ((typeof value !== 'string' && typeof value !== 'number') || !/^\d+$/.test(String(value))) {
    throw new PaginationError(name + ' must be a positive integer.');
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
    throw new PaginationError(name + ' must be between 1 and ' + max + '.');
  }
  return parsed;
}
export function readPagination(page?: unknown, pageSize?: unknown) {
  const safePage = positiveInteger(page, 1, MAX_PAGE, 'page');
  const safeSize = positiveInteger(pageSize, PAGE_SIZE, PAGE_SIZE, 'pageSize');
  return { page: safePage, pageSize: safeSize, offset: (safePage - 1) * safeSize };
}
export type PageRequest = ReturnType<typeof readPagination>;
export function pageMetadata({ page, pageSize }: PageRequest, total: number) {
  return { page, pageSize, total, totalPages: Math.ceil(total / pageSize) };
}
export function queryString(value: unknown, name: string, max = 150) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim().length > max) throw new PaginationError(name + ' is not valid.');
  return value.trim() || undefined;
}
