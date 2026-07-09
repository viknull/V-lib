// ─── In-memory enum cache ────────────────────────────────────────────────────
// Preloads all existing enum values at startup → 0 SQL for known values.
// For new values: single INSERT OR IGNORE + SELECT (2 queries, once per unique value).

export class EnumCache {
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
