/**
 * Reconcile the well-known PDF CreationDate failure mode in an existing DB.
 *
 * Only proposes a replacement when a primary PDF stores an implausibly early
 * technical year (1000..1700) and its filename contains a modern publication
 * year (1800..next year). Preview is the default; `--apply` is explicit.
 *
 * Usage:
 *   pnpm metadata:years:reconcile data/library.db
 *   pnpm metadata:years:reconcile data/library.db --apply
 */

import Database from 'better-sqlite3';

function findFilenameYear(path: string): number | undefined {
  const name = path.replace(/\\/g, '/').split('/').pop() || '';
  const matches = name.matchAll(/(?:^|[\s_\-[(])((?:18|19|20)\d{2})(?=$|[\s_\-.)\]])/g);
  let year: number | undefined;
  for (const match of matches) year = Number(match[1]);
  return year;
}

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const dbPath = args.find(argument => !argument.startsWith('--')) || 'data/library.db';
const db = new Database(dbPath, { readonly: !apply, fileMustExist: true });

try {
  const currentYear = new Date().getFullYear();
  const candidates: Array<{ id: number; title: string; storedYear: number; filenameYear: number; filePath: string }> = [];
  for (const row of db.prepare(`
    SELECT b.id, b.title, b.year AS stored_year, bf.file_path
    FROM books b
    JOIN book_files bf ON bf.book_id = b.id AND bf.is_primary = 1
    WHERE b.deleted_at IS NULL
      AND lower(bf.format) = 'pdf'
      AND b.year BETWEEN 1000 AND 1700
  `).iterate() as Iterable<{ id: number; title: string; stored_year: number; file_path: string }>) {
    const filenameYear = findFilenameYear(row.file_path);
    if (!filenameYear || filenameYear < 1800 || filenameYear > currentYear + 1) continue;
    candidates.push({
      id: row.id,
      title: row.title,
      storedYear: row.stored_year,
      filenameYear,
      filePath: row.file_path,
    });
  }

  if (apply && candidates.length > 0) {
    const update = db.prepare(`UPDATE books SET year = ?, updated_at = unixepoch() WHERE id = ?`);
    db.transaction(() => {
      for (const candidate of candidates) update.run(candidate.filenameYear, candidate.id);
    })();
  }

  console.log(`[pdf-publication-years] DB: ${dbPath}`);
  console.log(`[pdf-publication-years] mode: ${apply ? 'apply' : 'preview'}`);
  console.log(`[pdf-publication-years] ${apply ? 'updated' : 'would update'}: ${candidates.length}`);
  for (const candidate of candidates.slice(0, 30)) {
    console.log(`  #${candidate.id}: ${candidate.storedYear} -> ${candidate.filenameYear} | ${candidate.title}`);
  }
} finally {
  db.close();
}
