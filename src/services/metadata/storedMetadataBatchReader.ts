import type Database from 'better-sqlite3';
import type { StoredMetadataQualityRow } from './metadataQuality';

export interface StoredMetadataBookRow extends StoredMetadataQualityRow {
  id: number;
  data_quality: number | null;
}

interface StoredAuthorRow {
  book_id: number;
  name: string;
}

export interface StoredMetadataBatch {
  books: StoredMetadataBookRow[];
  authorsByBook: Map<number, string[]>;
}

export function assertStoredMetadataSchema(db: Database.Database): void {
  const columns = new Set(
    (db.prepare('PRAGMA table_info(books)').all() as Array<{ name: string }>).map(column => column.name),
  );
  const requiredColumns = [
    'id', 'title', 'author', 'description', 'year', 'isbn', 'cover_path',
    'publisher_id', 'pages', 'language_id', 'rating', 'data_quality', 'deleted_at',
  ];
  const missingColumns = requiredColumns.filter(column => !columns.has(column));
  if (missingColumns.length > 0) {
    throw new Error(`Database schema is outdated; missing books columns: ${missingColumns.join(', ')}`);
  }

  const tables = new Set(
    (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>)
      .map(table => table.name),
  );
  const missingTables = ['book_authors', 'enum_authors', 'book_series']
    .filter(table => !tables.has(table));
  if (missingTables.length > 0) {
    throw new Error(`Database schema is outdated; missing tables: ${missingTables.join(', ')}`);
  }
}

/** Shared bounded reader for metadata maintenance jobs. */
export function createStoredMetadataBatchReader(
  db: Database.Database,
  includeDeleted = false,
): (afterBookId: number, limit: number) => StoredMetadataBatch {
  const readBooks = db.prepare(`
    SELECT
      b.id, b.title, b.author, b.description, b.year, b.isbn, b.cover_path,
      b.publisher_id, b.pages, b.language_id, b.rating, b.data_quality,
      EXISTS(SELECT 1 FROM book_series bs WHERE bs.book_id = b.id) AS has_series
    FROM books b
    WHERE b.id > ?
      AND (? = 1 OR b.deleted_at IS NULL)
    ORDER BY b.id
    LIMIT ?
  `);
  const readAuthors = db.prepare(`
    SELECT ba.book_id, ea.name
    FROM book_authors ba
    JOIN enum_authors ea ON ea.id = ba.author_id
    JOIN books b ON b.id = ba.book_id
    WHERE ba.book_id > ? AND ba.book_id <= ?
      AND (? = 1 OR b.deleted_at IS NULL)
    ORDER BY ba.book_id, ba.position, ea.id
  `);
  const includeDeletedParam = includeDeleted ? 1 : 0;

  return (afterBookId, limit) => {
    const books = readBooks.all(afterBookId, includeDeletedParam, limit) as StoredMetadataBookRow[];
    const authorsByBook = new Map<number, string[]>();
    if (books.length === 0) return { books, authorsByBook };

    const upperBookId = books[books.length - 1].id;
    const authors = readAuthors.all(afterBookId, upperBookId, includeDeletedParam) as StoredAuthorRow[];
    for (const author of authors) {
      const names = authorsByBook.get(author.book_id);
      if (names) names.push(author.name);
      else authorsByBook.set(author.book_id, [author.name]);
    }
    return { books, authorsByBook };
  };
}
