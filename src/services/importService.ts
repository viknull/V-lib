import { getDb, normalizeYo, naturalSortKey } from '@/libs/database';
import { sourceService } from './sourceService';
import { getImporter } from './importers';
import { bookService } from './bookService';
import type { ImportedBook, ScanOptions } from './importers/types';
import type { Source, ImportJob } from '@/types/library';
import { normalizeCatalogGenres } from './importers/genreNormalize';
import { GENRE_DISPLAY_TO_GROUP } from './inpx/genreMap';
import { createWriteStream, mkdirSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';
import { getDataDir } from '@/utils/fileUtils';

const BATCH_SIZE = 5000;
const PROGRESS_INTERVAL_MS = 1000;
const LOG_INTERVAL_MS = 10000; // console log every 10s

// ─── Title+Author normalization for fuzzy dedup ─────────────────────────────
// Deterministic normalization: lowercase, ё→е, strip punctuation, collapse spaces.
// Key format: "normalized_title\0normalized_author"

function normText(s: string): string {
  return s.toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[-—]/g, ' ')  // hyphens/dashes → space (Конан-Дойль → Конан Дойль)
    .replace(/[«»""''.,!?()[\]{}/\\#№@;:+*~`^%$&=|<>_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normTitleAuthor(title: string, author: string | null | undefined): string {
  return normText(title) + '\0' + normText(author || '');
}

function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}

function fmtElapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

// ─── In-memory enum cache ────────────────────────────────────────────────────
// Preloads all existing enum values at startup → 0 SQL for known values.
// For new values: single INSERT OR IGNORE + SELECT (2 queries, once per unique value).

class EnumCache {
  private authors = new Map<string, number>();
  private genres = new Map<string, number>();    // displayName → id
  private genreFb2 = new Map<string, number>();  // fb2Code → id
  private series = new Map<string, number>();
  private tags = new Map<string, number>();
  private languages = new Map<string, number>();
  private publishers = new Map<string, number>();

  private stmts: {
    insertAuthor: any; getAuthor: any;
    insertGenre: any; getGenre: any; getGenreByFb2: any;
    insertSeries: any; getSeries: any;
    insertTag: any; getTag: any;
    insertLanguage: any; getLanguage: any;
    insertPublisher: any; getPublisher: any;
  };

  constructor(db: any) {
    // Preload all existing enums into memory
    for (const r of db.prepare('SELECT id, name FROM enum_authors').all() as any[])
      this.authors.set(r.name, r.id);
    for (const r of db.prepare('SELECT id, name, fb2_code FROM enum_genres').all() as any[]) {
      this.genres.set(r.name, r.id);
      if (r.fb2_code) this.genreFb2.set(r.fb2_code, r.id);
    }
    for (const r of db.prepare('SELECT id, name FROM enum_series').all() as any[])
      this.series.set(r.name, r.id);
    for (const r of db.prepare('SELECT id, name FROM enum_tags').all() as any[])
      this.tags.set(r.name, r.id);
    for (const r of db.prepare('SELECT id, code FROM enum_languages').all() as any[])
      this.languages.set(r.code, r.id);
    for (const r of db.prepare('SELECT id, name FROM enum_publishers').all() as any[])
      this.publishers.set(r.name, r.id);

    console.log(`  EnumCache preloaded: ${this.authors.size} authors, ${this.genres.size} genres, ${this.series.size} series, ${this.tags.size} tags`);

    this.stmts = {
      insertAuthor: db.prepare(`INSERT OR IGNORE INTO enum_authors (name) VALUES (?)`),
      getAuthor: db.prepare(`SELECT id FROM enum_authors WHERE name = ?`),
      insertGenre: db.prepare(`
        INSERT INTO enum_genres (name, group_name, fb2_code, parent_id) VALUES (?, ?, ?, ?)
        ON CONFLICT(name) DO UPDATE SET
          group_name = COALESCE(excluded.group_name, group_name),
          fb2_code   = COALESCE(fb2_code, excluded.fb2_code),
          parent_id  = COALESCE(parent_id, excluded.parent_id)
      `),
      getGenre: db.prepare(`SELECT id FROM enum_genres WHERE name = ?`),
      getGenreByFb2: db.prepare(`SELECT id, name FROM enum_genres WHERE fb2_code = ?`),
      insertSeries: db.prepare(`INSERT OR IGNORE INTO enum_series (name) VALUES (?)`),
      getSeries: db.prepare(`SELECT id FROM enum_series WHERE name = ?`),
      insertTag: db.prepare(`INSERT OR IGNORE INTO enum_tags (name) VALUES (?)`),
      getTag: db.prepare(`SELECT id FROM enum_tags WHERE name = ?`),
      insertLanguage: db.prepare(`INSERT OR IGNORE INTO enum_languages (code) VALUES (?)`),
      getLanguage: db.prepare(`SELECT id FROM enum_languages WHERE code = ?`),
      insertPublisher: db.prepare(`INSERT OR IGNORE INTO enum_publishers (name) VALUES (?)`),
      getPublisher: db.prepare(`SELECT id FROM enum_publishers WHERE name = ?`),
    };
  }

  authorId(name: string): number {
    let id = this.authors.get(name);
    if (id != null) return id;
    this.stmts.insertAuthor.run(name);
    id = (this.stmts.getAuthor.get(name) as { id: number }).id;
    this.authors.set(name, id);
    return id;
  }

  genreId(name: string, groupName?: string, fb2Code?: string): number {
    // Fast path: look up by display name
    let id = this.genres.get(name);
    if (id != null) {
      if (groupName || fb2Code) {
        // Fill in any missing metadata (group, fb2_code, parent_id)
        const parentId = groupName ? this.getParentId(groupName) : null;
        this.stmts.insertGenre.run(name, groupName || null, fb2Code || null, parentId);
      }
      return id;
    }

    // Look up by fb2Code if provided (e.g., same genre has different display name in DB)
    if (fb2Code) {
      const existing = this.genreFb2.get(fb2Code);
      if (existing != null) {
        this.genres.set(name, existing); // also register display name
        return existing;
      }
    }

    const parentId = groupName ? this.getParentId(groupName) : null;
    this.stmts.insertGenre.run(name, groupName || null, fb2Code || null, parentId);
    id = (this.stmts.getGenre.get(name) as { id: number }).id;
    this.genres.set(name, id);
    if (fb2Code) this.genreFb2.set(fb2Code, id);
    return id;
  }

  /** Look up parent genre id by group name (parent genres are pre-seeded). */
  private getParentId(groupName: string): number | null {
    const parentId = this.genres.get(groupName);
    return parentId ?? null;
  }

  seriesId(name: string): number {
    let id = this.series.get(name);
    if (id != null) return id;
    this.stmts.insertSeries.run(name);
    id = (this.stmts.getSeries.get(name) as { id: number }).id;
    this.series.set(name, id);
    return id;
  }

  tagId(name: string): number {
    let id = this.tags.get(name);
    if (id != null) return id;
    this.stmts.insertTag.run(name);
    id = (this.stmts.getTag.get(name) as { id: number }).id;
    this.tags.set(name, id);
    return id;
  }

  languageId(code: string): number {
    let id = this.languages.get(code);
    if (id != null) return id;
    this.stmts.insertLanguage.run(code);
    id = (this.stmts.getLanguage.get(code) as { id: number }).id;
    this.languages.set(code, id);
    return id;
  }

  publisherId(name: string): number {
    let id = this.publishers.get(name);
    if (id != null) return id;
    this.stmts.insertPublisher.run(name);
    id = (this.stmts.getPublisher.get(name) as { id: number }).id;
    this.publishers.set(name, id);
    return id;
  }
}

// ─── Fast dedup ──────────────────────────────────────────────────────────────
// Returns { bookId, reason } if duplicate found, null otherwise.
// Stores bookId of original so we can attach extra files to it.

interface DupMatch {
  bookId: number;
  reason: string;       // "inpx_lib_id", "md5", "isbn", "flib_id", "libgen_id"
  title: string;        // title of the first occurrence
}

class FastDedup {
  // Preloaded from DB + augmented with session inserts → fast in-memory primary path
  private md5Map = new Map<string, { bookId: number; title: string }>();
  private isbnMap = new Map<string, { bookId: number; title: string }>();
  private inpxMap = new Map<string, { bookId: number; title: string }>();
  private flibMap = new Map<string, { bookId: number; title: string }>();
  private libgenMap = new Map<string, { bookId: number; title: string }>();
  // Title+author fuzzy dedup (lowest priority, catches cross-source dups)
  private titleAuthorMap = new Map<string, number>(); // normKey → bookId

  // SQL fallback removed — Maps are comprehensive (preloaded + register())

  constructor(db: any) {
    // Preload all dedup keys into memory
    // Keys normalized: md5 → lowercase, numeric IDs → string for type-safe Map lookup
    for (const r of db.prepare(`
      SELECT bf.md5, bf.book_id as bookId, b.title
      FROM book_files bf JOIN books b ON b.id = bf.book_id
      WHERE bf.md5 IS NOT NULL
    `).all() as any[]) {
      this.md5Map.set(String(r.md5).toLowerCase(), { bookId: r.bookId, title: r.title });
    }

    for (const r of db.prepare(`
      SELECT isbn, id as bookId, title FROM books
      WHERE isbn IS NOT NULL AND deleted_at IS NULL
    `).all() as any[]) {
      this.isbnMap.set(r.isbn.replace(/[\-\s]/g, ''), { bookId: r.bookId, title: r.title });
    }

    for (const r of db.prepare(`
      SELECT bsi.source_id, bsi.lib_id, bsi.folder, bsi.book_id as bookId, b.title
      FROM book_source_inpx bsi JOIN books b ON b.id = bsi.book_id
    `).all() as any[]) {
      // Key includes folder prefix (fb2-, f.fb2-, etc.) — same libId in different folders = different books
      this.inpxMap.set(`${r.source_id}:${r.folder || ''}:${r.lib_id}`, { bookId: r.bookId, title: r.title });
    }

    for (const r of db.prepare(`
      SELECT bsf.flib_id, bsf.book_id as bookId, b.title
      FROM book_source_flib bsf JOIN books b ON b.id = bsf.book_id
    `).all() as any[]) {
      this.flibMap.set(String(r.flib_id), { bookId: r.bookId, title: r.title });
    }

    for (const r of db.prepare(`
      SELECT bsl.libgen_id, bsl.book_id as bookId, b.title
      FROM book_source_libgen bsl JOIN books b ON b.id = bsl.book_id
    `).all() as any[]) {
      this.libgenMap.set(String(r.libgen_id), { bookId: r.bookId, title: r.title });
    }

    // Title+author dedup: preload normalized keys for all books
    for (const r of db.prepare(`
      SELECT id, title, author FROM books WHERE deleted_at IS NULL AND title IS NOT NULL
    `).all() as any[]) {
      const key = normTitleAuthor(r.title, r.author);
      if (key.length > 1 && !this.titleAuthorMap.has(key)) {
        this.titleAuthorMap.set(key, r.id);
      }
    }

    console.log(
      `  FastDedup preloaded: ${this.md5Map.size} md5, ${this.isbnMap.size} isbn, ` +
      `${this.inpxMap.size} inpx, ${this.flibMap.size} flib, ${this.libgenMap.size} libgen, ` +
      `${this.titleAuthorMap.size} title+author`
    );

  }

  /** Check if duplicate. Pure in-memory — Maps are preloaded + augmented via register(). */
  check(book: ImportedBook, sourceId: number): DupMatch | null {
    const meta = book.sourceMetadata;

    // INPX libId (keyed with folder — same libId in different folders = different books)
    if (meta?.libId) {
      const hit = this.inpxMap.get(`${sourceId}:${meta.folder || ''}:${meta.libId}`);
      if (hit) return { ...hit, reason: 'inpx_lib_id' };
    }

    // MD5
    if (book.md5) {
      const hit = this.md5Map.get(String(book.md5).toLowerCase());
      if (hit) return { ...hit, reason: 'md5' };
    }

    // ISBN
    if (book.isbn) {
      const hit = this.isbnMap.get(book.isbn.replace(/[\-\s]/g, ''));
      if (hit) return { ...hit, reason: 'isbn' };
    }

    // Flib
    if (meta?.flibId) {
      const hit = this.flibMap.get(String(meta.flibId));
      if (hit) return { ...hit, reason: 'flib_id' };
    }

    // Libgen
    if (meta?.libgenId) {
      const hit = this.libgenMap.get(String(meta.libgenId));
      if (hit) return { ...hit, reason: 'libgen_id' };
    }

    // Title + Author (lowest priority — fuzzy cross-source dedup)
    if (book.title) {
      const taKey = normTitleAuthor(book.title, book.authors?.[0] || null);
      if (taKey.length > 1) {
        const taBookId = this.titleAuthorMap.get(taKey);
        if (taBookId != null) {
          return { bookId: taBookId, title: book.title, reason: 'title_author' };
        }
      }
    }

    return null;
  }

  /** Register a newly added book in memory maps */
  register(book: ImportedBook, sourceId: number, bookId: number): void {
    const title = book.title;
    if (book.md5) this.md5Map.set(String(book.md5).toLowerCase(), { bookId, title });
    if (book.isbn) this.isbnMap.set(book.isbn.replace(/[\-\s]/g, ''), { bookId, title });
    const meta = book.sourceMetadata;
    if (meta?.libId) this.inpxMap.set(`${sourceId}:${meta.folder || ''}:${meta.libId}`, { bookId, title });
    if (meta?.flibId) this.flibMap.set(String(meta.flibId), { bookId, title });
    if (meta?.libgenId) this.libgenMap.set(String(meta.libgenId), { bookId, title });
    // Title+author: register only if not already present (first import wins)
    if (title) {
      const taKey = normTitleAuthor(title, book.authors?.[0] || null);
      if (taKey.length > 1 && !this.titleAuthorMap.has(taKey)) {
        this.titleAuthorMap.set(taKey, bookId);
      }
    }
  }
}

// ─── Duplicate logger ────────────────────────────────────────────────────────

const REASON_LABELS: Record<string, string> = {
  inpx_lib_id: 'Одинаковый LibId в INPX',
  md5: 'Совпадение MD5 хеша файла',
  isbn: 'Совпадение ISBN',
  flib_id: 'Совпадение Flib ID',
  libgen_id: 'Совпадение LibGen ID',
  title_author: 'Совпадение названия и автора',
};

class DupLogger {
  private stream: ReturnType<typeof createWriteStream>;
  private count = 0;

  constructor(logPath: string) {
    this.stream = createWriteStream(logPath, { encoding: 'utf-8' });
    this.stream.write('# Лог дубликатов импорта\n');
    this.stream.write(`# ${new Date().toLocaleString('ru')}\n`);
    this.stream.write('#\n');
    this.stream.write('# Формат: НОВЫЙ_ФАЙЛ  <-->  СУЩЕСТВУЮЩИЙ (причина)\n');
    this.stream.write('#' + '─'.repeat(99) + '\n\n');
  }

  log(newBook: ImportedBook, match: DupMatch): void {
    this.count++;
    const newName = `${newBook.authors?.[0] || '?'} — ${newBook.title}`;
    const oldName = match.title;
    const reason = REASON_LABELS[match.reason] || match.reason;

    // For inpx_lib_id: show that it's the same book in a different archive/format
    let extra = '';
    if (match.reason === 'inpx_lib_id') {
      const meta = newBook.sourceMetadata;
      extra = ` [libId=${meta?.libId}, folder=${meta?.folder}, format=${newBook.format}]`;
    } else if (match.reason === 'md5') {
      extra = ` [md5=${newBook.md5}]`;
    } else if (match.reason === 'isbn') {
      extra = ` [isbn=${newBook.isbn}]`;
    }

    this.stream.write(
      `${newName}  <-->  ${oldName}  |  ${reason}${extra}\n`
    );
  }

  finish(): number {
    this.stream.write(`\n# Итого дубликатов: ${this.count}\n`);
    this.stream.end();
    return this.count;
  }
}

// ─── Genre normalization ─────────────────────────────────────────────────────
// Cleans up genre data before saving: splits hierarchical genres, filters junk,
// moves tag-like entries (PYTHON, SQL) to tags.

/** Junk genres to discard entirely */
const JUNK_GENRE_RE = /^(_CHANNEL_POST|_COURSE|_JOB_POST|_TASK_POST|_VIDEO|ARTICLE|ARTCLE|ARTICE|NSIS|GIF|ARCHIVE|ПОДБОРКА_КНИГ|ПОДБОРКА|ВИДЕОУРОКИ|САМОУЧИТЕЛЬ|УЧЕБНИК|СПРАВОЧНИК|ЗАДАЧНИК|ЗАДАЧИ)\s*$/i;

/** Tag-like: contains underscore and all-caps, or ALL-CAPS Latin/Cyrillic */
function isTagLikeGenre(name: string): boolean {
  // Has underscore and is all-caps
  if (name.includes('_') && /^[A-ZА-ЯЁ0-9_#+. ]+$/.test(name)) return true;
  // All-caps Latin (2+ chars)
  if (/^[A-Z][A-Z0-9#+. ]+$/.test(name) && name.length >= 2) return true;
  // All-caps Cyrillic (3+ chars)
  if (/^[А-ЯЁ][А-ЯЁ0-9_ ]+$/.test(name) && name.length >= 3) return true;
  return false;
}

/** Normalize a single genre: split "Parent\\Child", detect junk/tags.
 *  Returns { genre, group, tag } — genre/tag may be null if filtered.
 *  Results are cached — unique genres are few (~1K), but called per-book (~25K). */

const EMPTY_GENRE = { genre: null, group: null, tag: null } as const;
const genreNormCache = new Map<string, { genre: string | null; group: string | null; tag: string | null }>();

function normalizeGenre(name: string): { genre: string | null; group: string | null; tag: string | null } {
  const cached = genreNormCache.get(name);
  if (cached !== undefined) return cached;

  const trimmed = name.trim().replace(/^\\+|\\+$/g, '').trim();
  let result: { genre: string | null; group: string | null; tag: string | null };

  if (!trimmed || trimmed.length < 2) {
    result = EMPTY_GENRE;
  } else if (JUNK_GENRE_RE.test(trimmed)) {
    result = EMPTY_GENRE;
  } else if (/^\d+$/.test(trimmed)) {
    result = EMPTY_GENRE;
  } else if (/^[0-9a-f)(\[\]]{5,}$/i.test(trimmed)) {
    result = EMPTY_GENRE;
  } else if (isTagLikeGenre(trimmed)) {
    result = { genre: null, group: null, tag: trimmed };
  } else {
    // Hierarchical: "Медицина\\Офтальмология" → genre="Офтальмология", group="Медицина"
    const bsIdx = trimmed.indexOf('\\');
    if (bsIdx > 0) {
      const parent = trimmed.slice(0, bsIdx).trim();
      const child = trimmed.slice(bsIdx + 1).trim();
      result = { genre: child || parent, group: parent, tag: null };
    } else {
      result = { genre: trimmed, group: null, tag: null };
    }
  }

  genreNormCache.set(name, result);
  return result;
}

/** Process all genres for a book: normalize, extract groups, move tag-like entries to tags. */
function normalizeBookGenres(
  genres?: string[],
  genreGroups?: string[],
  tags?: string[],
): { genres: string[]; genreGroups: string[]; tags: string[]; genreToGroup: Map<string, string> } {
  const outGenres: string[] = [];
  const outGroups = new Set<string>(genreGroups || []);
  const outTags = new Set<string>(tags || []);
  const genreToGroup = new Map<string, string>();

  if (genres) {
    for (const g of genres) {
      const n = normalizeGenre(g);
      if (n.tag) outTags.add(n.tag);
      if (n.genre) {
        outGenres.push(n.genre);
        const group = n.group || GENRE_DISPLAY_TO_GROUP[n.genre];
        if (group) {
          genreToGroup.set(n.genre, group);
          outGroups.add(group);
        }
      }
    }
  }

  return {
    genres: outGenres,
    genreGroups: [...outGroups],
    tags: [...outTags],
    genreToGroup,
  };
}

// ─── Genre group → library mapping ───────────────────────────────────────────
// Maps genre group names to library slugs.
// Sources: FB2 genre groups, LibGen topic parents, "Наука. Образование" subgenres.

const GENRE_GROUP_TO_LIBRARY: Record<string, string> = {
  // ── programming (Программирование, ИИ, Графика) ──
  'Языки и технологии программирования': 'programming',
  'Программирование': 'programming',   // legacy name
  'Искусственный интеллект': 'programming',
  'Графика и дизайн': 'programming',
  'Компьютеры и Интернет': 'programming',
  'Компьютеры': 'programming',

  // ── infra (Железо, Сети, ИБ) ──
  'Аппаратное обеспечение и электроника': 'infra',
  'Сети и системное администрирование': 'infra',
  'Информационная безопасность': 'infra',

  // ── engineering (Техника, машины и инженерия) ──
  'Техника, машины и инженерия': 'engineering',
  'Техника': 'engineering',
  'Медицина': 'engineering',

  // ── science (Математика, Физика, Естественные науки) ──
  'Математика и информатика': 'science',
  'Физика': 'science',
  'Естественные науки': 'science',
  'Математика': 'science',
  'Химия': 'science',
  'Биология': 'science',
  'Наука (общее)': 'science',
  'Наука. Образование': 'science',
  'Наука, Образование': 'science',

  // ── humanities ──
  'Общество и человек': 'humanities',
  'Гуманитарные науки': 'humanities',   // legacy name
  'Документальная литература': 'humanities',
  'Военное': 'humanities',
  'История': 'humanities',
  'Общественные науки прочие': 'humanities',
  'Языкознание': 'humanities',
  'Психология': 'humanities',
  'Религия': 'humanities',
  'Религия и духовность': 'humanities',
  'Религия, духовность, эзотерика': 'humanities',
  'Образование': 'humanities',
  'Учебники и пособия': 'humanities',
  'Юридические науки': 'humanities',
  'География': 'humanities',
  'Геология': 'humanities',
  'Искусство': 'humanities',
  'Искусство, Искусствоведение, Дизайн': 'humanities',
  'Физкультура и спорт': 'humanities',
  'Экономика': 'humanities',

  // ── business ──
  'Бизнес и управление': 'business',
  'Деловая литература': 'business',
  'Бизнес': 'business',

  // ── fiction ──
  'Проза и поэзия': 'fiction', // legacy name
  'Проза': 'fiction',
  'Художественная литература': 'fiction', // legacy name
  'Фантастика': 'fiction',
  'Фэнтези': 'fiction',
  'Детективы и Триллеры': 'fiction',
  'Проза': 'fiction',
  'Любовные романы': 'fiction',
  'Приключения': 'fiction',
  'Старинное': 'fiction',
  'Поэзия. Драматургия': 'fiction',
  'Поэзия': 'fiction',
  'Драматургия': 'fiction',
  'Юмор': 'fiction',
  'Иностранная литература': 'fiction',
  'Фольклор': 'fiction',
  'Литература': 'fiction',

  // ── children ──
  'Детское': 'children',
  'Литература для детей': 'children',

  // ── misc ──
  'Общее': 'misc',
  'Разное': 'misc',       // legacy name
  'Антинаука. Мракобесие': 'misc',
  'Справочная литература': 'misc',
  'Домоводство (Дом и семья)': 'misc',
  'Домоводство, досуг': 'misc',
  'Дом и семья': 'misc',
  'Периодика': 'misc',
  'Ноты и партитуры': 'misc',
  'Прочее': 'misc',
};

// ── Genre-level library overrides (takes priority over group vote) ──
// Some genres belong to a fiction group (e.g. "Приключения") but are actually non-fiction.
// This map overrides the group→library mapping for specific genre names during voting.
const GENRE_VOTE_OVERRIDE: Record<string, string> = {
  'Путешествия и география': 'humanities',
  'Путеводители, карты, атласы': 'humanities',
  'Природа и животные': 'humanities',
};

// ── Genre name → library (for genres without a group, e.g. "Наука. Образование" subgenres) ──
const GENRE_NAME_TO_LIBRARY: Record<string, string> = {
  // Science (Математика, Физика, Естественные науки)
  'Математика': 'science',
  'Физика': 'science',
  'Химия': 'science',
  'Физическая химия': 'science',
  'Биология': 'science',
  'Биохимия': 'science',
  'Ботаника': 'science',
  'Зоология': 'science',
  'Экология': 'science',
  'Астрономия и Космос': 'science',
  'Научная литература': 'science',
  'Общая физика': 'science',
  'Электротехника': 'science',
  'Квантовая физика': 'science',
  'Высшая математика': 'science',
  'Прикладная математика': 'science',
  'Информатика': 'science',

  // Engineering (Техника, машины и инженерия)
  'Медицина': 'engineering',
  'Ветеринария': 'engineering',
  'Технические науки': 'engineering',
  'Термодинамика и энергетика': 'engineering',
  'Механика и машиностроение': 'engineering',
  'Инженерные науки': 'engineering',
  'Строительство': 'engineering',
  'Метеорология': 'engineering',

  // Humanities
  'История': 'humanities',
  'Философия': 'humanities',
  'Политика': 'humanities',
  'Психология': 'humanities',
  'Детская психология': 'humanities',
  'Психотерапия': 'humanities',
  'Культурология': 'humanities',
  'Языкознание': 'humanities',
  'Филология': 'humanities',
  'Педагогика': 'humanities',
  'Религиоведение': 'humanities',
  'Государство и право': 'humanities',
  'Юриспруденция': 'humanities',
  'Обществознание': 'humanities',
  'Востоковедение': 'humanities',
  'Иностранные языки': 'humanities',
  'Геология и география': 'humanities',
  'Экономика': 'humanities',
  'Учебники': 'humanities',
  'Учебные пособия, самоучители': 'humanities',
  'Высшее образование': 'humanities',
  'Дополнительное образование': 'humanities',
  'Школа': 'humanities',
  'Военное дело': 'humanities',

  // Programming
  'О компьютерах': 'programming',
  'Программирование, программы, базы данных': 'programming',
  'Общее программирование': 'programming',
  'Машинное обучение': 'programming',
  'ИИ: общее': 'programming',
  '2D/3D графика': 'programming',
  'Веб-дизайн': 'programming',

  // Infra
  'Операционные системы': 'infra',
  'Сети и протоколы': 'infra',
  'Защита информации': 'infra',
  'Криптография': 'infra',
  'Микроконтроллеры': 'infra',
  'Цифровая электроника': 'infra',

  // Business
  'Деловая литература': 'business',
  'Карьера': 'business',
  'Маркетинг': 'business',
  'Бизнес-психология': 'business',

  // Children
  'Зарубежная литература для детей': 'children',
  'Приключения для детей и подростков': 'children',
  'Классическая детская литература': 'children',

  // Fiction
  'Самиздат, сетевая литература': 'fiction',
  'Любовное фэнтези, любовно-фантастические романы': 'fiction',
  'Детективы': 'fiction',
  'Проза о войне': 'fiction',
  'ЛитРПГ': 'fiction',
  'Любовные романы': 'fiction',
  'Роман, повесть': 'fiction',
  'Классическая проза ХIX века': 'fiction',
  'Фантастика': 'fiction',
  'Фэнтези': 'fiction',
  'Классическая проза': 'fiction',
  'Самиздат': 'fiction',
};

// ── Keyword → library (for UPPER_CASE tags moved from genres) ──
const KEYWORD_TO_LIBRARY: Record<string, string> = {
  // programming
  'PYTHON': 'programming', 'JAVASCRIPT': 'programming', 'JAVA': 'programming',
  'CPP': 'programming', 'C++': 'programming', 'CPLUSPLUS': 'programming',
  'C_LANG': 'programming', 'C_SHARP': 'programming', 'CSHARP': 'programming',
  'KOTLIN': 'programming', 'SWIFT': 'programming', 'PHP': 'programming',
  'SQL': 'programming', 'CSS': 'programming', 'HTML': 'programming',
  'WEB': 'programming', 'ANGULAR': 'programming', 'ANDROID': 'programming',
  'MOBILE': 'programming', 'GAMEDEV': 'programming', 'PROGRAMMING': 'programming',
  'ПРОГРАММИРОВАНИЕ': 'programming', 'DEVOPS': 'programming',
  'ASSEMBLY': 'programming', 'AGILE': 'programming', 'API': 'programming',
  'GIT': 'programming', 'ALGORITHM': 'programming', 'ALGORITHMS': 'programming',
  'АЛГОРИТМЫ': 'programming', 'MACHINE_LEARNING': 'programming', 'AI': 'programming',
  'DEEP_LEARNING': 'programming', 'NEURAL_NETWORK': 'programming',
  'DATA_SCIENCE': 'programming', 'SCIKIT_LEARN': 'programming',
  'COMPUTER_VISION': 'programming', 'NLP': 'programming',
  'TENSORFLOW': 'programming', 'PYTORCH': 'programming',
  'DOCKER': 'programming', 'KUBERNETES': 'programming',
  'REACT': 'programming', 'VUE': 'programming', 'NODE': 'programming',
  'TYPESCRIPT': 'programming', 'RUST': 'programming', 'GO': 'programming',
  'RUBY': 'programming', 'PERL': 'programming', 'SCALA': 'programming',
  'HASKELL': 'programming', 'ERLANG': 'programming', 'CLOJURE': 'programming',
  'DESIGN_PATTERNS': 'programming', 'MICROSERVICES': 'programming',
  'REST': 'programming', 'GRAPHQL': 'programming', 'WEBSOCKET': 'programming',
  'REGEXP': 'programming', 'КОМПИЛЯТОР': 'programming',
  'ИНФОРМАТИКА': 'programming', 'ИНФОРМАТИКА И ВЫЧИСЛИТЕЛЬНАЯ ТЕХНИКА': 'programming',
  'КОМПЬЮТЕРНАЯ ЛИТЕРАТУРА': 'programming', 'КОМПЬЮТЕРЫ И ИНТЕРНЕТ': 'programming',
  'ПРОГРИНЖЕНЕРИЯ': 'programming', 'ПРОГРАММНАЯ ИНЖЕНЕРИЯ': 'programming',
  'ДИЗАЙН': 'programming',

  // infra
  'LINUX': 'infra', 'SECURITY': 'infra', 'NETWORKING': 'infra',
  'EMBEDDED': 'infra', 'ARDUINO': 'infra', 'HARDWARE': 'infra',
  'ARM': 'infra', 'ЭЛЕКТРОНИКА': 'infra', 'FPGA': 'infra',
  'RASPBERRY': 'infra', 'STM32': 'infra', 'VHDL': 'infra',
  'VERILOG': 'infra', 'CISCO': 'infra', 'FIREWALL': 'infra',
  'PENTEST': 'infra', 'WIRESHARK': 'infra', 'NMAP': 'infra',
  'CRYPTOGRAPHY': 'infra', 'WINDOWS_SERVER': 'infra',
  'UNIX': 'infra', 'FREEBSD': 'infra', 'ANSIBLE': 'infra',
  'PUPPET': 'infra', 'NAGIOS': 'infra', 'ZABBIX': 'infra',
  'СЕТИ': 'infra',

  // engineering
  'МЕХАНИКА': 'engineering', 'СТРОИТЕЛЬСТВО': 'engineering',
  'СОПРОМАТ': 'engineering', 'ЭЛЕКТРОПРИВОД': 'engineering',
  'ТЕХНИКА': 'engineering', 'ПРИБОРОСТРОЕНИЕ': 'engineering',

  // science
  'ФИЗИКА': 'science', 'PHYSICS': 'science', 'ХИМИЯ': 'science',
  'АСТРОНОМИЯ': 'science', 'БИОЛОГИЯ': 'science',
  'МАТЕМАТИКА': 'science', 'MATH': 'science', 'MATHS': 'science',
  'ALGEBRA': 'science', 'АЛГЕБРА': 'science', 'ГЕОМЕТРИЯ': 'science',
  'МАТАНАЛИЗ': 'science', 'ТЕОРВЕР': 'science',
  'НАУКА': 'science', 'SCIENCE': 'science',
  'CALCULUS': 'science', 'STATISTICS': 'science',
  'ЗАДАЧНИК': 'science', 'ЗАДАЧИ': 'science',
  'ОПТИКА': 'science', 'КИБЕРНЕТИКА': 'science',
  'КИБЕРНЕТИЧЕСКИЙ СБОРНИК': 'science',

  // humanities
  'ИСТОРИЯ': 'humanities', 'ФИЛОСОФИЯ': 'humanities',
  'ПСИХОЛОГИЯ': 'humanities', 'ПЕДАГОГИКА': 'humanities',
  'СОЦИОЛОГИЯ': 'humanities', 'ЛИНГВИСТИКА': 'humanities',

  // business
  'БИЗНЕС': 'business', 'МАРКЕТИНГ': 'business',
  'МЕНЕДЖМЕНТ': 'business', 'ФИНАНСЫ': 'business',
  'ЭКОНОМИКА': 'business',
};

// Patterns in genre names that override group-based routing → children library.
const CHILDREN_GENRE_RE = /детск|сказк|для детей/i;

class LibraryRouter {
  private slugToId = new Map<string, number>();
  private defaultLibraryId: number;
  private childrenLibraryId: number | null;

  constructor(db: any) {
    const libs = db.prepare(`SELECT id, slug FROM libraries`).all() as { id: number; slug: string }[];
    for (const lib of libs) {
      this.slugToId.set(lib.slug, lib.id);
    }
    this.defaultLibraryId = this.slugToId.get('misc') || libs[0]?.id || 1;
    this.childrenLibraryId = this.slugToId.get('children') || null;
  }

  /** Determine library_id from book's genre groups, genre names, and keywords.
   *  Priority: children > genre group (majority vote) > genre name > keyword > misc > default. */
  resolve(genreGroups?: string[], genres?: string[], keywords?: string[], genreToGroup?: Map<string, string>): number {
    // Check genre names for children patterns (highest priority)
    if (this.childrenLibraryId && genres) {
      for (const name of genres) {
        if (CHILDREN_GENRE_RE.test(name)) return this.childrenLibraryId;
      }
    }

    // Try genre groups first (most reliable: FB2 groups, LibGen parent categories)
    // Use majority voting: one vote per genre (via genreToGroup), not per unique group.
    // E.g. book with genres [Психология, Медицина, Педагогика, Игры] →
    //   groups [Наука.Образование, Наука.Образование, Наука.Образование, Проза] → science wins 3:1.
    if (genreGroups && genreGroups.length > 0) {
      // Collect per-genre group votes (duplicates = more votes for that library)
      // Check genre-level overrides first (e.g. "Путешествия и география" → humanities)
      const votes = new Map<number, number>(); // libraryId → vote count
      const miscId = this.slugToId.get('misc') || null;

      if (genreToGroup && genreToGroup.size > 0) {
        for (const [genre, group] of genreToGroup) {
          const overrideSlug = GENRE_VOTE_OVERRIDE[genre];
          const slug = overrideSlug || GENRE_GROUP_TO_LIBRARY[group];
          if (!slug) continue;
          const id = this.slugToId.get(slug);
          if (id) votes.set(id, (votes.get(id) || 0) + 1);
        }
      } else {
        for (const group of genreGroups) {
          const slug = GENRE_GROUP_TO_LIBRARY[group];
          if (!slug) continue;
          const id = this.slugToId.get(slug);
          if (id) votes.set(id, (votes.get(id) || 0) + 1);
        }
      }

      if (votes.size > 0) {
        let bestId = 0, bestCount = 0;
        const fictionId = this.slugToId.get('fiction');
        for (const [id, count] of votes) {
          if (count > bestCount) {
            bestId = id; bestCount = count;
          } else if (count === bestCount) {
            // On tie: misc loses to anything, fiction loses to non-fiction/non-misc
            const bestIsMisc = bestId === miscId;
            const bestIsFiction = bestId === fictionId;
            const curIsMisc = id === miscId;
            if (bestIsMisc && !curIsMisc) {
              bestId = id;
            } else if (bestIsFiction && !curIsMisc) {
              bestId = id;
            }
          }
        }
        return bestId;
      }
    }

    // Try individual genre names (for genres without group, e.g. "Наука. Образование" subgenres)
    if (genres) {
      for (const name of genres) {
        const slug = GENRE_NAME_TO_LIBRARY[name];
        if (slug) {
          const id = this.slugToId.get(slug);
          if (id) return id;
        }
      }
    }

    // Try keywords (for UPPER_CASE tags like PYTHON, ФИЗИКА, SQL)
    if (keywords) {
      for (const kw of keywords) {
        const upper = kw.toUpperCase();
        // Exact match first
        const slug = KEYWORD_TO_LIBRARY[upper];
        if (slug) {
          const id = this.slugToId.get(slug);
          if (id) return id;
        }
        // Partial match: check if the tag contains a known keyword (min 3 chars to avoid false positives)
        for (const [pattern, pSlug] of Object.entries(KEYWORD_TO_LIBRARY)) {
          if (pattern.length >= 3 && upper.includes(pattern)) {
            const id = this.slugToId.get(pSlug);
            if (id) return id;
          }
        }
      }
    }

    return this.defaultLibraryId;
  }
}

// ─── Language filter ─────────────────────────────────────────────────────────
// Only accept Russian-language books. If language is not set explicitly,
// check title/description for Cyrillic characters.

const CYRILLIC_RE = /[а-яА-ЯёЁ]/;

function isRussianBook(book: ImportedBook): boolean {
  // Explicit language tag
  if (book.language) {
    return book.language === 'ru';
  }
  // No language — check title and description for Cyrillic
  if (book.title && CYRILLIC_RE.test(book.title)) return true;
  if (book.description && CYRILLIC_RE.test(book.description)) return true;
  // No Cyrillic found anywhere — skip
  return false;
}

// ─── Year sanitization ──────────────────────────────────────────────────────

const CURRENT_YEAR = new Date().getFullYear();

/** Return a plausible year or null. Fixes typos like 22011→2011, 20217→2017. */
export function sanitizeYear(year: number | null | undefined): number | null {
  if (year == null || year === 0) return null;
  // Try fixing obvious extra-digit typos (e.g. 22011 → 2011, 20190 → 2019)
  if (year > CURRENT_YEAR) {
    const s = String(year);
    for (let i = 1; i < s.length; i++) {
      const candidate = Number(s.slice(0, i) + s.slice(i + 1));
      if (candidate >= 1000 && candidate <= CURRENT_YEAR) return candidate;
    }
    return null; // unfixable
  }
  if (year < 1000) return null;
  return year;
}

// ─── Data quality ────────────────────────────────────────────────────────────

function calcDataQuality(book: ImportedBook, languageId: number | null, publisherId: number | null, hasSeries: boolean): number {
  let score = 0;
  if (book.title) score += 15;
  if (book.authors.length > 0) score += 15;
  if (book.description) score += 15;
  if (book.year) score += 10;
  if (book.isbn) score += 10;
  if (book.coverPath) score += 10;
  if (publisherId) score += 5;
  if (book.pages) score += 5;
  if (languageId) score += 5;
  if (hasSeries) score += 5;
  if (book.rating) score += 5;
  if (book.title && /[а-яА-ЯёЁ]/.test(book.title)) score += 2;
  if (book.description && /[а-яА-ЯёЁ]/.test(book.description)) score += 3;
  return Math.min(100, score);
}

// ─── Prepared statements ─────────────────────────────────────────────────────

function createStatements(db: any) {
  return {
    insertBook: db.prepare(`
      INSERT INTO books (
        title, author, title_sort, author_sort,
        year, description, isbn,
        language_id, publisher_id, pages,
        rating, rating_count, age_restriction, cover_path,
        data_quality, primary_source_id, date_added, subjects,
        library_id,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, unixepoch(), unixepoch())
    `),
    insertMembership: db.prepare(
      `INSERT OR IGNORE INTO book_library_memberships (book_id, library_id) VALUES (?, ?)`
    ),
    insertSeriesLink: db.prepare(
      `INSERT OR IGNORE INTO book_series (book_id, series_id, series_index, position) VALUES (?, ?, ?, ?)`
    ),
    insertAuthorLink: db.prepare(
      `INSERT OR IGNORE INTO book_authors (book_id, author_id, position) VALUES (?, ?, ?)`
    ),
    insertGenreLink: db.prepare(
      `INSERT OR IGNORE INTO book_genres (book_id, genre_id) VALUES (?, ?)`
    ),
    insertTagLink: db.prepare(
      `INSERT OR IGNORE INTO book_tags (book_id, tag_id) VALUES (?, ?)`
    ),
    insertFile: db.prepare(`
      INSERT OR IGNORE INTO book_files (book_id, source_id, format, file_path, file_size, md5, is_primary, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, unixepoch())
    `),
    insertSourceInpx: db.prepare(`
      INSERT OR IGNORE INTO book_source_inpx (book_id, source_id, lib_id, folder, filename, inside_no, rate)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `),
    insertSourceFlib: db.prepare(`
      INSERT OR IGNORE INTO book_source_flib (book_id, source_id, flib_id, avg_rate, rate_count, has_annotation)
      VALUES (?, ?, ?, ?, ?, ?)
    `),
    insertSourceLibgen: db.prepare(`
      INSERT OR IGNORE INTO book_source_libgen (book_id, source_id, libgen_id, libgen_md5, topic_id, dpi, color, searchable)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `),
    insertSourceCatalog: db.prepare(`
      INSERT OR IGNORE INTO book_source_catalog (book_id, source_id, catalog_id, match_score, match_method)
      VALUES (?, ?, ?, ?, ?)
    `),
    updateCoverPath: db.prepare(`UPDATE books SET cover_path = ? WHERE id = ?`),
    // Merge: fill blank fields from a new source (never overwrite existing non-null values)
    // Uses named params — better-sqlite3 doesn't support reuse of ?N numbered placeholders
    mergeBook: db.prepare(`
      UPDATE books SET
        description  = CASE WHEN (description IS NULL OR description = '') THEN @description ELSE description END,
        cover_path   = CASE WHEN cover_path IS NULL THEN @cover_path ELSE cover_path END,
        isbn         = CASE WHEN isbn IS NULL THEN @isbn ELSE isbn END,
        rating       = CASE WHEN (rating IS NULL OR rating = 0) THEN @rating ELSE rating END,
        rating_count = CASE WHEN rating_count IS NULL THEN @rating_count ELSE rating_count END,
        pages        = CASE WHEN (pages IS NULL OR pages = 0) THEN @pages ELSE pages END,
        year         = CASE WHEN year IS NULL THEN @year ELSE year END,
        publisher_id = CASE WHEN publisher_id IS NULL THEN @publisher_id ELSE publisher_id END,
        language_id  = CASE WHEN language_id IS NULL THEN @language_id ELSE language_id END,
        data_quality = MAX(data_quality, @data_quality),
        updated_at   = unixepoch()
      WHERE id = @id
    `),
  };
}

// ─── Multi-row INSERT for junction tables ────────────────────────────────────
// Reduces ~30,000 individual stmt.run() calls per batch to ~60 bulk INSERTs.
// `buf` is a flat array: [bookId, enumId, ...extraCols, bookId, enumId, ...extraCols, ...]
// `cols` is the number of columns per row (2 for genres/tags, 3 for authors).

const JUNCTION_CHUNK = 500; // rows per INSERT statement

// Cache prepared statements for common chunk sizes to avoid re-preparing SQL
const _junctionStmtCache = new Map<string, any>();

function bulkInsertJunction(db: any, table: string, colsDef: string, buf: number[], cols: number): void {
  if (buf.length === 0) return;
  const placeholder = '(' + '?,'.repeat(cols - 1) + '?)';
  const chunkValues = JUNCTION_CHUNK * cols;

  for (let i = 0; i < buf.length; i += chunkValues) {
    const end = Math.min(i + chunkValues, buf.length);
    const rowCount = (end - i) / cols;

    // Cache key: table + row count (most chunks are JUNCTION_CHUNK, last may differ)
    const cacheKey = `${table}:${rowCount}`;
    let stmt = _junctionStmtCache.get(cacheKey);
    if (!stmt) {
      const sql = `INSERT OR IGNORE INTO ${table} ${colsDef} VALUES ` +
        (placeholder + ',').repeat(rowCount - 1) + placeholder;
      stmt = db.prepare(sql);
      _junctionStmtCache.set(cacheKey, stmt);
    }

    stmt.run(...buf.slice(i, end));
  }
}

// ─── Import performance: drop heavy indexes before bulk insert ──────────────
// Indexes needed during import (dedup is in-memory, but INSERT OR IGNORE on
// junction tables still needs UNIQUE constraints — those are auto-indexes, not
// listed here). We only drop the "read-optimized" indexes that slow down writes.

const IMPORT_DROP_INDEXES = [
  // books table — list/sort indexes not needed during import
  'idx_books_data_quality',
  'idx_books_list_by_date',
  'idx_books_list_by_title',
  'idx_books_list_by_year',
  'idx_books_active_updated',
  'idx_books_active_dateadded',
  'idx_books_active_title',
  'idx_books_active_author',
  'idx_books_active',
  // book_files — path index not needed during import
  'idx_bf_path',
];

// Matching CREATE statements to rebuild after import
const IMPORT_RECREATE_INDEXES = [
  `CREATE INDEX idx_books_data_quality ON books(data_quality)`,
  `CREATE INDEX idx_books_list_by_date ON books(date_added DESC, id) WHERE deleted_at IS NULL`,
  `CREATE INDEX idx_books_list_by_title ON books(title, id) WHERE deleted_at IS NULL`,
  `CREATE INDEX idx_books_list_by_year ON books(year DESC, id) WHERE deleted_at IS NULL`,
  `CREATE INDEX idx_books_active_updated   ON books(updated_at) WHERE deleted_at IS NULL`,
  `CREATE INDEX idx_books_active_dateadded ON books(date_added) WHERE deleted_at IS NULL`,
  `CREATE INDEX idx_books_active_title     ON books(title) WHERE deleted_at IS NULL`,
  `CREATE INDEX idx_books_active_author    ON books(author, title) WHERE deleted_at IS NULL`,
  `CREATE INDEX idx_books_active ON books(id) WHERE deleted_at IS NULL`,
  `CREATE INDEX idx_bf_path ON book_files(file_path)`,
];

function dropImportIndexes(db: any, log: (msg: string) => void): void {
  let dropped = 0;
  for (const name of IMPORT_DROP_INDEXES) {
    try { db.exec(`DROP INDEX IF EXISTS ${name}`); dropped++; } catch {}
  }
  log(`dropped ${dropped} non-essential indexes for fast import`);
}

function recreateImportIndexes(db: any, log: (msg: string) => void): void {
  let created = 0;
  for (const sql of IMPORT_RECREATE_INDEXES) {
    try { db.exec(sql); created++; } catch {}
  }
  log(`recreated ${created} indexes`);
}

// ─── Worker process spawning ─────────────────────────────────────────────────
// Uses indirect require/eval to prevent Turbopack from tracing fork() paths.

function spawnImportWorker(sourceId: number, options: any) {
  /* eslint-disable @typescript-eslint/no-require-imports, no-eval */
  const cp = eval("require")('node:child_process');
  const p = eval("require")('node:path');
  const workerPath = p.resolve(p.join(process.cwd(), 'src', 'services', 'importWorker.ts'));
  return cp.fork(workerPath, [], {
    execArgv: ['--import', 'tsx'],
    env: { ...process.env, IMPORT_WORKER_DATA: JSON.stringify({ sourceId, options }) },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
  /* eslint-enable */
}

// ─── Import orchestration ───────────────────────────────────────────────────

export const importService = {

  /** Cancel a running import for the given source.
   *  Uses DB job status as the signalling channel (survives Next.js HMR). */
  cancelImport(sourceId: number): boolean {
    const db = getDb();
    const job = db.prepare(
      `SELECT id FROM import_jobs WHERE source_id = ? AND status = 'running' ORDER BY id DESC LIMIT 1`
    ).get(sourceId) as { id: number } | undefined;
    if (!job) return false;
    db.prepare(`UPDATE import_jobs SET status = 'cancelling' WHERE id = ?`).run(job.id);
    console.log(`[Import ${sourceId}] cancellation requested (job ${job.id})`);
    return true;
  },

  /**
   * Spawn import in a worker process (frees the main thread for API requests).
   * Falls back to inline execution if worker spawn fails.
   */
  runImport(
    sourceId: number,
    options?: ScanOptions & { jobId?: number },
  ): Promise<ImportJob> {
    const source = sourceService.findById(sourceId);
    if (!source) throw new Error(`Source not found: ${sourceId}`);

    const jobId = options?.jobId;

    try {
      const child = spawnImportWorker(sourceId, options);

      console.log(`[Import ${sourceId}] worker process spawned (pid ${child.pid})`);

      child.on('exit', (code: number | null, signal: string | null) => {
        if (code !== 0 && jobId) {
          console.error(`[Import ${sourceId}] worker exited with code ${code}`);
          try {
            const db = getDb();
            db.prepare(
              `UPDATE import_jobs SET status = 'failed', error_log = ?, completed_at = unixepoch()
               WHERE id = ? AND status IN ('running', 'pending')`
            ).run(
              `Worker process crashed (exit code ${code}${signal ? `, signal ${signal}` : ''})`,
              jobId,
            );
            sourceService.updateSyncStatus(sourceId, 'error', undefined, 'Import worker crashed');
          } catch {}
        }
      });

      child.on('error', (err: Error) => {
        console.error(`[Import ${sourceId}] worker spawn error:`, err.message);
      });

      // Disconnect IPC so parent doesn't wait for child to exit
      child.unref();

    } catch (err: any) {
      // fork() itself failed (tsx not available, etc.) — fall back to inline
      console.warn(`[Import ${sourceId}] worker spawn failed (${err.message}), running inline`);
      this._executeImport(sourceId, options).catch(() => {});
    }

    return Promise.resolve(
      jobId ? sourceService.getJob(jobId)! : sourceService.createJob(sourceId)
    );
  },

  /**
   * Execute the full import in the current process.
   * Called directly by importWorker.ts (worker process).
   */
  async _executeImport(
    sourceId: number,
    options?: ScanOptions & { jobId?: number },
  ): Promise<ImportJob> {
    const source = sourceService.findById(sourceId);
    if (!source) throw new Error(`Source not found: ${sourceId}`);

    const importer = getImporter(source.type);
    const db = getDb();

    const job = options?.jobId
      ? sourceService.getJob(options.jobId)!
      : sourceService.createJob(sourceId);
    const jobId = job.id;

    // Prepared statement to check cancellation flag (set via cancelImport → DB)
    const checkCancel = db.prepare(
      `SELECT status FROM import_jobs WHERE id = ?`
    );
    const isCancelled = () => {
      const row = checkCancel.get(jobId) as { status: string } | undefined;
      return row?.status === 'cancelling';
    };

    sourceService.updateSyncStatus(sourceId, 'syncing');
    sourceService.updateJob(jobId, {
      status: 'running',
      startedAt: Math.floor(Date.now() / 1000),
    });

    // Pre-create caches and statements
    const t0 = Date.now();
    const logStage = (msg: string) => console.log(`[Import ${sourceId}] ${fmtElapsed(Date.now() - t0)} — ${msg}`);

    // ── Performance pragmas for bulk import ──
    const prevCacheSize = (db.pragma('cache_size') as any[])[0]?.cache_size;
    const prevSynchronous = (db.pragma('synchronous') as any[])[0]?.synchronous;
    db.pragma('foreign_keys = OFF');
    db.pragma('cache_size = -200000');   // 200MB page cache
    db.pragma('synchronous = OFF');      // skip fsync — safe within WAL + single writer
    db.pragma('temp_store = MEMORY');
    db.pragma('mmap_size = 1073741824');     // 1GB memory-mapped I/O — bypass page cache on SSD
    db.pragma('wal_autocheckpoint = 0');     // defer checkpoint to end of import

    logStage('preloading EnumCache...');
    const enumCache = new EnumCache(db);
    logStage('preloading FastDedup...');
    const dedup = new FastDedup(db);
    logStage('preparing statements...');
    const stmts = createStatements(db);
    const libraryRouter = new LibraryRouter(db);

    // Drop non-essential indexes to speed up INSERTs
    dropImportIndexes(db, logStage);
    logStage('caches ready, connecting to source...');

    // Duplicate logger
    const dataDir = join(process.cwd(), 'data');
    mkdirSync(dataDir, { recursive: true });
    const logPath = join(dataDir, `duplicates-source${sourceId}-${Date.now()}.log`);
    const dupLogger = new DupLogger(logPath);

    let added = 0;
    let updated = 0;
    let duplicates = 0;
    let skippedLang = 0;
    let errors = 0;
    let processed = 0;
    let totalItems = 0;
    const errorLog: string[] = [];
    let lastProgressUpdate = Date.now();
    let lastLogTime = Date.now();
    let batchCount = 0;

    // Collect FTS data to insert after main import
    const ftsBuffer: { id: number; title: string; author: string; series: string }[] = [];

    // Use onProgress to capture totalItems from importers that know the total
    const scanOptions: ScanOptions = {
      ...options,
      onProgress: (_processed, total) => {
        if (total > 0 && totalItems === 0) totalItems = total;
      },
    };

    try {
      const batch: ImportedBook[] = [];

      logStage('scanning source...');
      for await (const book of importer.scan(sourceId, source.config, scanOptions)) {
        batch.push(book);
        processed++;

        if (batch.length >= BATCH_SIZE) {
          batchCount++;
          const batchT0 = Date.now();
          const result = await this._processBatch(db, source, batch, stmts, enumCache, dedup, dupLogger, libraryRouter, ftsBuffer);
          added += result.added;
          updated += result.updated;
          duplicates += result.duplicates;
          skippedLang += result.skippedLang;
          errors += result.errors;
          if (result.errorLog.length > 0) errorLog.push(...result.errorLog);
          batch.length = 0;

          const now = Date.now();
          if (now - lastProgressUpdate >= PROGRESS_INTERVAL_MS) {
            sourceService.updateJob(jobId, {
              processedItems: processed,
              totalItems: totalItems || undefined,
              added, updated, duplicates, errors,
            });
            lastProgressUpdate = now;
          }

          // Periodic console log with stats and speed
          if (now - lastLogTime >= LOG_INTERVAL_MS) {
            const elapsed = now - t0;
            const speed = Math.round(processed / (elapsed / 1000));
            const pct = totalItems > 0 ? ` (${Math.round(processed / totalItems * 100)}%)` : '';
            const batchMs = now - batchT0;
            const langNote = skippedLang > 0 ? `, ${skippedLang.toLocaleString()} non-ru` : '';
            logStage(
              `batch #${batchCount}: ${processed.toLocaleString()}${pct} processed, ` +
              `+${added.toLocaleString()} new, ${duplicates.toLocaleString()} dup${langNote}, ` +
              `${errors} err | ${speed} кн/с | batch ${batchMs}ms`
            );
            lastLogTime = now;
          }

          // Check cancellation flag in DB
          if (isCancelled()) {
            logStage('CANCELLED by user');
            break;
          }

          await yieldToEventLoop();
        }
      }

      const cancelled = isCancelled();

      // Process remaining (skip if cancelled)
      if (batch.length > 0 && !cancelled) {
        batchCount++;
        const result = await this._processBatch(db, source, batch, stmts, enumCache, dedup, dupLogger, libraryRouter, ftsBuffer);
        added += result.added;
        updated += result.updated;
        duplicates += result.duplicates;
        skippedLang += result.skippedLang;
        errors += result.errors;
        if (result.errorLog.length > 0) errorLog.push(...result.errorLog);
      }

      const langSummary = skippedLang > 0 ? `, ${skippedLang.toLocaleString()} non-ru skipped` : '';
      logStage(
        `scan ${cancelled ? 'stopped' : 'complete'}: ${processed.toLocaleString()} processed in ${batchCount} batches, ` +
        `+${added.toLocaleString()} new, ${duplicates.toLocaleString()} dup${langSummary}, ${errors} err`
      );

      // ── Bulk FTS insert (deferred — much faster than per-row) ──
      if (ftsBuffer.length > 0) {
        logStage(`building FTS index for ${ftsBuffer.length.toLocaleString()} books...`);
        const insertFts = db.prepare(
          `INSERT INTO books_fts (rowid, title, author_text, series_text) VALUES (?, ?, ?, ?)`
        );
        const FTS_BATCH = 10000;
        for (let i = 0; i < ftsBuffer.length; i += FTS_BATCH) {
          const chunk = ftsBuffer.slice(i, i + FTS_BATCH);
          db.transaction(() => {
            for (const row of chunk) {
              try {
                insertFts.run(row.id, row.title, row.author, row.series);
              } catch { /* FTS may fail on edge cases */ }
            }
          })();
          if (i % 50000 === 0 && i > 0) {
            logStage(`FTS: ${i.toLocaleString()} / ${ftsBuffer.length.toLocaleString()}`);
          }
          await yieldToEventLoop();
        }
        logStage('FTS index built.');
      }

      // Recreate indexes dropped before import
      logStage('rebuilding indexes...');
      recreateImportIndexes(db, logStage);

      // Restore pragmas
      db.pragma('wal_checkpoint(TRUNCATE)');   // flush WAL to main DB
      db.pragma('foreign_keys = ON');
      db.pragma(`synchronous = ${prevSynchronous}`);
      db.pragma(`cache_size = ${prevCacheSize}`);
      db.pragma('ANALYZE');                    // update query planner stats
      logStage('finalizing...');

      const dupCount = dupLogger.finish();
      const logNote = dupCount > 0 ? `\nЛог дубликатов: ${logPath}` : '';
      const cancelNote = cancelled ? '\nИмпорт остановлен пользователем' : '';

      const finalStatus = cancelled ? 'cancelled' : 'completed';

      sourceService.updateJob(jobId, {
        status: finalStatus,
        processedItems: processed,
        totalItems: cancelled ? totalItems || processed : processed,
        added, updated, duplicates, errors,
        errorLog: ((errorLog.length > 0 ? errorLog.join('\n') : '') + logNote + cancelNote) || null,
        completedAt: Math.floor(Date.now() / 1000),
      });

      sourceService.updateSyncStatus(sourceId, cancelled ? 'active' : 'active', added);
      const finalLang = skippedLang > 0 ? `, ${skippedLang.toLocaleString()} non-ru` : '';
      logStage(`${cancelled ? 'CANCELLED' : 'DONE'} — ${added.toLocaleString()} added, ${duplicates.toLocaleString()} dup${finalLang}, ${errors} err, total ${fmtElapsed(Date.now() - t0)}`);

      // Recompute library filter cache so UI doesn't block on heavy COUNT queries
      if (added > 0) {
        logStage('recomputing library filter cache...');
        try { bookService.recomputeFilterCache(); } catch (e: any) {
          logStage(`filter cache recompute failed: ${e.message}`);
        }
      }

    } catch (e: any) {
      logStage(`FAILED — ${e.message}`);
      try { recreateImportIndexes(db, logStage); } catch {}
      try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch {}
      db.pragma('foreign_keys = ON');
      db.pragma(`synchronous = ${prevSynchronous}`);
      db.pragma(`cache_size = ${prevCacheSize}`);
      dupLogger.finish();
      sourceService.updateJob(jobId, {
        status: 'failed',
        processedItems: processed,
        added, updated, duplicates, errors,
        errorLog: `Fatal: ${e.message}\n${errorLog.join('\n')}`,
        completedAt: Math.floor(Date.now() / 1000),
      });

      sourceService.updateSyncStatus(sourceId, 'error', undefined, e.message);
    }

    return sourceService.getJob(jobId)!;
  },

  async _processBatch(
    db: any,
    source: Source,
    books: ImportedBook[],
    stmts: ReturnType<typeof createStatements>,
    enumCache: EnumCache,
    dedup: FastDedup,
    dupLogger: DupLogger,
    libraryRouter: LibraryRouter,
    ftsBuffer: { id: number; title: string; author: string; series: string }[],
  ): Promise<{ added: number; updated: number; duplicates: number; skippedLang: number; errors: number; errorLog: string[] }> {
    let added = 0;
    let updated = 0;
    let duplicates = 0;
    let skippedLang = 0;
    let errors = 0;
    const errorLog: string[] = [];

    // Compute timestamp once per batch instead of per book
    const nowSec = Math.floor(Date.now() / 1000);

    // ── Per-batch profiling accumulators (ms) ──
    let tDedup = 0, tNorm = 0, tInsertBook = 0, tInsertFile = 0;
    let tSourceLink = 0, tEnumLookup = 0, tDupMerge = 0;
    let tJunction = 0, tTransaction = 0;
    let totalAuthorLinks = 0, totalGenreLinks = 0, totalTagLinks = 0;

    // Split into sub-batches for transaction grouping
    const SUB_BATCH = 5000;
    for (let si = 0; si < books.length; si += SUB_BATCH) {
      const subBooks = books.slice(si, si + SUB_BATCH);

    // ── Junction buffers: collect all links, bulk INSERT after per-book loop ──
    const authorBuf: number[] = [];   // [bookId, authorId, position, ...]
    const genreBuf: number[] = [];    // [bookId, genreId, ...]
    const tagBuf: number[] = [];      // [bookId, tagId, ...]

    const txT0 = performance.now();
    db.transaction(() => {
      for (const book of subBooks) {
        try {
          // ── Language filter (Russian only) ──
          if (!isRussianBook(book)) {
            skippedLang++;
            continue;
          }

          // ── Dedup check ──
          let _t = performance.now();
          const match = dedup.check(book, source.id);
          tDedup += performance.now() - _t;

          if (match) {
            duplicates++;
            dupLogger.log(book, match);
            const matchId = match.bookId;

            // 1. Attach file from new source
            _t = performance.now();
            try {
              stmts.insertFile.run(
                matchId, source.id, book.format.toLowerCase(),
                book.filePath, book.fileSize || null, book.md5 || null,
                0, // not primary
              );
            } catch { /* file already exists */ }
            tInsertFile += performance.now() - _t;

            // 2. Attach source-specific link (so future imports match by ID)
            _t = performance.now();
            try {
              const meta = book.sourceMetadata || {};
              switch (source.type) {
                case 'inpx':
                  if (meta.libId) stmts.insertSourceInpx.run(matchId, source.id, meta.libId, meta.folder || null, meta.filename || null, meta.insideNo || null, meta.rate || null);
                  break;
                case 'flib':
                  if (meta.flibId) stmts.insertSourceFlib.run(matchId, source.id, meta.flibId, meta.avgRate || null, meta.rateCount || null, meta.hasAnnotation ? 1 : 0);
                  break;
                case 'libgen':
                  if (meta.libgenId) stmts.insertSourceLibgen.run(matchId, source.id, meta.libgenId, meta.libgenMd5 || null, meta.topicId || null, meta.dpi || null, meta.color ? 1 : 0, meta.searchable ? 1 : 0);
                  break;
                case 'catalog_db':
                  if (meta.catalogId) stmts.insertSourceCatalog.run(matchId, source.id, meta.catalogId, meta.matchScore || null, meta.matchMethod || null);
                  break;
              }
            } catch { /* source link already exists */ }
            tSourceLink += performance.now() - _t;

            // 3. Merge metadata: fill blank fields, never overwrite
            //    Only if titles match exactly (normalized) — prevents pollution from
            //    fuzzy false positives where different books share similar title+author.
            _t = performance.now();
            const titlesMatch = book.title && match.title
              && normText(book.title) === normText(match.title);
            if (titlesMatch) {
              const languageId = book.language ? enumCache.languageId(book.language) : null;
              const publisherId = book.publisher ? enumCache.publisherId(book.publisher) : null;
              const quality = calcDataQuality(book, languageId, publisherId, !!book.series);
              stmts.mergeBook.run({
                description: book.description || null,
                cover_path: book.coverPath || null,
                isbn: book.isbn || null,
                rating: book.rating || null,
                rating_count: book.ratingCount || null,
                pages: book.pages || null,
                year: sanitizeYear(book.year),
                publisher_id: publisherId,
                language_id: languageId,
                data_quality: quality,
                id: matchId,
              });
              // Merge series into book_series junction (INSERT OR IGNORE — don't overwrite position 1)
              if (book.series) {
                stmts.insertSeriesLink.run(
                  matchId, enumCache.seriesId(book.series), book.seriesIndex ?? null, 1
                );
              }
            }
            tDupMerge += performance.now() - _t;

            // NOTE: Do NOT merge junction records (authors/genres/tags) from duplicates.
            // INSERT OR IGNORE would ADD the duplicate's genres/authors to the original,
            // polluting its metadata (e.g., a romance novel's genres on a programming book).

            // Save cover for duplicate if it doesn't have one yet
            if (book.coverData) {
              try {
                const coversDir = join(getDataDir(), 'covers');
                const coverFile = join(coversDir, `${matchId}.jpg`);
                if (!existsSync(coverFile)) {
                  if (!existsSync(coversDir)) mkdirSync(coversDir, { recursive: true });
                  writeFileSync(coverFile, book.coverData);
                }
              } catch { /* cover save failed */ }
            }

            // Also register source-specific keys in dedup so subsequent dups match by ID
            dedup.register(book, source.id, matchId);
            updated++;
            continue;
          }

          // ── Build genre display→fb2Code map (for INPX sources that supply both) ──
          const genreToFb2Code = new Map<string, string>();
          if (book.genreFb2Codes && book.genres) {
            for (let i = 0; i < book.genres.length && i < book.genreFb2Codes.length; i++) {
              genreToFb2Code.set(book.genres[i], book.genreFb2Codes[i]);
            }
          }

          // ── Normalize genres (split hierarchical, filter junk, extract tag-like entries) ──
          _t = performance.now();
          let norm: ReturnType<typeof normalizeBookGenres>;
          if (source.type === 'catalog_db' && book.genres && book.genres.length > 0) {
            // catalogDb has free-form tags as genres — apply curated mapping
            const catNorm = normalizeCatalogGenres(book.genres);
            const genreNames = catNorm.genres.map(g => g.genre);
            const genreGroups = [...new Set(catNorm.genres.map(g => g.group))];
            const genreToGroup = new Map<string, string>();
            for (const g of catNorm.genres) genreToGroup.set(g.genre, g.group);
            const allTags = [...(book.keywords || []), ...catNorm.tags];
            norm = { genres: genreNames, genreGroups, tags: allTags, genreToGroup };
          } else {
            norm = normalizeBookGenres(book.genres, book.genreGroups, book.keywords);
          }
          tNorm += performance.now() - _t;

          // ── Create new book ──
          _t = performance.now();
          const languageId = book.language ? enumCache.languageId(book.language) : null;
          const publisherId = book.publisher ? enumCache.publisherId(book.publisher) : null;
          const primaryAuthor = book.authors[0] || null;

          const quality = calcDataQuality(book, languageId, publisherId, !!book.series);
          const libraryId = libraryRouter.resolve(norm.genreGroups, norm.genres, norm.tags, norm.genreToGroup);

          const result = stmts.insertBook.run(
            book.title,
            primaryAuthor,
            naturalSortKey(book.title),
            naturalSortKey(primaryAuthor),
            sanitizeYear(book.year),
            book.description || null,
            book.isbn || null,
            languageId,
            publisherId,
            book.pages || null,
            book.rating || null,
            book.ratingCount || null,
            null, // age_restriction
            book.coverPath || null,
            quality,
            source.id,
            nowSec,
            book.subjects ? JSON.stringify(book.subjects) : null,
            libraryId,
          );
          tInsertBook += performance.now() - _t;

          const bookId = result.lastInsertRowid as number;
          stmts.insertMembership.run(bookId, libraryId);
          if (book.series) {
            stmts.insertSeriesLink.run(
              bookId, enumCache.seriesId(book.series), book.seriesIndex ?? null, 1
            );
          }
          added++;

          // ── Save cover to disk if present ──
          if (book.coverData) {
            try {
              const coversDir = join(getDataDir(), 'covers');
              if (!existsSync(coversDir)) mkdirSync(coversDir, { recursive: true });
              const coverFile = join(coversDir, `${bookId}.jpg`);
              writeFileSync(coverFile, book.coverData);
              stmts.updateCoverPath.run(`/api/covers/${bookId}`, bookId);
            } catch (err) {
              console.error(`[Import] cover save failed for "${book.title}":`, err);
            }
          }

          // Buffer junction records for bulk insert
          _t = performance.now();
          for (let i = 0; i < book.authors.length; i++) {
            if (!book.authors[i]) continue;
            authorBuf.push(bookId, enumCache.authorId(book.authors[i]), i);
          }
          if (norm.genres.length > 0) {
            for (const genre of norm.genres) {
              if (!genre) continue;
              genreBuf.push(bookId, enumCache.genreId(
                genre,
                norm.genreToGroup.get(genre),
                genreToFb2Code.get(genre),
              ));
            }
          }
          if (norm.tags.length > 0) {
            for (const tag of norm.tags) {
              if (!tag) continue;
              tagBuf.push(bookId, enumCache.tagId(tag));
            }
          }
          tEnumLookup += performance.now() - _t;

          // Primary file
          _t = performance.now();
          stmts.insertFile.run(
            bookId, source.id, book.format.toLowerCase(),
            book.filePath, book.fileSize || null, book.md5 || null,
            1, // primary
          );
          tInsertFile += performance.now() - _t;

          // Defer FTS — will be bulk-inserted after all batches (ё→е normalized)
          ftsBuffer.push({
            id: bookId,
            title: normalizeYo(book.title),
            author: normalizeYo(primaryAuthor || ''),
            series: normalizeYo(book.series || ''),
          });

          // Source-specific link
          _t = performance.now();
          const meta = book.sourceMetadata || {};
          switch (source.type) {
            case 'inpx':
              if (meta.libId) {
                stmts.insertSourceInpx.run(
                  bookId, source.id, meta.libId, meta.folder || null,
                  meta.filename || null, meta.insideNo || null, meta.rate || null,
                );
              }
              break;
            case 'flib':
              if (meta.flibId) {
                stmts.insertSourceFlib.run(
                  bookId, source.id, meta.flibId,
                  meta.avgRate || null, meta.rateCount || null,
                  meta.hasAnnotation ? 1 : 0,
                );
              }
              break;
            case 'libgen':
              if (meta.libgenId) {
                stmts.insertSourceLibgen.run(
                  bookId, source.id, meta.libgenId, meta.libgenMd5 || null,
                  meta.topicId || null, meta.dpi || null,
                  meta.color ? 1 : 0, meta.searchable ? 1 : 0,
                );
              }
              break;
            case 'catalog_db':
              if (meta.catalogId) {
                stmts.insertSourceCatalog.run(
                  bookId, source.id, meta.catalogId,
                  meta.matchScore || null, meta.matchMethod || null,
                );
              }
              break;
          }
          tSourceLink += performance.now() - _t;

          // Register in dedup cache
          dedup.register(book, source.id, bookId);

        } catch (e: any) {
          errors++;
          if (errorLog.length < 100) {
            errorLog.push(`Error importing "${book.title}": ${e.message}`);
          }
        }
      }

      // ── Bulk INSERT junction records (much fewer SQL calls than per-item) ──
      const jT0 = performance.now();
      totalAuthorLinks += authorBuf.length / 3;
      totalGenreLinks += genreBuf.length / 2;
      totalTagLinks += tagBuf.length / 2;
      bulkInsertJunction(db, 'book_authors', '(book_id, author_id, position)', authorBuf, 3);
      bulkInsertJunction(db, 'book_genres', '(book_id, genre_id)', genreBuf, 2);
      bulkInsertJunction(db, 'book_tags', '(book_id, tag_id)', tagBuf, 2);
      tJunction += performance.now() - jT0;
    })();
    tTransaction += performance.now() - txT0;

      // Yield between sub-batches to let event loop process other requests
      if (si + SUB_BATCH < books.length) {
        await yieldToEventLoop();
      }
    }

    // ── Profile log ──
    const total = tDedup + tNorm + tInsertBook + tInsertFile + tSourceLink + tEnumLookup + tDupMerge + tJunction;
    const pct = (v: number) => total > 0 ? Math.round(v / total * 100) : 0;
    console.log(
      `  [Profile] ${books.length} books, ${added} new, ${duplicates} dup | TX ${Math.round(tTransaction)}ms\n` +
      `    dedup:${Math.round(tDedup)}ms(${pct(tDedup)}%) norm:${Math.round(tNorm)}ms(${pct(tNorm)}%) ` +
      `insertBook:${Math.round(tInsertBook)}ms(${pct(tInsertBook)}%) insertFile:${Math.round(tInsertFile)}ms(${pct(tInsertFile)}%)\n` +
      `    sourceLink:${Math.round(tSourceLink)}ms(${pct(tSourceLink)}%) enum:${Math.round(tEnumLookup)}ms(${pct(tEnumLookup)}%) ` +
      `dupMerge:${Math.round(tDupMerge)}ms(${pct(tDupMerge)}%) junction:${Math.round(tJunction)}ms(${pct(tJunction)}%)\n` +
      `    authorLinks:${totalAuthorLinks} genreLinks:${totalGenreLinks} tagLinks:${totalTagLinks}`
    );

    return { added, updated, duplicates, skippedLang, errors, errorLog };
  },
};
