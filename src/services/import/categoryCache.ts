function transliterateSlug(text: string): string {
  const map: Record<string, string> = {
    а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'yo',ж:'zh',з:'z',и:'i',й:'y',
    к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',
    х:'h',ц:'ts',ч:'ch',ш:'sh',щ:'shch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya',
  };
  return text
    .toLowerCase()
    .replace(/[а-яё]/g, (c) => map[c] ?? c)
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80) || 'category';
}

/** In-memory cache for resolved category paths -> id (avoids repeated DB lookups within one import) */
export class CategoryCache {
  private cache = new Map<string, number>(); // "libraryId:parentId:name" -> category_id
  private slugCounters = new Map<string, number>(); // "libraryId:slug" -> counter for uniqueness

  private stmtFind: any;
  private stmtFindBySlug: any;
  private stmtInsert: any;
  private stmtSlugExists: any;

  constructor(db: any) {
    this.stmtFind = db.prepare(
      `SELECT id FROM categories WHERE library_id = ? AND parent_id IS ? AND name = ?`
    );
    this.stmtFindBySlug = db.prepare(
      `SELECT id FROM categories WHERE library_id = ? AND slug = ? LIMIT 1`
    );
    this.stmtInsert = db.prepare(
      `INSERT INTO categories (library_id, parent_id, name, slug, created_at) VALUES (?, ?, ?, ?, unixepoch())`
    );
    this.stmtSlugExists = db.prepare(
      `SELECT 1 FROM categories WHERE library_id = ? AND slug = ?`
    );
  }

  private ensureUniqueSlug(slug: string, libraryId: number): string {
    const key = `${libraryId}:${slug}`;
    let candidate = slug;
    let counter = this.slugCounters.get(key) || 2;
    while (this.stmtSlugExists.get(libraryId, candidate)) {
      candidate = `${slug}-${counter++}`;
    }
    this.slugCounters.set(key, counter);
    return candidate;
  }

  /**
   * Resolve folder path segments into a category_id, creating categories as needed.
   * Returns null if path is empty.
   */
  resolve(folderPath: string, libraryId: number): number | null {
    const parts = folderPath.split('/').filter(p => p.length > 0);
    if (parts.length === 0) return null;

    let parentId: number | null = null;

    for (const part of parts) {
      const cacheKey = `${libraryId}:${parentId}:${part}`;
      let catId = this.cache.get(cacheKey);

      if (catId == null) {
        const existing = this.stmtFind.get(libraryId, parentId, part) as { id: number } | undefined;
        if (existing) {
          catId = existing.id;
        } else {
          const slug = this.ensureUniqueSlug(transliterateSlug(part), libraryId);
          catId = this.stmtInsert.run(libraryId, parentId, part, slug).lastInsertRowid as number;
        }
        this.cache.set(cacheKey, catId);
      }

      parentId = catId;
    }

    return parentId;
  }

  /** Use a seeded category without creating filesystem-shaped category paths. */
  resolveExistingSlug(slug: string, libraryId: number): number | null {
    const row = this.stmtFindBySlug.get(libraryId, slug) as { id: number } | undefined;
    return row?.id ?? null;
  }
}
