export interface BookRelationsInput {
  authors?: string[];
  genres?: string[];
  tags?: string[];
}

export function getOrCreateAuthorId(db: any, name: string): number {
  db.prepare(`INSERT OR IGNORE INTO enum_authors (name) VALUES (?)`).run(name);
  return (db.prepare(`SELECT id FROM enum_authors WHERE name = ?`).get(name) as { id: number }).id;
}

export function getOrCreateGenreId(db: any, name: string, groupName?: string | null): number {
  const parentRow = groupName
    ? (db.prepare(`SELECT id FROM enum_genres WHERE name = ?`).get(groupName) as { id: number } | undefined)
    : undefined;
  db.prepare(`
    INSERT INTO enum_genres (name, group_name, parent_id) VALUES (?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET
      group_name = COALESCE(excluded.group_name, group_name),
      parent_id  = COALESCE(parent_id, excluded.parent_id)
  `).run(name, groupName || null, parentRow?.id ?? null);
  return (db.prepare(`SELECT id FROM enum_genres WHERE name = ?`).get(name) as { id: number }).id;
}

export function getOrCreateSeriesId(db: any, name: string): number {
  db.prepare(`INSERT OR IGNORE INTO enum_series (name) VALUES (?)`).run(name);
  return (db.prepare(`SELECT id FROM enum_series WHERE name = ?`).get(name) as { id: number }).id;
}

export function getOrCreateTagId(db: any, name: string): number {
  db.prepare(`INSERT OR IGNORE INTO enum_tags (name) VALUES (?)`).run(name);
  return (db.prepare(`SELECT id FROM enum_tags WHERE name = ?`).get(name) as { id: number }).id;
}

export function getOrCreateLanguageId(db: any, code: string): number {
  db.prepare(`INSERT OR IGNORE INTO enum_languages (code) VALUES (?)`).run(code);
  return (db.prepare(`SELECT id FROM enum_languages WHERE code = ?`).get(code) as { id: number }).id;
}

export function getOrCreatePublisherId(db: any, name: string): number {
  db.prepare(`INSERT OR IGNORE INTO enum_publishers (name) VALUES (?)`).run(name);
  return (db.prepare(`SELECT id FROM enum_publishers WHERE name = ?`).get(name) as { id: number }).id;
}

/** Save authors/genres/tags junction rows for a book. */
export function saveBookRelations(
  db: any,
  bookId: number,
  book: BookRelationsInput,
): void {
  if (book.authors && book.authors.length > 0) {
    const stmt = db.prepare(`INSERT OR IGNORE INTO book_authors (book_id, author_id, position) VALUES (?, ?, ?)`);
    for (let i = 0; i < book.authors.length; i++) {
      if (!book.authors[i]) continue;
      stmt.run(bookId, getOrCreateAuthorId(db, book.authors[i]), i);
    }
  }
  if (book.genres && book.genres.length > 0) {
    const stmt = db.prepare(`INSERT OR IGNORE INTO book_genres (book_id, genre_id) VALUES (?, ?)`);
    for (const g of book.genres) {
      if (!g) continue;
      stmt.run(bookId, getOrCreateGenreId(db, g));
    }
  }
  if (book.tags && book.tags.length > 0) {
    const stmt = db.prepare(`INSERT OR IGNORE INTO book_tags (book_id, tag_id) VALUES (?, ?)`);
    for (const t of book.tags) {
      if (!t) continue;
      stmt.run(bookId, getOrCreateTagId(db, t));
    }
  }
}

/** Delete all junction rows for a book before re-saving them. */
export function clearBookRelations(db: any, bookId: number): void {
  db.prepare(`DELETE FROM book_authors WHERE book_id = ?`).run(bookId);
  db.prepare(`DELETE FROM book_genres WHERE book_id = ?`).run(bookId);
  db.prepare(`DELETE FROM book_tags WHERE book_id = ?`).run(bookId);
}
