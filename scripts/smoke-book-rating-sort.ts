import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
  buildBookListCursorPredicate,
  decodeBookListCursor,
  encodeBookListCursor,
} from '@/services/books/bookListCursor';
import { getBookListOrder } from '@/services/books/bookListSort';
import { findBookListIndex } from '@/libs/databaseIndexCatalog';

interface RatingRow extends Record<string, unknown> {
  id: number;
  rating: number | null;
  rating_count: number | null;
}

const db = new Database(':memory:');
db.exec(`
  CREATE TABLE books (
    id INTEGER PRIMARY KEY,
    rating REAL,
    rating_count INTEGER
  )
`);

const insert = db.prepare('INSERT INTO books (id, rating, rating_count) VALUES (?, ?, ?)');
for (const row of [
  [1, 4.5, 1],
  [2, 4.5, 100],
  [3, 4.5, 10],
  [4, 3, 1_000],
  [5, null, null],
  [6, 4.5, 100],
  [7, 4.5, null],
] as const) {
  insert.run(...row);
}

function orderedRows(sort: 'rating' | 'rating_asc'): RatingRow[] {
  const order = getBookListOrder(sort).forward('b');
  return db.prepare(`SELECT b.* FROM books b ORDER BY ${order}`).all() as RatingRow[];
}

function rowsAfter(sort: 'rating' | 'rating_asc', anchor: RatingRow): RatingRow[] {
  const cursor = decodeBookListCursor(encodeBookListCursor(sort, 'next', anchor));
  const predicate = buildBookListCursorPredicate('b', cursor);
  const order = getBookListOrder(sort).forward('b');
  return db.prepare(`SELECT b.* FROM books b WHERE ${predicate.sql} ORDER BY ${order}`)
    .all(...predicate.params) as RatingRow[];
}

function rowsBefore(sort: 'rating' | 'rating_asc', anchor: RatingRow): RatingRow[] {
  const cursor = decodeBookListCursor(encodeBookListCursor(sort, 'previous', anchor));
  const predicate = buildBookListCursorPredicate('b', cursor);
  const order = getBookListOrder(sort).forward('b');
  return db.prepare(`SELECT b.* FROM books b WHERE ${predicate.sql} ORDER BY ${order}`)
    .all(...predicate.params) as RatingRow[];
}

const descending = orderedRows('rating');
assert.deepEqual(descending.map((row) => row.id), [6, 2, 3, 1, 7, 4, 5]);
assert.deepEqual(rowsAfter('rating', descending[2]).map((row) => row.id), [1, 7, 4, 5]);

const ascending = orderedRows('rating_asc');
assert.deepEqual(ascending.map((row) => row.id), [4, 2, 6, 3, 1, 7, 5]);
assert.deepEqual(rowsAfter('rating_asc', ascending[2]).map((row) => row.id), [3, 1, 7, 5]);
assert.deepEqual(rowsBefore('rating_asc', ascending[3]).map((row) => row.id), [4, 2, 6]);
assert.deepEqual(rowsAfter('rating_asc', ascending[ascending.length - 1]).map((row) => row.id), []);

const ratingIndex = findBookListIndex('idx_books_lib_rating');
assert.ok(ratingIndex?.createSql.includes('COALESCE(rating_count, 0) DESC'));

db.close();
console.log('Book rating sort smoke tests passed');
