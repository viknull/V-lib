import { getDb } from '@/libs/database';
import type { Book } from '@/types';
import { bookFileService } from './bookFileService';

// ─── Text normalization ─────────────────────────────────────────────────────

/** Normalize title for fuzzy matching */
function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[«»""„''‚]/g, '')
    .replace(/[\-–—]/g, ' ')
    .replace(/[.,;:!?()[\]{}<>@#$%^&*+=~/\\|`'"]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Normalize author name for matching */
function normalizeAuthor(name: string): string {
  return name
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[.,;:!?()[\]{}<>@#$%^&*+=~/\\|`'"«»""]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Jaccard similarity for two sets of strings */
function jaccardSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  if (a.length === 0 || b.length === 0) return 0;

  const setA = new Set(a.map(normalizeAuthor));
  const setB = new Set(b.map(normalizeAuthor));

  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }

  return intersection / (setA.size + setB.size - intersection);
}

// ─── Duplicate detection result ─────────────────────────────────────────────

export interface DuplicateCandidate {
  bookId: number;
  title: string;
  author: string | null;
  year: number | null;
  score: number;
  method: 'md5' | 'isbn' | 'exact_title_author' | 'fuzzy';
}

export interface MergeResult {
  keptBookId: number;
  mergedBookId: number;
  fieldsUpdated: string[];
  filesMoved: number;
}

// ─── Service ────────────────────────────────────────────────────────────────

export const deduplicationService = {

  /**
   * Level 1: Exact match — O(1) lookups
   * Check if this book already exists by MD5, ISBN, or external ID
   */
  findExactDuplicate(params: {
    md5?: string;
    isbn?: string;
    flibId?: number;
    libgenId?: number;
    inpxSourceId?: number;
    inpxLibId?: string;
  }): number | null {
    const db = getDb();

    // 1. MD5 file hash
    if (params.md5) {
      const result = db.prepare(`
        SELECT book_id FROM book_files WHERE md5 = ? LIMIT 1
      `).get(params.md5) as { book_id: number } | undefined;
      if (result) return result.book_id;
    }

    // 2. ISBN
    if (params.isbn) {
      const normalized = params.isbn.replace(/[\-\s]/g, '');
      const result = db.prepare(`
        SELECT id FROM books WHERE isbn = ? AND deleted_at IS NULL LIMIT 1
      `).get(normalized) as { id: number } | undefined;
      if (result) return result.id;
    }

    // 3. Flib ID
    if (params.flibId) {
      const result = db.prepare(`
        SELECT book_id FROM book_source_flib WHERE flib_id = ? LIMIT 1
      `).get(params.flibId) as { book_id: number } | undefined;
      if (result) return result.book_id;
    }

    // 4. LibGen ID
    if (params.libgenId) {
      const result = db.prepare(`
        SELECT book_id FROM book_source_libgen WHERE libgen_id = ? LIMIT 1
      `).get(params.libgenId) as { book_id: number } | undefined;
      if (result) return result.book_id;
    }

    // 5. INPX source + lib ID (unique within source)
    if (params.inpxSourceId && params.inpxLibId) {
      const result = db.prepare(`
        SELECT book_id FROM book_source_inpx WHERE source_id = ? AND lib_id = ? LIMIT 1
      `).get(params.inpxSourceId, params.inpxLibId) as { book_id: number } | undefined;
      if (result) return result.book_id;
    }

    return null;
  },

  /**
   * Level 2: Fuzzy match — find candidates by normalized title + year
   * Returns sorted by score descending
   */
  findFuzzyCandidates(
    title: string,
    authors: string[],
    year?: number | null,
    limit = 5,
  ): DuplicateCandidate[] {
    const db = getDb();
    const normTitle = normalizeTitle(title);
    if (!normTitle) return [];

    // Get candidates with same normalized title
    const rows = db.prepare(`
      SELECT b.id, b.title, b.author, b.year
      FROM books b
      WHERE b.deleted_at IS NULL
        AND LOWER(REPLACE(REPLACE(b.title, 'ё', 'е'), '  ', ' ')) = ?
      LIMIT 100
    `).all(normTitle) as { id: number; title: string; author: string | null; year: number | null }[];

    if (rows.length === 0) return [];

    // Score each candidate
    const candidates: DuplicateCandidate[] = [];

    for (const row of rows) {
      // Get authors for this book
      const bookAuthors = (db.prepare(`
        SELECT ea.name FROM book_authors ba
        JOIN enum_authors ea ON ba.author_id = ea.id
        WHERE ba.book_id = ?
      `).all(row.id) as { name: string }[]).map(r => r.name);

      // Title similarity (already exact match on normalized)
      const titleScore = 1.0;

      // Author similarity
      const authorScore = authors.length > 0 || bookAuthors.length > 0
        ? jaccardSimilarity(authors, bookAuthors)
        : 0.5; // both unknown → neutral

      // Year match
      const yearScore = (year && row.year)
        ? (year === row.year ? 1.0 : Math.abs(year - row.year) <= 1 ? 0.5 : 0.0)
        : 0.5; // unknown → neutral

      const score = 0.5 * titleScore + 0.3 * authorScore + 0.2 * yearScore;

      if (score >= 0.7) {
        candidates.push({
          bookId: row.id,
          title: row.title,
          author: row.author,
          year: row.year,
          score,
          method: score >= 0.95 ? 'exact_title_author' : 'fuzzy',
        });
      }
    }

    return candidates.sort((a, b) => b.score - a.score).slice(0, limit);
  },

  /**
   * Combined: try exact first, then fuzzy
   * Returns book ID if duplicate found, null otherwise
   */
  findDuplicate(params: {
    title: string;
    authors: string[];
    year?: number | null;
    md5?: string;
    isbn?: string;
    flibId?: number;
    libgenId?: number;
    inpxSourceId?: number;
    inpxLibId?: string;
    autoMergeThreshold?: number;
  }): { bookId: number; method: string } | null {
    const threshold = params.autoMergeThreshold ?? 0.85;

    // Exact match first
    const exactId = this.findExactDuplicate(params);
    if (exactId) return { bookId: exactId, method: 'exact' };

    // Fuzzy match
    const candidates = this.findFuzzyCandidates(params.title, params.authors, params.year, 1);
    if (candidates.length > 0 && candidates[0].score >= threshold) {
      return { bookId: candidates[0].bookId, method: candidates[0].method };
    }

    return null;
  },

  /**
   * Merge book B into book A (A is kept, B is deleted)
   *
   * Strategy:
   * - For each field: if A is empty and B is filled → take B
   * - If both filled: prefer Russian, then longer, then higher quality
   * - Move all files from B to A
   * - Move all source links from B to A
   */
  mergeBooks(keepId: number, mergeId: number): MergeResult {
    const db = getDb();
    const fieldsUpdated: string[] = [];

    const keep = db.prepare(`SELECT * FROM books WHERE id = ?`).get(keepId) as any;
    const merge = db.prepare(`SELECT * FROM books WHERE id = ?`).get(mergeId) as any;

    if (!keep || !merge) {
      throw new Error(`Book not found: keep=${keepId}, merge=${mergeId}`);
    }

    // Merge scalar fields
    const fieldsToMerge: { col: string; prefer?: 'russian' | 'longer' | 'filled' }[] = [
      { col: 'title', prefer: 'russian' },
      { col: 'author', prefer: 'russian' },
      { col: 'description', prefer: 'longer' },
      { col: 'isbn', prefer: 'filled' },
      { col: 'publisher_id', prefer: 'filled' },
      { col: 'year', prefer: 'filled' },
      { col: 'pages', prefer: 'filled' },
      { col: 'cover_path', prefer: 'filled' },
      { col: 'rating', prefer: 'filled' },
      { col: 'rating_count', prefer: 'filled' },
    ];

    const updates: string[] = [];
    const values: any[] = [];

    for (const field of fieldsToMerge) {
      const keepVal = keep[field.col];
      const mergeVal = merge[field.col];

      if (keepVal != null && keepVal !== '') continue; // A already has value
      if (mergeVal == null || mergeVal === '') continue; // B has nothing

      // A is empty, B has value → take B
      updates.push(`${field.col} = ?`);
      values.push(mergeVal);
      fieldsUpdated.push(field.col);
    }

    // Special merge: prefer Russian title/description if B has Cyrillic and A doesn't
    for (const col of ['title', 'description']) {
      const keepVal = keep[col] as string | null;
      const mergeVal = merge[col] as string | null;
      if (keepVal && mergeVal && !fieldsUpdated.includes(col)) {
        const keepHasCyrillic = /[а-яА-ЯёЁ]/.test(keepVal);
        const mergeHasCyrillic = /[а-яА-ЯёЁ]/.test(mergeVal);
        if (!keepHasCyrillic && mergeHasCyrillic) {
          updates.push(`${col} = ?`);
          values.push(mergeVal);
          fieldsUpdated.push(col);
        }
      }
    }

    // Recalculate data_quality
    const quality = this.calculateDataQuality({
      ...keep,
      ...Object.fromEntries(fieldsUpdated.map((f, i) => [f, values[i]])),
    });
    updates.push('data_quality = ?');
    values.push(quality);

    if (updates.length > 0) {
      values.push(keepId);
      db.prepare(`UPDATE books SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    }

    // Move files from B to A
    const filesMoved = bookFileService.reassignFiles(mergeId, keepId);

    // Move source links from B to A
    for (const table of ['book_source_inpx', 'book_source_flib', 'book_source_libgen', 'book_source_catalog']) {
      try {
        db.prepare(`UPDATE ${table} SET book_id = ? WHERE book_id = ?`).run(keepId, mergeId);
      } catch {
        // Ignore PK conflicts (already linked)
      }
    }

    // Move junction table data
    for (const table of ['book_authors', 'book_genres', 'book_tags', 'books_to_categories']) {
      try {
        db.prepare(`INSERT OR IGNORE INTO ${table} SELECT ?, * FROM (SELECT * FROM ${table} WHERE book_id = ?)`).run(keepId, mergeId);
      } catch {
        // Different schemas, handle individually
      }
    }
    // Properly merge junction tables
    db.prepare(`INSERT OR IGNORE INTO book_authors (book_id, author_id, position)
      SELECT ?, author_id, position FROM book_authors WHERE book_id = ?`).run(keepId, mergeId);
    db.prepare(`INSERT OR IGNORE INTO book_genres (book_id, genre_id)
      SELECT ?, genre_id FROM book_genres WHERE book_id = ?`).run(keepId, mergeId);
    db.prepare(`INSERT OR IGNORE INTO book_tags (book_id, tag_id)
      SELECT ?, tag_id FROM book_tags WHERE book_id = ?`).run(keepId, mergeId);
    db.prepare(`INSERT OR IGNORE INTO books_to_categories (book_id, category_id)
      SELECT ?, category_id FROM books_to_categories WHERE book_id = ?`).run(keepId, mergeId);

    // Soft-delete merged book
    db.prepare(`UPDATE books SET deleted_at = unixepoch() WHERE id = ?`).run(mergeId);

    return { keptBookId: keepId, mergedBookId: mergeId, fieldsUpdated, filesMoved };
  },

  /**
   * Calculate data quality score (0-100) based on field completeness
   */
  calculateDataQuality(book: any): number {
    const fields: { col: string; weight: number }[] = [
      { col: 'title', weight: 15 },
      { col: 'author', weight: 15 },
      { col: 'description', weight: 15 },
      { col: 'year', weight: 10 },
      { col: 'isbn', weight: 10 },
      { col: 'cover_path', weight: 10 },
      { col: 'publisher_id', weight: 5 },
      { col: 'pages', weight: 5 },
      { col: 'language_id', weight: 5 },
      // series_id moved to book_series junction — skip here (would always be null on books row)
      { col: 'rating', weight: 5 },
    ];

    let score = 0;
    for (const f of fields) {
      const val = book[f.col];
      if (val != null && val !== '' && val !== 0) {
        score += f.weight;
      }
    }

    // Bonus for Russian title/description
    if (book.title && /[а-яА-ЯёЁ]/.test(book.title)) score = Math.min(100, score + 2);
    if (book.description && /[а-яА-ЯёЁ]/.test(book.description)) score = Math.min(100, score + 3);

    return Math.min(100, score);
  },

  /**
   * Batch: run fuzzy dedup scan on all books (background task)
   * Returns pairs of potential duplicates for review
   */
  scanForDuplicates(batchSize = 1000): { bookA: number; bookB: number; score: number; method: string }[] {
    const db = getDb();
    const duplicates: { bookA: number; bookB: number; score: number; method: string }[] = [];

    // Find books with same normalized title
    const groups = db.prepare(`
      SELECT LOWER(REPLACE(REPLACE(title, 'ё', 'е'), '  ', ' ')) as norm_title,
             GROUP_CONCAT(id) as ids, COUNT(*) as cnt
      FROM books
      WHERE deleted_at IS NULL
      GROUP BY norm_title
      HAVING cnt > 1
      LIMIT ?
    `).all(batchSize) as { norm_title: string; ids: string; cnt: number }[];

    for (const group of groups) {
      const ids = group.ids.split(',').map(Number);
      if (ids.length < 2) continue;

      // Compare first pair (most common case)
      for (let i = 0; i < ids.length - 1 && i < 3; i++) {
        for (let j = i + 1; j < ids.length && j < 4; j++) {
          const authorsA = (db.prepare(`
            SELECT ea.name FROM book_authors ba JOIN enum_authors ea ON ba.author_id = ea.id WHERE ba.book_id = ?
          `).all(ids[i]) as { name: string }[]).map(r => r.name);
          const authorsB = (db.prepare(`
            SELECT ea.name FROM book_authors ba JOIN enum_authors ea ON ba.author_id = ea.id WHERE ba.book_id = ?
          `).all(ids[j]) as { name: string }[]).map(r => r.name);

          const authorScore = jaccardSimilarity(authorsA, authorsB);
          if (authorScore >= 0.5) {
            duplicates.push({
              bookA: ids[i],
              bookB: ids[j],
              score: 0.5 + 0.3 * authorScore + 0.2,
              method: 'fuzzy_batch',
            });
          }
        }
      }
    }

    return duplicates;
  },
};
