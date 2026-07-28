export const BOOK_LIST_SORTS = [
  'year',
  'year_asc',
  'newest',
  'oldest',
  'title',
  'title_desc',
  'author',
  'author_desc',
  'rating',
  'rating_asc',
  'dateAdded',
  'dateAdded_asc',
] as const;

export type BookListSort = typeof BOOK_LIST_SORTS[number];

export interface BookListOrder {
  /** The order exposed to callers. */
  forward: (tableAlias: string) => string;
  /** The exact inverse order, used to seek efficiently from the last page. */
  reverse: (tableAlias: string) => string;
}

function columns(...values: string[]): (tableAlias: string) => string {
  return (tableAlias) => values.map((value) => `${tableAlias}.${value}`).join(', ');
}

function nullableColumnOrder(
  column: string,
  nullRank: 0 | 1,
  direction: 'ASC' | 'DESC',
): (tableAlias: string) => string {
  return (tableAlias) =>
    `CASE WHEN ${tableAlias}.${column} IS NULL THEN ${nullRank} ELSE ${1 - nullRank} END ASC, ${tableAlias}.${column} ${direction}, ${tableAlias}.id ${direction}`;
}

function ratingOrder(
  ratingDirection: 'ASC' | 'DESC',
  countDirection: 'ASC' | 'DESC',
  idDirection: 'ASC' | 'DESC',
  nullRank?: 0 | 1,
): (tableAlias: string) => string {
  return (tableAlias) => {
    const nullOrder = nullRank == null
      ? ''
      : `CASE WHEN ${tableAlias}.rating IS NULL THEN ${nullRank} ELSE ${1 - nullRank} END ASC, `;
    return `${nullOrder}${tableAlias}.rating ${ratingDirection}, `
      + `COALESCE(${tableAlias}.rating_count, 0) ${countDirection}, `
      + `${tableAlias}.id ${idDirection}`;
  };
}

const SORT_ORDERS: Record<BookListSort, BookListOrder> = {
  // SQLite orders NULLs last in DESC and first in ASC. The id tie-breaker makes
  // pagination deterministic while reverse pagination remains a true inverse.
  year: {
    forward: columns('year DESC', 'id DESC'),
    reverse: columns('year ASC', 'id ASC'),
  },
  newest: {
    forward: columns('year DESC', 'id DESC'),
    reverse: columns('year ASC', 'id ASC'),
  },
  year_asc: {
    forward: nullableColumnOrder('year', 1, 'ASC'),
    reverse: nullableColumnOrder('year', 0, 'DESC'),
  },
  oldest: {
    forward: nullableColumnOrder('year', 1, 'ASC'),
    reverse: nullableColumnOrder('year', 0, 'DESC'),
  },
  title: {
    forward: columns('title_sort ASC', 'id ASC'),
    reverse: columns('title_sort DESC', 'id DESC'),
  },
  title_desc: {
    forward: columns('title_sort DESC', 'id DESC'),
    reverse: columns('title_sort ASC', 'id ASC'),
  },
  author: {
    forward: columns('author_sort ASC', 'title_sort ASC', 'id ASC'),
    reverse: columns('author_sort DESC', 'title_sort DESC', 'id DESC'),
  },
  author_desc: {
    forward: columns('author_sort DESC', 'title_sort DESC', 'id DESC'),
    reverse: columns('author_sort ASC', 'title_sort ASC', 'id ASC'),
  },
  rating: {
    // Prefer the rating itself, then the statistically stronger value. The ID
    // remains the final deterministic key for cursor pagination.
    forward: ratingOrder('DESC', 'DESC', 'DESC'),
    reverse: ratingOrder('ASC', 'ASC', 'ASC'),
  },
  rating_asc: {
    // Unrated books stay at the end. Vote count remains descending even when
    // the primary rating direction is ascending.
    forward: ratingOrder('ASC', 'DESC', 'ASC', 1),
    reverse: ratingOrder('DESC', 'ASC', 'DESC', 0),
  },
  dateAdded: {
    forward: columns('date_added DESC', 'id DESC'),
    reverse: columns('date_added ASC', 'id ASC'),
  },
  dateAdded_asc: {
    forward: columns('date_added ASC', 'id ASC'),
    reverse: columns('date_added DESC', 'id DESC'),
  },
};

export function isBookListSort(value: string): value is BookListSort {
  return (BOOK_LIST_SORTS as readonly string[]).includes(value);
}

export function normalizeBookListSort(value: string | undefined): BookListSort {
  return value && isBookListSort(value) ? value : 'year';
}

export function getBookListOrder(sortBy: string | undefined): BookListOrder {
  return SORT_ORDERS[normalizeBookListSort(sortBy)];
}
