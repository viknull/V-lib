// ─── Bounded enum cache ─────────────────────────────────────────────────────
//
// Importing a large catalog used to preload every enum table into JavaScript.
// A million-book catalog can have hundreds of thousands of authors, which made
// the importer spend a long time starting and retain a large heap even when an
// incoming source touched only a small subset of them. Values are now loaded
// on demand and kept in a bounded LRU cache. SQLite remains the canonical
// lookup store, while UPSERT … RETURNING resolves a new value in one statement.

const DEFAULT_MAX_ENTRIES = 100_000;

function parsePositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value || '', 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

class BoundedIdCache {
  private readonly entries = new Map<string, number>();

  constructor(private readonly maxEntries: number) {}

  get(key: string): number | undefined {
    const value = this.entries.get(key);
    if (value == null) return undefined;

    // Refresh the key so frequently used authors/genres remain resident.
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: string, value: number): void {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, value);
    if (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (oldest != null) this.entries.delete(oldest);
    }
  }

  get size(): number {
    return this.entries.size;
  }
}

class BoundedKeySet {
  private readonly entries = new Map<string, true>();

  constructor(private readonly maxEntries: number) {}

  has(key: string): boolean {
    if (!this.entries.has(key)) return false;
    this.entries.delete(key);
    this.entries.set(key, true);
    return true;
  }

  add(key: string): void {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, true);
    if (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (oldest != null) this.entries.delete(oldest);
    }
  }
}

interface ReturnedId {
  id: number;
}

interface ReturnedGenreId extends ReturnedId {
  fb2_code: string | null;
}

interface EnumCacheOptions {
  maxEntries?: number;
}

export class EnumCache {
  private authors: BoundedIdCache;
  private genres: BoundedIdCache;    // displayName → id
  private genreFb2: BoundedIdCache;  // fb2Code → id
  private genreEnrichments: BoundedKeySet;
  private series: BoundedIdCache;
  private tags: BoundedIdCache;
  private languages: BoundedIdCache;
  private publishers: BoundedIdCache;

  private stmts: {
    upsertAuthor: any;
    findGenreByFb2: any;
    upsertGenre: any;
    findGenreByName: any;
    upsertSeries: any;
    upsertTag: any;
    upsertLanguage: any;
    upsertPublisher: any;
  };

  constructor(db: any, options: EnumCacheOptions = {}) {
    const maxEntries = options.maxEntries ?? parsePositiveInt(
      process.env.BOOKLIB_ENUM_CACHE_MAX,
      DEFAULT_MAX_ENTRIES,
    );
    this.authors = new BoundedIdCache(maxEntries);
    this.genres = new BoundedIdCache(maxEntries);
    this.genreFb2 = new BoundedIdCache(maxEntries);
    this.genreEnrichments = new BoundedKeySet(maxEntries);
    this.series = new BoundedIdCache(maxEntries);
    this.tags = new BoundedIdCache(maxEntries);
    this.languages = new BoundedIdCache(maxEntries);
    this.publishers = new BoundedIdCache(maxEntries);

    this.stmts = {
      upsertAuthor: db.prepare(`
        INSERT INTO enum_authors (name) VALUES (?)
        ON CONFLICT(name) DO UPDATE SET name = excluded.name
        RETURNING id
      `),
      findGenreByFb2: db.prepare(`SELECT id FROM enum_genres WHERE fb2_code = ? LIMIT 1`),
      upsertGenre: db.prepare(`
        INSERT INTO enum_genres (name, group_name, fb2_code, parent_id) VALUES (?, ?, ?, ?)
        ON CONFLICT(name) DO UPDATE SET
          group_name = COALESCE(excluded.group_name, group_name),
          fb2_code   = COALESCE(fb2_code, excluded.fb2_code),
          parent_id  = COALESCE(parent_id, excluded.parent_id)
        RETURNING id, fb2_code
      `),
      findGenreByName: db.prepare(`SELECT id FROM enum_genres WHERE name = ? LIMIT 1`),
      upsertSeries: db.prepare(`
        INSERT INTO enum_series (name) VALUES (?)
        ON CONFLICT(name) DO UPDATE SET name = excluded.name
        RETURNING id
      `),
      upsertTag: db.prepare(`
        INSERT INTO enum_tags (name) VALUES (?)
        ON CONFLICT(name) DO UPDATE SET name = excluded.name
        RETURNING id
      `),
      upsertLanguage: db.prepare(`
        INSERT INTO enum_languages (code) VALUES (?)
        ON CONFLICT(code) DO UPDATE SET code = excluded.code
        RETURNING id
      `),
      upsertPublisher: db.prepare(`
        INSERT INTO enum_publishers (name) VALUES (?)
        ON CONFLICT(name) DO UPDATE SET name = excluded.name
        RETURNING id
      `),
    };

    console.log(`  EnumCache initialized lazily (up to ${maxEntries.toLocaleString()} entries per enum)`);
  }

  authorId(name: string): number {
    const cached = this.authors.get(name);
    if (cached != null) return cached;
    const id = this.returnId(this.stmts.upsertAuthor.get(name), `author "${name}"`);
    this.authors.set(name, id);
    return id;
  }

  genreId(name: string, groupName?: string, fb2Code?: string): number {
    const enrichmentKey = `${name}\0${groupName || ''}\0${fb2Code || ''}`;
    const cached = this.genres.get(name);
    if (cached != null) {
      if ((groupName || fb2Code) && !this.genreEnrichments.has(enrichmentKey)) {
        const parentId = groupName ? this.getParentId(groupName) : null;
        const row = this.returnGenre(this.stmts.upsertGenre.get(
          name,
          groupName || null,
          fb2Code || null,
          parentId,
        ), `genre "${name}"`);
        if (row.fb2_code) this.genreFb2.set(row.fb2_code, row.id);
        this.genreEnrichments.add(enrichmentKey);
      }
      return cached;
    }

    // A legacy catalog can describe the same FB2 code under another display
    // name. Preserve the original behavior by reusing that row first.
    if (fb2Code) {
      const existing = this.genreFb2.get(fb2Code)
        ?? (this.stmts.findGenreByFb2.get(fb2Code) as ReturnedId | undefined)?.id;
      if (existing != null) {
        this.genreFb2.set(fb2Code, existing);
        this.genres.set(name, existing);
        return existing;
      }
    }

    const parentId = groupName ? this.getParentId(groupName) : null;
    const row = this.returnGenre(this.stmts.upsertGenre.get(
      name,
      groupName || null,
      fb2Code || null,
      parentId,
    ), `genre "${name}"`);
    this.genres.set(name, row.id);
    if (groupName || fb2Code) this.genreEnrichments.add(enrichmentKey);
    if (row.fb2_code) this.genreFb2.set(row.fb2_code, row.id);
    if (fb2Code) this.genreFb2.set(fb2Code, row.id);
    return row.id;
  }

  seriesId(name: string): number {
    const cached = this.series.get(name);
    if (cached != null) return cached;
    const id = this.returnId(this.stmts.upsertSeries.get(name), `series "${name}"`);
    this.series.set(name, id);
    return id;
  }

  tagId(name: string): number {
    const cached = this.tags.get(name);
    if (cached != null) return cached;
    const id = this.returnId(this.stmts.upsertTag.get(name), `tag "${name}"`);
    this.tags.set(name, id);
    return id;
  }

  languageId(code: string): number {
    const cached = this.languages.get(code);
    if (cached != null) return cached;
    const id = this.returnId(this.stmts.upsertLanguage.get(code), `language "${code}"`);
    this.languages.set(code, id);
    return id;
  }

  publisherId(name: string): number {
    const cached = this.publishers.get(name);
    if (cached != null) return cached;
    const id = this.returnId(this.stmts.upsertPublisher.get(name), `publisher "${name}"`);
    this.publishers.set(name, id);
    return id;
  }

  private getParentId(groupName: string): number | null {
    const cached = this.genres.get(groupName);
    if (cached != null) return cached;
    const row = this.stmts.findGenreByName.get(groupName) as ReturnedId | undefined;
    if (!row) return null;
    this.genres.set(groupName, row.id);
    return row.id;
  }

  private returnId(row: ReturnedId | undefined, label: string): number {
    if (row?.id == null) throw new Error(`Failed to resolve ${label}`);
    return row.id;
  }

  private returnGenre(row: ReturnedGenreId | undefined, label: string): ReturnedGenreId {
    if (row?.id == null) throw new Error(`Failed to resolve ${label}`);
    return row;
  }
}
