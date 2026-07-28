/**
 * Produce a review-only merge plan for filesystem work-key conflicts.
 *
 * It never writes to the catalogue. A candidate is blocked when cards have
 * conflicting verified ISBNs or volume markers, because sibling-looking
 * filenames can still refer to distinct editions.
 *
 * Usage:
 *   pnpm filesystem:work-merges:plan data/library.db
 *   pnpm filesystem:work-merges:plan data/library.db --json
 */

import Database from 'better-sqlite3';
import { filesystemWorkKeyFromVirtualPath } from '../src/services/import/filesystemWorkKey';
import { normalizeIsbn } from '../src/services/metadata/metadataNormalizer';

interface BookRow {
  id: number;
  title: string;
  author: string | null;
  isbn: string | null;
  language_id: number | null;
  data_quality: number | null;
  date_added: number | null;
  primary_format: string | null;
}

interface CandidateGroup {
  sourceId: number;
  workKey: string;
  bookIds: Set<number>;
  paths: string[];
}

interface MergePlanItem {
  sourceIds: number[];
  workKeys: string[];
  keepBookId: number;
  mergeBookIds: number[];
  blocked: boolean;
  blockers: string[];
  books: Array<Pick<BookRow, 'id' | 'title' | 'author' | 'isbn' | 'language_id' | 'data_quality' | 'primary_format'>>;
}

class UnionFind {
  private readonly parent = new Map<number, number>();

  add(value: number): void {
    if (!this.parent.has(value)) this.parent.set(value, value);
  }

  find(value: number): number {
    this.add(value);
    const parent = this.parent.get(value)!;
    if (parent === value) return value;
    const root = this.find(parent);
    this.parent.set(value, root);
    return root;
  }

  union(left: number, right: number): void {
    const leftRoot = this.find(left);
    const rightRoot = this.find(right);
    if (leftRoot !== rightRoot) this.parent.set(rightRoot, leftRoot);
  }
}

const FORMAT_PRIORITY: Record<string, number> = {
  epub: 60,
  fb2: 55,
  fbz: 55,
  mobi: 40,
  azw: 40,
  azw3: 40,
  pdf: 30,
  djvu: 20,
};

function scoreCanonicalBook(book: BookRow): number {
  const hasIsbn = normalizeIsbn(book.isbn) ? 10_000 : 0;
  const hasAuthor = book.author?.trim() ? 1_000 : 0;
  const quality = Math.max(0, Math.min(100, book.data_quality || 0)) * 10;
  const format = FORMAT_PRIORITY[(book.primary_format || '').toLowerCase()] || 0;
  // Earlier cards win only as a stable final tie-breaker; date is not quality.
  const ageTieBreak = book.date_added ? Math.max(0, 1_000_000_000 - book.date_added) / 1_000_000_000 : 0;
  return hasIsbn + hasAuthor + quality + format + ageTieBreak;
}

function extractVolumeMarker(title: string): string | undefined {
  const match = /(?:^|[\s,.(])(?:т(?:ом)?|часть|ч(?:асть)?|vol(?:ume)?|book)\.?\s*([0-9]+|[ivxlcdm]+)(?:\b|\))/i.exec(title);
  return match?.[1]?.toLowerCase();
}

const args = process.argv.slice(2);
const json = args.includes('--json');
const dbPath = args.find(argument => !argument.startsWith('--')) || 'data/library.db';
const db = new Database(dbPath, { readonly: true, fileMustExist: true });

try {
  const books = new Map<number, BookRow>();
  for (const row of db.prepare(`
    SELECT
      b.id, b.title, b.author, b.isbn, b.language_id, b.data_quality, b.date_added,
      (SELECT lower(bf.format) FROM book_files bf WHERE bf.book_id = b.id AND bf.is_primary = 1 LIMIT 1) AS primary_format
    FROM books b
    WHERE b.deleted_at IS NULL
  `).iterate() as Iterable<BookRow>) {
    books.set(row.id, row);
  }

  const groups = new Map<string, CandidateGroup>();
  for (const row of db.prepare(`
    SELECT bf.source_id, bf.book_id, bf.file_path
    FROM book_files bf
    JOIN books b ON b.id = bf.book_id
    WHERE b.deleted_at IS NULL
  `).iterate() as Iterable<{ source_id: number; book_id: number; file_path: string }>) {
    const workKey = filesystemWorkKeyFromVirtualPath(row.file_path, row.source_id);
    if (!workKey) continue;
    const groupKey = `${row.source_id}\0${workKey}`;
    const group = groups.get(groupKey);
    if (group) {
      group.bookIds.add(row.book_id);
      if (group.paths.length < 4) group.paths.push(row.file_path);
    } else {
      groups.set(groupKey, {
        sourceId: row.source_id,
        workKey,
        bookIds: new Set([row.book_id]),
        paths: [row.file_path],
      });
    }
  }

  // Several source paths may expose the same set of cards (for example a
  // collection directory plus its direct sibling directory). Union them into
  // one connected component so a review plan never asks to merge a card twice.
  const unionFind = new UnionFind();
  const conflictingGroups = [...groups.values()].filter(group => group.bookIds.size > 1);
  for (const group of conflictingGroups) {
    const ids = [...group.bookIds];
    for (const id of ids) unionFind.add(id);
    for (let index = 1; index < ids.length; index++) unionFind.union(ids[0], ids[index]);
  }
  const components = new Map<number, { bookIds: Set<number>; sourceIds: Set<number>; workKeys: Set<string> }>();
  for (const group of conflictingGroups) {
    const root = unionFind.find([...group.bookIds][0]);
    const component = components.get(root) || {
      bookIds: new Set<number>(),
      sourceIds: new Set<number>(),
      workKeys: new Set<string>(),
    };
    for (const id of group.bookIds) component.bookIds.add(id);
    component.sourceIds.add(group.sourceId);
    component.workKeys.add(group.workKey);
    components.set(root, component);
  }

  const plan: MergePlanItem[] = [];
  for (const component of components.values()) {
    const groupBooks = [...component.bookIds]
      .map(id => books.get(id))
      .filter((row): row is BookRow => Boolean(row));
    if (groupBooks.length < 2) continue;

    const isbns = new Set(groupBooks.map(book => normalizeIsbn(book.isbn)).filter(Boolean));
    const volumes = new Set(groupBooks.map(book => extractVolumeMarker(book.title)).filter(Boolean));
    const blockers: string[] = [];
    if (isbns.size > 1) blockers.push(`conflicting ISBNs: ${[...isbns].join(', ')}`);
    if (volumes.size > 1) blockers.push(`conflicting volume markers: ${[...volumes].join(', ')}`);

    const ranked = [...groupBooks].sort((left, right) =>
      scoreCanonicalBook(right) - scoreCanonicalBook(left) || left.id - right.id,
    );
    const keep = ranked[0];
    plan.push({
      sourceIds: [...component.sourceIds].sort((left, right) => left - right),
      workKeys: [...component.workKeys].sort(),
      keepBookId: keep.id,
      mergeBookIds: ranked.slice(1).map(book => book.id),
      blocked: blockers.length > 0,
      blockers,
      books: ranked.map(({ id, title, author, isbn, language_id, data_quality, primary_format }) => ({
        id, title, author, isbn, language_id, data_quality, primary_format,
      })),
    });
  }
  plan.sort((left, right) => Number(left.blocked) - Number(right.blocked)
    || right.mergeBookIds.length - left.mergeBookIds.length
    || left.keepBookId - right.keepBookId);

  if (json) {
    console.log(JSON.stringify({ dbPath, candidates: plan }, null, 2));
  } else {
    const blocked = plan.filter(item => item.blocked);
    const proposed = plan.filter(item => !item.blocked);
    console.log(`[filesystem-work-merges] DB: ${dbPath}`);
    console.log(`[filesystem-work-merges] candidates: ${plan.length}; reviewable: ${proposed.length}; blocked: ${blocked.length}`);
    console.log('[filesystem-work-merges] this is a review plan, not an apply command');
    for (const item of plan.slice(0, 40)) {
      const status = item.blocked ? `BLOCKED (${item.blockers.join('; ')})` : 'review';
      const labels = item.books.map(book => `#${book.id} ${book.primary_format || '?'} ${book.title}`).join(' | ');
      console.log(
        `  ${status}: source=${item.sourceIds.join(',')} keys=${item.workKeys.length} `
        + `keep=#${item.keepBookId} merge=[${item.mergeBookIds.join(',')}] ${labels}`,
      );
    }
  }
} finally {
  db.close();
}
