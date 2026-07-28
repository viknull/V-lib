import { createHash } from 'crypto';
import { getDb } from '@/libs/database';
import { filesystemWorkKeyFromVirtualPath } from '@/services/import/filesystemWorkKey';
import { isSafeTitleForDedup, normText } from '@/services/import/dedupKeyNormalizer';
import { canonicalIsbnKey } from '@/services/metadata/metadataNormalizer';
import { deduplicationService, type MergeResult } from '@/services/deduplicationService';
import type {
  DuplicateReviewBook,
  DuplicateReviewCandidate,
  DuplicateReviewEvidence,
  DuplicateReviewIdentity,
  DuplicateReviewKind,
  DuplicateReviewListResult,
  DuplicateReviewObservation,
  DuplicateReviewStats,
  DuplicateReviewStatus,
} from '@/types/duplicateReview';

type QueueStatus = Extract<DuplicateReviewStatus, 'auto_ready' | 'review' | 'blocked'>;

interface BookRow {
  id: number;
  title: string;
  author: string | null;
  isbn: string | null;
  year: number | null;
  language_id: number | null;
  language: string | null;
  data_quality: number | null;
  date_added: number | null;
  updated_at: number | null;
  primary_format: string | null;
}

interface SourceRow {
  id: number;
  name: string;
}

interface GroupFile {
  sourceId: number;
  sourceName: string | null;
  format: string;
  path: string;
}

interface CandidateGroup {
  kind: 'filesystem_work' | 'physical_file' | 'md5' | 'isbn' | 'title_author';
  sourceId: number;
  sourceName: string | null;
  workKey: string;
  bookIds: Set<number>;
}

interface CandidateComponent {
  bookIds: Set<number>;
  groups: CandidateGroup[];
}

interface PlannedCandidate {
  key: string;
  kind: DuplicateReviewKind;
  status: QueueStatus;
  recommendedKeepId: number;
  bookIds: number[];
  sourceIds: number[];
  workKeys: string[];
  inputHash: string;
  evidence: DuplicateReviewEvidence;
  blockers: string[];
  confidence: number;
  books: DuplicateReviewBook[];
}

interface CandidateDraft {
  ranked: BookRow[];
  blockers: string[];
  identities: DuplicateReviewIdentity[];
  classification: ReturnType<typeof candidateStatus>;
  groups: DuplicateReviewEvidence['groups'];
  key: string;
  kind: DuplicateReviewKind;
}

interface CandidateDbRow {
  id: number;
  candidate_key: string;
  kind: DuplicateReviewKind;
  status: DuplicateReviewStatus;
  recommended_keep_id: number | null;
  book_ids: string;
  source_ids: string;
  work_keys: string;
  input_hash: string;
  evidence: string;
  blockers: string;
  confidence: number;
  decision_note: string | null;
  reviewed_at: number | null;
  created_at: number;
  updated_at: number;
  last_seen_at: number;
}

const FORMAT_PRIORITY: Record<string, number> = {
  epub: 60, fb2: 55, fbz: 55, mobi: 40, azw: 40, azw3: 40, pdf: 30, djvu: 20,
};
const MD5_PATTERN = /^[a-f0-9]{32}$/;

const OPEN_STATUSES: DuplicateReviewStatus[] = ['auto_ready', 'review', 'blocked'];
const SQLITE_IN_BATCH_SIZE = 800;

export interface DuplicateReviewAutoApplyProgress {
  phase: 'applying';
  total: number;
  completed: number;
  applied: number;
  failed: number;
}

/** Scope for a background duplicate-review merge job. */
type AutoApplyScope = 'safe' | 'confident';

/** Service-level error kept independent from Next.js/auth modules for CLI use. */
export class DuplicateReviewError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

function autoApplyLimit(limit: number | undefined): number | undefined {
  if (limit == null) return undefined;
  return Math.max(1, Math.min(500, Math.floor(limit)));
}

function selectCandidatesForAutoApply(db: any, scope: AutoApplyScope, limit?: number): CandidateDbRow[] {
  const boundedLimit = autoApplyLimit(limit);
  const sql = scope === 'safe'
    ? `
      SELECT * FROM duplicate_review_candidates
      INDEXED BY idx_drc_auto_ready_priority
      WHERE status = 'auto_ready'
      ORDER BY confidence DESC, id ASC
      ${boundedLimit == null ? '' : 'LIMIT ?'}
    `
    : `
      SELECT * FROM duplicate_review_candidates
      INDEXED BY idx_drc_confident_priority
      WHERE status IN ('auto_ready', 'review')
        AND confidence > 90
      ORDER BY CASE status WHEN 'auto_ready' THEN 0 WHEN 'review' THEN 1 ELSE 3 END,
        confidence DESC, updated_at DESC, id DESC
      ${boundedLimit == null ? '' : 'LIMIT ?'}
    `;
  return boundedLimit == null
    ? db.prepare(sql).all() as CandidateDbRow[]
    : db.prepare(sql).all(boundedLimit) as CandidateDbRow[];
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

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

function extractVolumeMarker(title: string): string | undefined {
  const match = /(?:^|[\s,.(])(?:т(?:ом)?|часть|ч(?:асть)?|vol(?:ume)?|book)\.?\s*([0-9]+|[ivxlcdm]+)(?:\b|\))/i.exec(title);
  return match?.[1]?.toLowerCase();
}

function scoreCanonicalBook(book: BookRow): number {
  const hasIsbn = canonicalIsbnKey(book.isbn) ? 10_000 : 0;
  const hasAuthor = book.author?.trim() ? 1_000 : 0;
  const quality = Math.max(0, Math.min(100, book.data_quality || 0)) * 10;
  const format = FORMAT_PRIORITY[(book.primary_format || '').toLowerCase()] || 0;
  const ageTieBreak = book.date_added ? Math.max(0, 1_000_000_000 - book.date_added) / 1_000_000_000 : 0;
  return hasIsbn + hasAuthor + quality + format + ageTieBreak;
}

function makeCandidateKey(groups: CandidateGroup[]): string {
  const workGroups = groups
    .filter(group => group.kind === 'filesystem_work')
    .map(group => [group.sourceId, group.workKey])
    .sort((left, right) => `${left[0]}\0${left[1]}`.localeCompare(`${right[0]}\0${right[1]}`));
  const identities = groups
    .filter(group => group.kind !== 'filesystem_work')
    .map(group => [group.kind, group.workKey])
    .sort((left, right) => `${left[0]}\0${left[1]}`.localeCompare(`${right[0]}\0${right[1]}`));

  // Preserve prior keys for filesystem-only candidates: a rejected manual
  // decision must keep suppressing the same path-based conflict.
  if (identities.length === 0) return `filesystem-work:${hash(workGroups)}`;
  if (identities.every(([kind]) => kind === 'title_author')) {
    return `bibliographic:${hash(identities)}`;
  }
  return `strong-identity:${hash({ workGroups, identities })}`;
}

function candidateStatus(
  books: BookRow[],
  blockers: string[],
  hasExactPhysicalFile: boolean,
  hasExactContentHash: boolean,
): { status: QueueStatus; confidence: number; automaticReason: DuplicateReviewEvidence['automaticReason']; titleMismatch: boolean; authorMismatch: boolean } {
  const titleKeys = new Set(books.map(book => normText(book.title)).filter(Boolean));
  const authorKeys = new Set(books.map(book => normText(book.author || '')).filter(Boolean));
  const isbns = new Set(books.map(book => canonicalIsbnKey(book.isbn)).filter(Boolean));
  const titleMismatch = titleKeys.size > 1;
  const authorMismatch = authorKeys.size > 1;
  const sameIsbn = isbns.size === 1 && books.every(book => canonicalIsbnKey(book.isbn) !== undefined);
  const sameTitleAuthor = titleKeys.size === 1 && authorKeys.size === 1 && books.every(book => Boolean(book.author?.trim()));

  if (blockers.length > 0) {
    return { status: 'blocked', confidence: 0, automaticReason: null, titleMismatch, authorMismatch };
  }
  if (hasExactPhysicalFile) {
    // The file identity is conclusive, but catalog rows pointing to one file
    // can disagree about the bibliographic work.  Keep those cards in the
    // compact review queue instead of silently selecting a scalar winner.
    if (titleMismatch || authorMismatch) {
      return { status: 'review', confidence: 100, automaticReason: null, titleMismatch, authorMismatch };
    }
    return { status: 'auto_ready', confidence: 100, automaticReason: 'same_physical_file', titleMismatch, authorMismatch };
  }
  if (hasExactContentHash) {
    return { status: 'auto_ready', confidence: 100, automaticReason: 'same_content_hash', titleMismatch, authorMismatch };
  }
  if (sameIsbn) {
    return { status: 'auto_ready', confidence: 99, automaticReason: 'same_isbn', titleMismatch, authorMismatch };
  }
  if (sameTitleAuthor) {
    return { status: 'auto_ready', confidence: 96, automaticReason: 'same_title_author', titleMismatch, authorMismatch };
  }
  return { status: 'review', confidence: titleMismatch || authorMismatch ? 55 : 70, automaticReason: null, titleMismatch, authorMismatch };
}

/**
 * Title+author is useful for finding missed cross-format duplicates, but is
 * never enough to merge independently: reprints and translations frequently
 * share it.  Strictly cap it at 90 so "apply all >90%" remains safe.
 */
function bibliographicCandidateStatus(
  books: BookRow[],
  blockers: string[],
): ReturnType<typeof candidateStatus> {
  const base = candidateStatus(books, blockers, false, false);
  if (base.status === 'blocked') return base;
  const hasSharedKnownYear = books.every(book => book.year != null)
    && new Set(books.map(book => book.year)).size === 1;
  return {
    ...base,
    status: 'review',
    confidence: hasSharedKnownYear ? 90 : 82,
    automaticReason: null,
  };
}

function candidateFromRow(row: CandidateDbRow): DuplicateReviewCandidate {
  const stored = parseJson<DuplicateReviewEvidence & { books?: DuplicateReviewBook[] }>(row.evidence, {
    groups: [], identities: [], titleMismatch: false, authorMismatch: false, automaticReason: null,
  });
  const evidence: DuplicateReviewEvidence = {
    groups: stored.groups || [],
    identities: stored.identities || [],
    titleMismatch: stored.titleMismatch === true,
    authorMismatch: stored.authorMismatch === true,
    automaticReason: stored.automaticReason || null,
  };
  return {
    id: row.id,
    key: row.candidate_key,
    kind: row.kind,
    status: row.status,
    recommendedKeepId: row.recommended_keep_id ?? 0,
    bookIds: parseJson<number[]>(row.book_ids, []),
    sourceIds: parseJson<number[]>(row.source_ids, []),
    workKeys: parseJson<string[]>(row.work_keys, []),
    inputHash: row.input_hash,
    evidence,
    blockers: parseJson<string[]>(row.blockers, []),
    confidence: row.confidence,
    decisionNote: row.decision_note,
    reviewedAt: row.reviewed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastSeenAt: row.last_seen_at,
    books: stored.books || [],
  };
}

function initialStats(): DuplicateReviewStats {
  return { autoReady: 0, review: 0, blocked: 0, rejected: 0, applied: 0, stale: 0 };
}

function readStats(db: any): DuplicateReviewStats {
  const stats = initialStats();
  const rows = db.prepare(`
    SELECT status, COUNT(*) AS count FROM duplicate_review_candidates GROUP BY status
  `).all() as { status: DuplicateReviewStatus; count: number }[];
  for (const row of rows) {
    if (row.status === 'auto_ready') stats.autoReady = row.count;
    else if (row.status === 'review') stats.review = row.count;
    else if (row.status === 'blocked') stats.blocked = row.count;
    else if (row.status === 'rejected') stats.rejected = row.count;
    else if (row.status === 'applied') stats.applied = row.count;
    else if (row.status === 'stale') stats.stale = row.count;
  }
  return stats;
}

function selectBookRows(db: any, bookIds: number[]): Map<number, BookRow> {
  const books = new Map<number, BookRow>();
  for (const batch of bookIdBatches(bookIds)) {
    const placeholders = batch.map(() => '?').join(', ');
    const rows = db.prepare(`
      SELECT
        b.id, b.title, b.author, b.isbn, b.year, b.language_id, l.code AS language,
        b.data_quality, b.date_added, b.updated_at,
        (SELECT lower(bf.format) FROM book_files bf WHERE bf.book_id = b.id AND bf.is_primary = 1 LIMIT 1) AS primary_format
      FROM books b
      LEFT JOIN enum_languages l ON l.id = b.language_id
      WHERE b.deleted_at IS NULL AND b.id IN (${placeholders})
    `).all(...batch) as BookRow[];
    for (const row of rows) books.set(row.id, row);
  }
  return books;
}

function buildComponents(db: any): { components: CandidateComponent[]; books: Map<number, BookRow> } {
  const sourceNames = new Map<number, string>();
  for (const source of db.prepare(`SELECT id, name FROM sources`).all() as SourceRow[]) {
    sourceNames.set(source.id, source.name);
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
    let group = groups.get(groupKey);
    if (!group) {
      group = {
        kind: 'filesystem_work',
        sourceId: row.source_id,
        sourceName: sourceNames.get(row.source_id) || null,
        workKey,
        bookIds: new Set<number>(),
      };
      groups.set(groupKey, group);
    }
    group.bookIds.add(row.book_id);
  }

  const md5Books = new Map<string, Set<number>>();
  for (const row of db.prepare(`
    WITH duplicate_md5 AS (
      SELECT lower(bf.md5) AS md5
      FROM book_files bf
      JOIN books b ON b.id = bf.book_id
      WHERE b.deleted_at IS NULL
        AND bf.md5 IS NOT NULL
        AND length(trim(bf.md5)) = 32
      GROUP BY lower(bf.md5)
      HAVING COUNT(DISTINCT bf.book_id) > 1
    )
    SELECT duplicate_md5.md5, bf.book_id
    FROM duplicate_md5
    JOIN book_files bf ON lower(bf.md5) = duplicate_md5.md5
    JOIN books b ON b.id = bf.book_id
    WHERE b.deleted_at IS NULL
  `).iterate() as Iterable<{ md5: string; book_id: number }>) {
    if (!MD5_PATTERN.test(row.md5)) continue;
    const ids = md5Books.get(row.md5) || new Set<number>();
    ids.add(row.book_id);
    md5Books.set(row.md5, ids);
  }

  const isbnBooks = new Map<string, Set<number>>();
  for (const book of db.prepare(`
    SELECT id, isbn FROM books
    WHERE deleted_at IS NULL AND isbn IS NOT NULL
  `).iterate() as Iterable<Pick<BookRow, 'id' | 'isbn'>>) {
    const isbn = canonicalIsbnKey(book.isbn);
    if (!isbn) continue;
    const ids = isbnBooks.get(isbn) || new Set<number>();
    ids.add(book.id);
    isbnBooks.set(isbn, ids);
  }

  const physicalFileBooks = new Map<string, Set<number>>();
  for (const row of db.prepare(`
    WITH duplicate_files AS (
      SELECT i.storage_key, i.relative_path_key
      FROM book_file_identities i
      JOIN books b ON b.id = i.book_id
      WHERE b.deleted_at IS NULL
      GROUP BY i.storage_key, i.relative_path_key
      HAVING COUNT(DISTINCT i.book_id) > 1
    )
    SELECT i.storage_key, i.relative_path_key, i.book_id
    FROM duplicate_files files
    JOIN book_file_identities i
      ON i.storage_key = files.storage_key
      AND i.relative_path_key = files.relative_path_key
    JOIN books b ON b.id = i.book_id
    WHERE b.deleted_at IS NULL
  `).iterate() as Iterable<{ storage_key: string; relative_path_key: string; book_id: number }>) {
    const key = `${row.storage_key}\0${row.relative_path_key}`;
    const ids = physicalFileBooks.get(key) || new Set<number>();
    ids.add(row.book_id);
    physicalFileBooks.set(key, ids);
  }

  const identityGroups: CandidateGroup[] = [];
  for (const [workKey, bookIds] of physicalFileBooks) {
    if (bookIds.size < 2) continue;
    identityGroups.push({
      kind: 'physical_file', sourceId: 0, sourceName: null, workKey,
      bookIds,
    });
  }
  for (const [md5, bookIds] of md5Books) {
    if (bookIds.size < 2) continue;
    identityGroups.push({
      kind: 'md5', sourceId: 0, sourceName: null, workKey: md5,
      bookIds,
    });
  }
  for (const [isbn, bookIds] of isbnBooks) {
    if (bookIds.size < 2) continue;
    identityGroups.push({
      kind: 'isbn', sourceId: 0, sourceName: null, workKey: isbn,
      bookIds,
    });
  }

  const conflictingGroups = [
    ...groups.values().filter(group => group.bookIds.size > 1),
    ...identityGroups,
  ];
  const unionFind = new UnionFind();
  for (const group of conflictingGroups) {
    const ids = [...group.bookIds];
    for (const id of ids) unionFind.add(id);
    for (let index = 1; index < ids.length; index++) unionFind.union(ids[0], ids[index]);
  }

  const components = new Map<number, CandidateComponent>();
  for (const group of conflictingGroups) {
    const root = unionFind.find([...group.bookIds][0]);
    let component = components.get(root);
    if (!component) {
      component = { bookIds: new Set<number>(), groups: [] };
      components.set(root, component);
    }
    group.bookIds.forEach(id => component.bookIds.add(id));
    component.groups.push(group);
  }

  // A separate, deliberately conservative manual-review stream catches
  // bibliographic twins that do not share a file, MD5 or ISBN.  The query
  // only materializes repeated sort keys, so a million-book catalogue is not
  // copied to JavaScript during queue refresh.
  const strongBookIds = new Set([...components.values()].flatMap(component => [...component.bookIds]));
  const bibliographicGroups = new Map<string, CandidateGroup>();
  for (const row of db.prepare(`
    WITH repeated_identity AS (
      SELECT author_sort, title_sort
      FROM books
      WHERE deleted_at IS NULL
        AND author_sort <> ''
        AND title_sort <> ''
      GROUP BY author_sort, title_sort
      HAVING COUNT(*) BETWEEN 2 AND 8
    )
    SELECT b.id, b.title, b.author, b.year, b.isbn
    FROM books b
    JOIN repeated_identity repeated
      ON repeated.author_sort = b.author_sort
      AND repeated.title_sort = b.title_sort
    WHERE b.deleted_at IS NULL
  `).iterate() as Iterable<BookRow>) {
    if (strongBookIds.has(row.id) || !row.author?.trim() || !isSafeTitleForDedup(row.title)) continue;
    const titleKey = normText(row.title);
    const authorKey = normText(row.author);
    if (titleKey.length <= 1 || !authorKey) continue;
    const workKey = `${titleKey}\0${authorKey}`;
    let group = bibliographicGroups.get(workKey);
    if (!group) {
      group = {
        kind: 'title_author', sourceId: 0, sourceName: null, workKey, bookIds: new Set<number>(),
      };
      bibliographicGroups.set(workKey, group);
    }
    group.bookIds.add(row.id);
  }
  const bibliographicBookRows = selectBookRows(
    db,
    [...new Set([...bibliographicGroups.values()].flatMap(group => [...group.bookIds]))],
  );
  for (const group of bibliographicGroups.values()) {
    if (group.bookIds.size < 2) continue;
    const groupRows = [...group.bookIds]
      .map(id => bibliographicBookRows.get(id))
      .filter((book): book is BookRow => Boolean(book));
    const isbns = new Set(groupRows.map(book => canonicalIsbnKey(book.isbn)).filter(Boolean));
    const years = new Set(groupRows.map(book => book.year).filter((year): year is number => year != null));
    const volumes = new Set(groupRows.map(book => extractVolumeMarker(book.title)).filter(Boolean));
    // Different verified publications, editions or volumes are not duplicate
    // candidates. They remain separate without creating review noise.
    if (isbns.size > 1 || years.size > 1 || volumes.size > 1) continue;
    components.set(-Math.min(...group.bookIds), { bookIds: group.bookIds, groups: [group] });
  }

  const candidateBookIds = [...new Set([...components.values()].flatMap(component => [...component.bookIds]))];
  const books = selectBookRows(db, candidateBookIds);
  return { components: [...components.values()], books };
}

function bookIdBatches(bookIds: number[]): number[][] {
  const batches: number[][] = [];
  for (let offset = 0; offset < bookIds.length; offset += SQLITE_IN_BATCH_SIZE) {
    batches.push(bookIds.slice(offset, offset + SQLITE_IN_BATCH_SIZE));
  }
  return batches;
}

function filesForBooks(db: any, bookIds: number[]): Map<number, GroupFile[]> {
  const filesByBook = new Map<number, GroupFile[]>();
  if (bookIds.length === 0) return filesByBook;
  for (const batch of bookIdBatches(bookIds)) {
    const placeholders = batch.map(() => '?').join(', ');
    const rows = db.prepare(`
      SELECT bf.book_id, bf.source_id, lower(bf.format) AS format, bf.file_path, s.name AS source_name
      FROM book_files bf
      LEFT JOIN sources s ON s.id = bf.source_id
      WHERE bf.book_id IN (${placeholders})
      ORDER BY bf.book_id, bf.is_primary DESC, bf.id ASC
    `).all(...batch) as Array<{
      book_id: number; source_id: number; format: string; file_path: string; source_name: string | null;
    }>;
    for (const row of rows) {
      const files = filesByBook.get(row.book_id) || [];
      if (files.length < 18) {
        files.push({
          sourceId: row.source_id,
          sourceName: row.source_name,
          format: row.format,
          path: row.file_path,
        });
      }
      filesByBook.set(row.book_id, files);
    }
  }
  return filesByBook;
}

function observationsForBooks(db: any, bookIds: number[]): Map<number, DuplicateReviewObservation[]> {
  const observations = new Map<number, DuplicateReviewObservation[]>();
  if (bookIds.length === 0) return observations;
  for (const batch of bookIdBatches(bookIds)) {
    const placeholders = batch.map(() => '?').join(', ');
    const rows = db.prepare(`
      SELECT book_id, extractor, file_path, observed_title, observed_authors,
        observed_year, technical_date, observed_isbn, observed_language,
        observed_publisher, observed_at
      FROM book_file_metadata
      WHERE book_id IN (${placeholders})
      ORDER BY book_id, observed_at DESC, file_path ASC
    `).all(...batch) as Array<{
      book_id: number; extractor: string; file_path: string; observed_title: string | null;
      observed_authors: string | null; observed_year: number | null; technical_date: string | null;
      observed_isbn: string | null; observed_language: string | null; observed_publisher: string | null; observed_at: number;
    }>;
    for (const row of rows) {
      const items = observations.get(row.book_id) || [];
      if (items.length < 12) {
        items.push({
          extractor: row.extractor, path: row.file_path, title: row.observed_title,
          authors: row.observed_authors, year: row.observed_year, technicalDate: row.technical_date,
          isbn: row.observed_isbn, language: row.observed_language, publisher: row.observed_publisher,
          observedAt: row.observed_at,
        });
      }
      observations.set(row.book_id, items);
    }
  }
  return observations;
}

function planCandidates(db: any): PlannedCandidate[] {
  const { components, books: booksById } = buildComponents(db);
  const drafts: CandidateDraft[] = [];

  for (const component of components) {
    const bookRows = [...component.bookIds]
      .map(id => booksById.get(id))
      .filter((book): book is BookRow => Boolean(book));
    if (bookRows.length < 2) continue;

    const isbns = new Set(bookRows.map(book => canonicalIsbnKey(book.isbn)).filter(Boolean));
    const volumes = new Set(bookRows.map(book => extractVolumeMarker(book.title)).filter(Boolean));
    const blockers: string[] = [];
    if (isbns.size > 1) blockers.push(`Разные подтверждённые ISBN: ${[...isbns].join(', ')}`);
    if (volumes.size > 1) blockers.push(`Разные номера томов: ${[...volumes].join(', ')}`);

    const ranked = [...bookRows].sort((left, right) =>
      scoreCanonicalBook(right) - scoreCanonicalBook(left) || left.id - right.id,
    );
    const identities: DuplicateReviewIdentity[] = component.groups
      .filter((group): group is CandidateGroup & { kind: 'physical_file' | 'md5' | 'isbn' | 'title_author' } => group.kind !== 'filesystem_work')
      .map(group => ({ type: group.kind, value: group.workKey }))
      .sort((left, right) => left.type.localeCompare(right.type) || left.value.localeCompare(right.value));
    const hasBibliographicEvidence = identities.some(identity => identity.type === 'title_author');
    const classification = hasBibliographicEvidence
      ? bibliographicCandidateStatus(ranked, blockers)
      : candidateStatus(
        ranked,
        blockers,
        identities.some(identity => identity.type === 'physical_file'),
        identities.some(identity => identity.type === 'md5'),
      );
    const groups = component.groups
      .filter(group => group.kind === 'filesystem_work')
      .map(group => ({ sourceId: group.sourceId, sourceName: group.sourceName, workKey: group.workKey }))
      .sort((left, right) => left.sourceId - right.sourceId || left.workKey.localeCompare(right.workKey));
    const key = makeCandidateKey(component.groups);
    const hasFilesystemEvidence = groups.length > 0;
    const hasIdentityEvidence = identities.length > 0;
    const kind: DuplicateReviewKind = hasBibliographicEvidence
      ? 'bibliographic_match'
      : hasFilesystemEvidence && hasIdentityEvidence
        ? 'mixed_identity_conflict'
        : hasIdentityEvidence
          ? 'exact_identity_conflict'
          : 'filesystem_work_conflict';
    drafts.push({ ranked, blockers, identities, classification, groups, key, kind });
  }

  const candidateBookIds = [...new Set(drafts.flatMap(draft => draft.ranked.map(book => book.id)))];
  const observations = observationsForBooks(db, candidateBookIds);
  const filesByBook = filesForBooks(db, candidateBookIds);
  const plans = drafts.map((draft): PlannedCandidate => {
    const candidateBooks: DuplicateReviewBook[] = draft.ranked.map(book => ({
      id: book.id,
      title: book.title,
      author: book.author,
      isbn: book.isbn,
      year: book.year,
      languageId: book.language_id,
      language: book.language,
      dataQuality: book.data_quality,
      primaryFormat: book.primary_format,
      updatedAt: book.updated_at,
      files: filesByBook.get(book.id) || [],
      observations: observations.get(book.id) || [],
    }));
    const sourceIds = [...new Set(draft.ranked.flatMap(book =>
      (filesByBook.get(book.id) || []).map(file => file.sourceId),
    ))].sort((left, right) => left - right);
    const evidence: DuplicateReviewEvidence = {
      groups: draft.groups,
      identities: draft.identities,
      titleMismatch: draft.classification.titleMismatch,
      authorMismatch: draft.classification.authorMismatch,
      automaticReason: draft.classification.automaticReason,
    };
    return {
      key: draft.key,
      kind: draft.kind,
      status: draft.classification.status,
      recommendedKeepId: draft.ranked[0].id,
      bookIds: draft.ranked.map(book => book.id),
      sourceIds,
      workKeys: draft.groups.map(group => group.workKey),
      inputHash: hash({
        books: candidateBooks,
        groups: draft.groups,
        identities: draft.identities,
        blockers: draft.blockers,
        classification: draft.classification,
        recommendedKeepId: draft.ranked[0].id,
      }),
      evidence,
      blockers: draft.blockers,
      confidence: draft.classification.confidence,
      books: candidateBooks,
    };
  });
  return plans.sort((left, right) =>
    Number(left.status === 'blocked') - Number(right.status === 'blocked')
    || Number(left.status === 'review') - Number(right.status === 'review')
    || right.bookIds.length - left.bookIds.length
    || left.recommendedKeepId - right.recommendedKeepId,
  );
}

interface QueueRefreshStatements {
  findCandidate: { get: (key: string) => Pick<CandidateDbRow, 'id' | 'status' | 'input_hash'> | undefined };
  updateChanged: { run: (...params: unknown[]) => unknown };
  reopenUnchanged: { run: (...params: unknown[]) => unknown };
  insertCandidate: { run: (...params: unknown[]) => unknown };
}

function upsertPlannedCandidate(
  statements: QueueRefreshStatements,
  plan: PlannedCandidate,
  now: number,
): void {
  const existing = statements.findCandidate.get(plan.key);
  const isUnchangedRejection = existing?.status === 'rejected' && existing.input_hash === plan.inputHash;
  const status = isUnchangedRejection ? 'rejected' : plan.status;

  // A repeated scan of unchanged source data must not rewrite the large JSON
  // snapshot or touch the WAL. A temporary seen-key table still lets refresh
  // stale candidates that disappeared from the source.
  if (existing && existing.input_hash === plan.inputHash) {
    if (existing.status !== status) statements.reopenUnchanged.run(status, now, existing.id);
    return;
  }

  const evidence = JSON.stringify({ ...plan.evidence, books: plan.books });
  if (existing) {
    statements.updateChanged.run(
      status, plan.recommendedKeepId, JSON.stringify(plan.bookIds), JSON.stringify(plan.sourceIds), JSON.stringify(plan.workKeys),
      plan.inputHash, evidence, JSON.stringify(plan.blockers), plan.confidence, now, now, existing.id,
    );
    return;
  }
  statements.insertCandidate.run(
    plan.key, plan.kind, status, plan.recommendedKeepId, JSON.stringify(plan.bookIds),
    JSON.stringify(plan.sourceIds), JSON.stringify(plan.workKeys), plan.inputHash, evidence,
    JSON.stringify(plan.blockers), plan.confidence, now, now, now,
  );
}

function requireOpenCandidate(db: any, candidateId: number): CandidateDbRow {
  const row = db.prepare(`SELECT * FROM duplicate_review_candidates WHERE id = ?`).get(candidateId) as CandidateDbRow | undefined;
  if (!row) throw new DuplicateReviewError('Конфликт не найден', 404);
  if (!OPEN_STATUSES.includes(row.status)) {
    throw new DuplicateReviewError('Конфликт уже обработан или устарел; обновите очередь', 409);
  }
  return row;
}

export const duplicateReviewService = {
  refreshQueue(): { discovered: number; stats: DuplicateReviewStats } {
    const db = getDb();
    // Discovery is read-only and can be proportional to the catalog size.
    // A read transaction gives every query one consistent snapshot without
    // taking the long-lived write lock that previously stalled the site.
    const plans = db.transaction(() => planCandidates(db))();
    return db.transaction(() => {
      const now = Math.floor(Date.now() / 1000);
      db.exec(`
        CREATE TEMP TABLE IF NOT EXISTS duplicate_review_seen_keys (
          candidate_key TEXT PRIMARY KEY
        ) WITHOUT ROWID;
        DELETE FROM duplicate_review_seen_keys;
      `);
      const markSeen = db.prepare(`
        INSERT OR IGNORE INTO duplicate_review_seen_keys(candidate_key) VALUES (?)
      `);
      const statements: QueueRefreshStatements = {
        findCandidate: db.prepare(`
          SELECT id, status, input_hash FROM duplicate_review_candidates WHERE candidate_key = ?
        `),
        updateChanged: db.prepare(`
          UPDATE duplicate_review_candidates
          SET status = ?, recommended_keep_id = ?, book_ids = ?, source_ids = ?, work_keys = ?,
              input_hash = ?, evidence = ?, blockers = ?, confidence = ?, last_seen_at = ?,
              decision_note = NULL, reviewed_by = NULL, reviewed_at = NULL, updated_at = ?
          WHERE id = ?
        `),
        reopenUnchanged: db.prepare(`
          UPDATE duplicate_review_candidates
          SET status = ?, decision_note = NULL, reviewed_by = NULL, reviewed_at = NULL, updated_at = ?
          WHERE id = ?
        `),
        insertCandidate: db.prepare(`
          INSERT INTO duplicate_review_candidates (
            candidate_key, kind, status, recommended_keep_id, book_ids, source_ids, work_keys,
            input_hash, evidence, blockers, confidence, last_seen_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `),
      };
      for (const plan of plans) markSeen.run(plan.key);
      for (const plan of plans) upsertPlannedCandidate(statements, plan, now);
      // Do not touch final decisions: an applied merge is historical evidence,
      // and an unchanged rejection remains a suppression rule. Only clusters
      // absent from this scan become stale.
      db.prepare(`
        UPDATE duplicate_review_candidates SET status = 'stale', updated_at = ?
        WHERE status IN ('auto_ready', 'review', 'blocked')
          AND NOT EXISTS (
            SELECT 1 FROM duplicate_review_seen_keys seen
            WHERE seen.candidate_key = duplicate_review_candidates.candidate_key
          )
      `).run(now);
      return { discovered: plans.length, stats: readStats(db) };
    })();
  },

  /**
   * Compatibility alias for callers deployed before the queue also included
   * MD5 and ISBN identity components. New code should use refreshQueue().
   */
  refreshFilesystemWorkQueue(): { discovered: number; stats: DuplicateReviewStats } {
    return this.refreshQueue();
  },

  listCandidates(options: { status?: 'open' | DuplicateReviewStatus | 'all'; limit?: number; offset?: number } = {}): DuplicateReviewListResult {
    const db = getDb();
    const status = options.status || 'open';
    const limit = Math.max(1, Math.min(100, Math.floor(options.limit || 30)));
    const offset = Math.max(0, Math.floor(options.offset || 0));
    const conditions: string[] = [];
    const values: unknown[] = [];
    if (status === 'open') {
      conditions.push(`status IN ('auto_ready', 'review', 'blocked')`);
    } else if (status !== 'all') {
      conditions.push('status = ?');
      values.push(status);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const candidateTable = status === 'open'
      ? 'duplicate_review_candidates INDEXED BY idx_drc_open_priority'
      : 'duplicate_review_candidates';
    const total = (db.prepare(`SELECT COUNT(*) AS count FROM duplicate_review_candidates ${where}`).get(...values) as { count: number }).count;
    const rows = db.prepare(`
      SELECT * FROM ${candidateTable} ${where}
      ORDER BY CASE status WHEN 'auto_ready' THEN 0 WHEN 'review' THEN 1 WHEN 'blocked' THEN 2 ELSE 3 END,
        confidence DESC, updated_at DESC, id DESC
      LIMIT ? OFFSET ?
    `).all(...values, limit, offset) as CandidateDbRow[];
    return { candidates: rows.map(candidateFromRow), total, stats: readStats(db) };
  },

  getCandidate(candidateId: number): DuplicateReviewCandidate | null {
    const db = getDb();
    const row = db.prepare(`SELECT * FROM duplicate_review_candidates WHERE id = ?`).get(candidateId) as CandidateDbRow | undefined;
    return row ? candidateFromRow(row) : null;
  },

  rejectCandidate(candidateId: number, actorId: number, inputHash: string, note?: string): DuplicateReviewCandidate {
    this.refreshQueue();
    const db = getDb();
    return db.transaction(() => {
      const row = requireOpenCandidate(db, candidateId);
      if (row.input_hash !== inputHash) throw new DuplicateReviewError('Конфликт изменился; просмотрите обновлённые данные', 409);
      const now = Math.floor(Date.now() / 1000);
      db.prepare(`
        UPDATE duplicate_review_candidates
        SET status = 'rejected', decision_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
        WHERE id = ?
      `).run(note?.trim() || null, actorId, now, now, candidateId);
      db.prepare(`
        INSERT INTO duplicate_review_decisions (candidate_id, action, book_ids, input_hash, note, actor_id, created_at)
        VALUES (?, 'kept_separate', ?, ?, ?, ?, ?)
      `).run(candidateId, row.book_ids, row.input_hash, note?.trim() || null, actorId, now);
      return candidateFromRow(db.prepare(`SELECT * FROM duplicate_review_candidates WHERE id = ?`).get(candidateId) as CandidateDbRow);
    })();
  },

  applyCandidate(params: {
    candidateId: number;
    actorId: number;
    inputHash: string;
    keepBookId: number;
    note?: string;
    confirmBlocked?: boolean;
    automated?: boolean;
    /** Allows a worker to apply a high-confidence review after explicit batch selection. */
    confidentBatch?: boolean;
    /** The automatic batch already refreshed the queue before selecting its disjoint candidates. */
    skipQueueRefresh?: boolean;
  }): { candidate: DuplicateReviewCandidate; merges: MergeResult[] } {
    if (!params.skipQueueRefresh) this.refreshQueue();
    const db = getDb();
    return db.transaction(() => {
      const row = requireOpenCandidate(db, params.candidateId);
      if (row.input_hash !== params.inputHash) throw new DuplicateReviewError('Конфликт изменился; просмотрите обновлённые данные', 409);
      const bookIds = parseJson<number[]>(row.book_ids, []);
      if (!bookIds.includes(params.keepBookId)) throw new DuplicateReviewError('Выбранная карточка не входит в конфликт', 400);
      if (row.status === 'blocked' && !params.confirmBlocked) {
        throw new DuplicateReviewError('Для конфликта с блокирующими признаками нужно явное подтверждение', 409);
      }
      const isHighConfidenceReview = params.confidentBatch
        && row.status === 'review'
        && row.confidence > 90;
      if (params.automated && row.status !== 'auto_ready' && !isHighConfidenceReview) {
        throw new DuplicateReviewError('Автоматически можно применять только безопасные рекомендации или проверки с уверенностью выше 90%', 409);
      }

      const activeCount = (db.prepare(`
        SELECT COUNT(*) AS count FROM books WHERE deleted_at IS NULL AND id IN (${bookIds.map(() => '?').join(', ')})
      `).get(...bookIds) as { count: number }).count;
      if (activeCount !== bookIds.length) throw new DuplicateReviewError('Одна из карточек уже изменилась; обновите очередь', 409);

      const mergeIds = bookIds.filter(id => id !== params.keepBookId);
      const reason = params.confidentBatch
        ? `duplicate_review_confident:${params.candidateId}`
        : params.automated
        ? `duplicate_review_auto:${params.candidateId}`
        : `duplicate_review_manual:${params.candidateId}`;
      const merges = deduplicationService.mergeBooksBatch(params.keepBookId, mergeIds, reason);
      const now = Math.floor(Date.now() / 1000);
      db.prepare(`
        UPDATE duplicate_review_candidates
        SET status = 'applied', decision_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
        WHERE id = ?
      `).run(params.note?.trim() || null, params.actorId, now, now, params.candidateId);
      db.prepare(`
        INSERT INTO duplicate_review_decisions (
          candidate_id, action, keep_book_id, book_ids, input_hash, note, actor_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        params.candidateId, params.confidentBatch ? 'confident_merged' : params.automated ? 'auto_merged' : 'merged', params.keepBookId,
        row.book_ids, row.input_hash, params.note?.trim() || null, params.actorId, now,
      );
      const candidate = candidateFromRow(db.prepare(`SELECT * FROM duplicate_review_candidates WHERE id = ?`).get(params.candidateId) as CandidateDbRow);
      return { candidate, merges };
    })();
  },

  applyAutoReady(actorId: number, limit?: number): { applied: number; failed: number; stats: DuplicateReviewStats } {
    this.refreshQueue();
    const db = getDb();
    const candidates = selectCandidatesForAutoApply(db, 'safe', limit);
    let applied = 0;
    let failed = 0;
    for (const candidate of candidates) {
      try {
        this.applyCandidate({
          candidateId: candidate.id,
          actorId,
          inputHash: candidate.input_hash,
          keepBookId: candidate.recommended_keep_id || 0,
          automated: true,
          note: 'Автоматически применена консервативная рекомендация',
          skipQueueRefresh: true,
        });
        applied++;
      } catch (error) {
        failed++;
        console.warn(`[duplicate-review] auto-merge candidate ${candidate.id} was skipped:`, error);
      }
    }
    return { applied, failed, stats: readStats(db) };
  },

  /** Applies a snapshot batch and yields after every cluster for a worker job. */
  async applyAutoReadyWithProgress(
    actorId: number,
    limit: number | undefined,
    reportProgress: (progress: DuplicateReviewAutoApplyProgress) => void,
    shouldCancel: () => boolean = () => false,
    scope: AutoApplyScope = 'safe',
  ): Promise<{ applied: number; failed: number; cancelled: boolean; stats: DuplicateReviewStats }> {
    this.refreshQueue();
    const db = getDb();
    if (shouldCancel()) {
      return { applied: 0, failed: 0, cancelled: true, stats: readStats(db) };
    }
    // Snapshot the eligible queue after refresh. The worker never picks up
    // candidates created later, so progress and audit scope stay deterministic.
    const candidates = selectCandidatesForAutoApply(db, scope, limit);
    let applied = 0;
    let failed = 0;
    const total = candidates.length;
    reportProgress({ phase: 'applying', total, completed: 0, applied, failed });

    for (let index = 0; index < candidates.length; index++) {
      if (shouldCancel()) {
        return { applied, failed, cancelled: true, stats: readStats(db) };
      }
      const candidate = candidates[index];
      try {
        this.applyCandidate({
          candidateId: candidate.id,
          actorId,
          inputHash: candidate.input_hash,
          keepBookId: candidate.recommended_keep_id || 0,
          automated: true,
          confidentBatch: scope === 'confident',
          note: scope === 'confident'
            ? 'Автоматически применена рекомендация с уверенностью выше 90%'
            : 'Автоматически применена консервативная рекомендация',
          skipQueueRefresh: true,
        });
        applied++;
      } catch (error) {
        failed++;
        console.warn(`[duplicate-review] auto-merge candidate ${candidate.id} was skipped:`, error);
      }
      reportProgress({ phase: 'applying', total, completed: index + 1, applied, failed });
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    return { applied, failed, cancelled: false, stats: readStats(db) };
  },
};
