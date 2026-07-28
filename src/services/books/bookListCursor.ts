import { isBookListSort, type BookListSort } from './bookListSort';

type CursorValue = string | number | null;
type SortDirection = 'ASC' | 'DESC';

interface CursorSpec {
  columns: string[];
  directions: SortDirection[];
  nullableFirstColumn?: {
    nulls: 'first' | 'last';
  };
}

export interface BookListCursorPayload {
  version: 1;
  sort: BookListSort;
  direction: 'next' | 'previous';
  values: CursorValue[];
}

export interface BookListCursorPredicate {
  sql: string;
  params: CursorValue[];
}

const CURSOR_SPECS: Record<BookListSort, CursorSpec> = {
  year: { columns: ['year', 'id'], directions: ['DESC', 'DESC'], nullableFirstColumn: { nulls: 'last' } },
  newest: { columns: ['year', 'id'], directions: ['DESC', 'DESC'], nullableFirstColumn: { nulls: 'last' } },
  year_asc: { columns: ['year', 'id'], directions: ['ASC', 'ASC'], nullableFirstColumn: { nulls: 'last' } },
  oldest: { columns: ['year', 'id'], directions: ['ASC', 'ASC'], nullableFirstColumn: { nulls: 'last' } },
  title: { columns: ['title_sort', 'id'], directions: ['ASC', 'ASC'] },
  title_desc: { columns: ['title_sort', 'id'], directions: ['DESC', 'DESC'] },
  author: { columns: ['author_sort', 'title_sort', 'id'], directions: ['ASC', 'ASC', 'ASC'] },
  author_desc: { columns: ['author_sort', 'title_sort', 'id'], directions: ['DESC', 'DESC', 'DESC'] },
  rating: {
    columns: ['rating', 'rating_count', 'id'],
    directions: ['DESC', 'DESC', 'DESC'],
    nullableFirstColumn: { nulls: 'last' },
  },
  rating_asc: {
    columns: ['rating', 'rating_count', 'id'],
    directions: ['ASC', 'DESC', 'ASC'],
    nullableFirstColumn: { nulls: 'last' },
  },
  dateAdded: { columns: ['date_added', 'id'], directions: ['DESC', 'DESC'], nullableFirstColumn: { nulls: 'last' } },
  dateAdded_asc: { columns: ['date_added', 'id'], directions: ['ASC', 'ASC'], nullableFirstColumn: { nulls: 'first' } },
};

function cursorValues(sort: BookListSort, row: Record<string, unknown>): CursorValue[] {
  return CURSOR_SPECS[sort].columns.map((column) => {
    const value = row[column];
    if (column === 'rating_count') return value == null ? 0 : value as number;
    return value == null ? null : value as string | number;
  });
}

function validateCursorValues(sort: BookListSort, values: unknown[]): values is CursorValue[] {
  const spec = CURSOR_SPECS[sort];
  if (values.length !== spec.columns.length) return false;

  return values.every((value, index) => {
    const column = spec.columns[index];
    if (value == null) return index === 0 && spec.nullableFirstColumn != null;
    if (column === 'title_sort' || column === 'author_sort') return typeof value === 'string';
    if (column === 'rating') {
      return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 5;
    }
    if (column === 'rating_count') {
      return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
    }
    return typeof value === 'number' && Number.isSafeInteger(value);
  });
}

export function encodeBookListCursor(
  sort: BookListSort,
  direction: BookListCursorPayload['direction'],
  row: Record<string, unknown>,
): string {
  const payload: BookListCursorPayload = {
    version: 1,
    sort,
    direction,
    values: cursorValues(sort, row),
  };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodeBookListCursor(token: string): BookListCursorPayload {
  if (!token || token.length > 2_048) throw new Error('Invalid book-list cursor');

  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
  } catch {
    throw new Error('Invalid book-list cursor');
  }

  if (!value || typeof value !== 'object') throw new Error('Invalid book-list cursor');
  const payload = value as Partial<BookListCursorPayload>;
  if (
    payload.version !== 1
    || typeof payload.sort !== 'string'
    || !isBookListSort(payload.sort)
    || (payload.direction !== 'next' && payload.direction !== 'previous')
    || !Array.isArray(payload.values)
    || !validateCursorValues(payload.sort, payload.values)
  ) {
    throw new Error('Invalid book-list cursor');
  }

  return payload as BookListCursorPayload;
}

function columnSql(alias: string, column: string): string {
  return column === 'rating_count'
    ? `COALESCE(${alias}.rating_count, 0)`
    : `${alias}.${column}`;
}

function lexicographicPredicate(
  alias: string,
  columns: string[],
  directions: SortDirection[],
  cursorDirection: BookListCursorPayload['direction'],
  values: CursorValue[],
): BookListCursorPredicate {
  if (columns.length !== directions.length || columns.length !== values.length) {
    throw new Error('Invalid book-list cursor shape');
  }

  const terms: string[] = [];
  const params: CursorValue[] = [];
  for (let index = 0; index < columns.length; index += 1) {
    const predicates: string[] = [];
    for (let equalIndex = 0; equalIndex < index; equalIndex += 1) {
      predicates.push(`${columnSql(alias, columns[equalIndex])} = ?`);
      params.push(values[equalIndex]);
    }
    const forwardComparator = directions[index] === 'ASC' ? '>' : '<';
    const comparator = cursorDirection === 'next'
      ? forwardComparator
      : forwardComparator === '>' ? '<' : '>';
    predicates.push(`${columnSql(alias, columns[index])} ${comparator} ?`);
    params.push(values[index]);
    terms.push(`(${predicates.join(' AND ')})`);
  }

  return {
    sql: `(${terms.join(' OR ')})`,
    params,
  };
}

/** Build the strict before/after predicate represented by an opaque cursor. */
export function buildBookListCursorPredicate(
  alias: string,
  cursor: BookListCursorPayload,
): BookListCursorPredicate {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(alias)) throw new Error('Invalid SQL alias');
  const spec = CURSOR_SPECS[cursor.sort];

  if (!spec.nullableFirstColumn) {
    return lexicographicPredicate(alias, spec.columns, spec.directions, cursor.direction, cursor.values);
  }

  const firstColumn = spec.columns[0];
  const firstValue = cursor.values[0];
  const anchorIsNull = firstValue == null;
  const sameGroup = anchorIsNull
    ? lexicographicPredicate(
        alias,
        spec.columns.slice(1),
        spec.directions.slice(1),
        cursor.direction,
        cursor.values.slice(1),
      )
    : lexicographicPredicate(alias, spec.columns, spec.directions, cursor.direction, cursor.values);
  const sameGroupSql = anchorIsNull
    ? `(${alias}.${firstColumn} IS NULL AND ${sameGroup.sql})`
    : sameGroup.sql;
  const nulls = spec.nullableFirstColumn.nulls;

  if (cursor.direction === 'next') {
    if (anchorIsNull && nulls === 'first') {
      return {
        sql: `(${alias}.${firstColumn} IS NOT NULL OR ${sameGroupSql})`,
        params: sameGroup.params,
      };
    }
    if (!anchorIsNull && nulls === 'last') {
      return {
        sql: `(${sameGroupSql} OR ${alias}.${firstColumn} IS NULL)`,
        params: sameGroup.params,
      };
    }
    return { sql: sameGroupSql, params: sameGroup.params };
  }

  if (anchorIsNull && nulls === 'last') {
    return {
      sql: `(${alias}.${firstColumn} IS NOT NULL OR ${sameGroupSql})`,
      params: sameGroup.params,
    };
  }
  if (!anchorIsNull && nulls === 'first') {
    return {
      sql: `(${alias}.${firstColumn} IS NULL OR ${sameGroupSql})`,
      params: sameGroup.params,
    };
  }
  return { sql: sameGroupSql, params: sameGroup.params };
}
