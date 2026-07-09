function normalizeLibraryId(libraryId: number | null | undefined): number | null {
  return typeof libraryId === 'number' && Number.isFinite(libraryId) && libraryId > 0
    ? libraryId
    : null;
}

export function mirrorBookLibraryMembership(
  db: any,
  bookId: number,
  libraryId: number | null | undefined,
): void {
  const nextLibraryId = normalizeLibraryId(libraryId);
  if (nextLibraryId == null) {
    db.prepare(`DELETE FROM book_library_memberships WHERE book_id = ?`).run(bookId);
    return;
  }

  db.prepare(`
    INSERT INTO book_library_memberships (book_id, library_id, is_primary, added_at)
    VALUES (?, ?, 1, unixepoch())
    ON CONFLICT(book_id) DO UPDATE SET
      library_id = excluded.library_id,
      is_primary = 1
  `).run(bookId, nextLibraryId);
}

export function assignBookLibrary(
  db: any,
  bookId: number,
  libraryId: number | null | undefined,
): void {
  const nextLibraryId = normalizeLibraryId(libraryId);
  db.prepare(`UPDATE books SET library_id = ?, updated_at = unixepoch() WHERE id = ?`)
    .run(nextLibraryId, bookId);
  mirrorBookLibraryMembership(db, bookId, nextLibraryId);
}

export function getBookLibraryIds(db: any, bookId: number): number[] {
  const book = db.prepare(`SELECT library_id FROM books WHERE id = ?`)
    .get(bookId) as { library_id: number | null } | undefined;
  if (book?.library_id != null) {
    return [book.library_id];
  }

  const legacy = db.prepare(`
    SELECT library_id
    FROM book_library_memberships
    WHERE book_id = ?
    ORDER BY is_primary DESC, added_at ASC, library_id ASC
    LIMIT 1
  `).get(bookId) as { library_id: number } | undefined;

  return legacy ? [legacy.library_id] : [];
}
