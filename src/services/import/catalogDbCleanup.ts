import { existsSync } from 'fs';
import { join } from 'path';

interface CatalogDbCleanupParams {
  db: any;
  sourceId: number;
  booksPath: string;
  setStage: (msg: string) => void;
  logStage: (msg: string) => void;
}

function deleteBooksById(db: any, bookIds: number[]): void {
  if (bookIds.length === 0) return;

  const CHUNK = 500;
  db.transaction(() => {
    for (let i = 0; i < bookIds.length; i += CHUNK) {
      const chunk = bookIds.slice(i, i + CHUNK);
      const ph = chunk.map(() => '?').join(',');
      try { db.prepare(`DELETE FROM books_fts WHERE rowid IN (${ph})`).run(...chunk); } catch {}
      db.prepare(`DELETE FROM books WHERE id IN (${ph})`).run(...chunk);
    }
  })();
}

export function cleanupCatalogDbImport(params: CatalogDbCleanupParams): void {
  const { db, sourceId, booksPath, setStage, logStage } = params;

  setStage('Удаление записей без файла...');
  logStage('removing no-file catalog entries...');
  const emptyPath = `catalog_db://${sourceId}/`;
  const emptyRows = db.prepare(`
    SELECT bf.book_id,
      (SELECT COUNT(*) FROM book_files bf2
       WHERE bf2.book_id = bf.book_id AND bf2.file_path != ?) AS other_files
    FROM book_files bf
    WHERE bf.file_path = ? AND bf.source_id = ?
  `).all(emptyPath, emptyPath, sourceId) as { book_id: number; other_files: number }[];

  const bookIdsToDelete = emptyRows.filter(r => r.other_files === 0).map(r => r.book_id);
  const onlyFileEntries = emptyRows.filter(r => r.other_files > 0).map(r => r.book_id);

  deleteBooksById(db, bookIdsToDelete);

  if (onlyFileEntries.length > 0) {
    db.prepare(
      `DELETE FROM book_files WHERE file_path = ? AND source_id = ?`
    ).run(emptyPath, sourceId);
  }

  logStage(`no-file cleanup: ${bookIdsToDelete.length} books deleted, ${onlyFileEntries.length} empty file entries removed`);

  const prefix = `catalog_db://${sourceId}/`;
  const withFilePath = db.prepare(`
    SELECT bf.book_id, bf.file_path,
      (SELECT COUNT(*) FROM book_files bf2
       WHERE bf2.book_id = bf.book_id AND bf2.file_path NOT LIKE ?) AS other_files
    FROM book_files bf
    WHERE bf.source_id = ? AND bf.file_path != ? AND bf.file_path LIKE ?
  `).all(prefix + '%', sourceId, emptyPath, prefix + '%') as {
    book_id: number; file_path: string; other_files: number;
  }[];

  const missingFile = withFilePath.filter(r => {
    const rel = r.file_path.slice(prefix.length);
    return !existsSync(join(booksPath, rel));
  });

  const missingToDelete = missingFile.filter(r => r.other_files === 0).map(r => r.book_id);
  const missingOnlyFile = missingFile.filter(r => r.other_files > 0).map(r => r.file_path);

  deleteBooksById(db, missingToDelete);

  if (missingOnlyFile.length > 0) {
    db.transaction(() => {
      for (const fp of missingOnlyFile) {
        db.prepare(`DELETE FROM book_files WHERE file_path = ? AND source_id = ?`).run(fp, sourceId);
      }
    })();
  }

  logStage(`missing-file cleanup: ${missingToDelete.length} books deleted, ${missingOnlyFile.length} file entries removed`);

  const noFileOrphans = db.prepare(`
    SELECT b.id FROM books b
    WHERE b.primary_source_id = ?
      AND NOT EXISTS (SELECT 1 FROM book_files bf WHERE bf.book_id = b.id)
  `).all(sourceId) as { id: number }[];

  const orphanIds = noFileOrphans.map(r => r.id);
  deleteBooksById(db, orphanIds);
  if (orphanIds.length > 0) {
    logStage(`orphan-book cleanup: ${orphanIds.length} books with no file entries deleted`);
  }
}
