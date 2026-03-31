import { getDb } from '@/libs/database';

/**
 * Auto-categorization service.
 * Assigns books to libraries and categories based on genres, topics, tags.
 *
 * Priority of classification sources:
 * 1. LibGen topic (hierarchical, most precise)
 * 2. Flib genre_meta + genre_desc
 * 3. Book genres/tags
 * 4. Keyword analysis from title
 */

// ─── Library slug → matching rules ──────────────────────────────────────────

interface ClassificationRule {
  librarySlug: string;
  // Match if any genre contains these patterns
  genrePatterns: RegExp[];
  // Match if any tag/keyword contains these patterns
  tagPatterns: RegExp[];
  // Match if title contains these patterns (lowest priority)
  titlePatterns: RegExp[];
  // Priority (higher = checked first)
  priority: number;
}

const RULES: ClassificationRule[] = [
  {
    librarySlug: 'security',
    genrePatterns: [/безопасность/i, /security/i, /криптограф/i, /cryptograph/i, /пентест/i, /pentest/i, /forensic/i, /форензик/i, /reverse.?engineer/i, /реверс/i, /malware/i, /owasp/i],
    tagPatterns: [/security/i, /hacking/i, /cyber/i, /infosec/i, /кибер/i],
    titlePatterns: [/безопасност/i, /security/i, /хакер/i, /hacker/i, /penetration/i],
    priority: 95,
  },
  {
    librarySlug: 'data-ai',
    genrePatterns: [/machine.?learn/i, /машинн.*обуч/i, /deep.?learn/i, /глубок.*обуч/i, /neural/i, /нейрон/i, /искусств.*интел/i, /artificial.?intel/i, /data.?scien/i, /nlp/i, /computer.?vision/i, /big.?data/i, /больши.*данн/i],
    tagPatterns: [/machine.?learn/i, /deep.?learn/i, /tensorflow/i, /pytorch/i, /ml/i, /ai\b/i, /data.?scien/i],
    titlePatterns: [/machine.?learn/i, /deep.?learn/i, /neural.?net/i, /нейрон/i, /data.?scien/i],
    priority: 90,
  },
  {
    librarySlug: 'sysadmin',
    genrePatterns: [/операционн.*систем/i, /operating.?system/i, /linux/i, /unix/i, /windows.?server/i, /сет[ьи]/i, /network/i, /tcp.*ip/i, /cisco/i, /систем.*администр/i, /system.?admin/i, /виртуализ/i, /virtualiz/i],
    tagPatterns: [/sysadmin/i, /devops/i, /linux/i, /network/i, /docker/i, /kubernetes/i],
    titlePatterns: [/linux/i, /unix/i, /cisco/i, /sysadmin/i, /network/i],
    priority: 85,
  },
  {
    librarySlug: 'programming',
    genrePatterns: [/программир/i, /programm/i, /компьютер/i, /computer/i, /software/i, /web/i, /database/i, /баз.*данн/i, /алгоритм/i, /algorithm/i, /разработ/i, /develop/i, /coding/i],
    tagPatterns: [/python/i, /java\b/i, /javascript/i, /typescript/i, /golang/i, /rust\b/i, /react/i, /angular/i, /node\.?js/i, /sql\b/i, /api\b/i, /backend/i, /frontend/i, /devops/i],
    titlePatterns: [/python/i, /java\b/i, /javascript/i, /c\+\+/i, /программир/i, /разработ/i],
    priority: 80,
  },
  {
    librarySlug: 'electronics',
    genrePatterns: [/электроник/i, /electron/i, /микроконтроллер/i, /microcontroller/i, /arduino/i, /stm32/i, /esp32/i, /fpga/i, /роботот/i, /robot/i, /радиотехн/i, /radio/i, /связ[ьи]/i, /telecomm/i, /электротехн/i],
    tagPatterns: [/arduino/i, /raspberry/i, /embedded/i, /iot\b/i, /pcb/i, /circuit/i],
    titlePatterns: [/электроник/i, /arduino/i, /raspberry/i, /микроконтроллер/i],
    priority: 75,
  },
  {
    librarySlug: 'math',
    genrePatterns: [/математик/i, /mathematic/i, /алгебр/i, /algebra/i, /геометр/i, /geometry/i, /тополог/i, /topology/i, /вероятност/i, /probability/i, /статистик/i, /statistic/i, /дискретн/i, /discrete/i, /анализ/i, /analysis/i, /числен.*метод/i, /numerical/i],
    tagPatterns: [/math/i, /algebra/i, /calculus/i, /statistic/i],
    titlePatterns: [/математик/i, /mathematic/i, /алгебр/i, /геометр/i],
    priority: 70,
  },
  {
    librarySlug: 'science',
    genrePatterns: [/физик/i, /physic/i, /хими/i, /chemistr/i, /биолог/i, /biolog/i, /астроном/i, /astronom/i, /геолог/i, /geolog/i, /научн.*популярн/i, /popular.?science/i, /механик/i, /mechanic/i, /квантов/i, /quantum/i, /термодинам/i, /thermodyn/i],
    tagPatterns: [/physics/i, /chemistry/i, /biology/i, /science/i],
    titlePatterns: [/физик/i, /physic/i, /хими/i, /биолог/i],
    priority: 65,
  },
  {
    librarySlug: 'engineering',
    genrePatterns: [/машиностр/i, /mechanical/i, /строительств/i, /construction/i, /энергетик/i, /energy/i, /транспорт/i, /transport/i, /авиаци/i, /aviation/i, /метролог/i, /metrology/i, /cad/i, /cam/i, /материаловед/i, /material/i],
    tagPatterns: [/engineering/i, /cad/i, /manufacturing/i],
    titlePatterns: [/инженер/i, /engineer/i, /машиностр/i, /строительств/i],
    priority: 60,
  },
  {
    librarySlug: 'business',
    genrePatterns: [/менеджмент/i, /management/i, /маркетинг/i, /marketing/i, /финанс/i, /finance/i, /экономик/i, /econom/i, /бизнес/i, /business/i, /предприниматель/i, /entrepreneur/i, /стартап/i, /startup/i, /инвестиц/i, /invest/i],
    tagPatterns: [/business/i, /management/i, /marketing/i, /finance/i, /agile/i],
    titlePatterns: [/бизнес/i, /business/i, /менеджмент/i, /маркетинг/i],
    priority: 55,
  },
  {
    librarySlug: 'humanities',
    genrePatterns: [/истори/i, /history/i, /философи/i, /philosoph/i, /психолог/i, /psycholog/i, /языкознан/i, /linguist/i, /право\b/i, /юридич/i, /legal/i, /law\b/i, /педагогик/i, /pedagog/i, /образован/i, /education/i],
    tagPatterns: [/history/i, /philosophy/i, /psychology/i, /linguistics/i],
    titlePatterns: [/истори/i, /history/i, /философи/i, /психолог/i],
    priority: 50,
  },
  {
    librarySlug: 'fiction',
    genrePatterns: [/фантастик/i, /fantasy/i, /sci.?fi/i, /детектив/i, /detective/i, /триллер/i, /thriller/i, /роман/i, /novel/i, /проз[аы]/i, /prose/i, /биограф/i, /biograph/i, /мемуар/i, /memoir/i, /литератур/i, /fiction/i, /любовн/i, /romance/i, /приключен/i, /adventure/i, /поэзи/i, /poetry/i],
    tagPatterns: [/fiction/i, /novel/i, /fantasy/i, /sci.?fi/i],
    titlePatterns: [], // Title matching is unreliable for fiction
    priority: 45,
  },
  {
    librarySlug: 'misc',
    genrePatterns: [/справочник/i, /reference/i, /энциклопед/i, /encycloped/i, /словар/i, /dictionary/i, /домоводств/i, /кулинар/i, /cook/i, /рукодел/i, /дизайн/i, /design/i, /искусств/i, /art\b/i, /музык/i, /music/i, /фото/i, /photo/i, /религи/i, /religio/i, /эзотерик/i, /esoteric/i, /детск/i, /child/i, /журнал/i, /magazine/i, /периодик/i, /periodical/i],
    tagPatterns: [/hobby/i, /cooking/i, /design/i, /art\b/i],
    titlePatterns: [],
    priority: 40,
  },
];

// Sort by priority descending
RULES.sort((a, b) => b.priority - a.priority);

// ─── Topic mapping (LibGen topics → library slugs) ──────────────────────────

const TOPIC_TO_LIBRARY: [RegExp, string][] = [
  [/^Компьютеры\\Безопасность/i, 'security'],
  [/^Компьютеры\\Кибернетика\\ИИ/i, 'data-ai'],
  [/^Компьютеры\\Операционные системы/i, 'sysadmin'],
  [/^Компьютеры\\Сети/i, 'sysadmin'],
  [/^Компьютеры/i, 'programming'],
  [/^Математика/i, 'math'],
  [/^Физика/i, 'science'],
  [/^Химия/i, 'science'],
  [/^Биология/i, 'science'],
  [/^Геология/i, 'science'],
  [/^Техника\\Электроника/i, 'electronics'],
  [/^Техника\\Связь/i, 'electronics'],
  [/^Техника/i, 'engineering'],
  [/^Бизнес/i, 'business'],
  [/^Экономика/i, 'business'],
  [/^Психология/i, 'humanities'],
  [/^История/i, 'humanities'],
  [/^Общественные науки\\Философия/i, 'humanities'],
  [/^Юридические науки/i, 'humanities'],
  [/^Языкознание/i, 'humanities'],
  [/^Образование/i, 'humanities'],
  [/^Литература/i, 'fiction'],
  [/^Религия/i, 'misc'],
  [/^Домоводство/i, 'misc'],
  [/^Искусство/i, 'misc'],
];

// Flib genre_meta → library slug
const GENRE_META_TO_LIBRARY: Record<string, string> = {
  'Компьютеры и Интернет': 'programming',
  'Наука, Образование': 'science',
  'Техника': 'engineering',
  'Фантастика': 'fiction',
  'Проза': 'fiction',
  'Любовные романы': 'fiction',
  'Детективы и Триллеры': 'fiction',
  'Приключения': 'fiction',
  'Деловая литература': 'business',
  'Документальная литература': 'humanities',
  'Литература для детей': 'misc',
  'Искусство, Дизайн': 'misc',
  'Дом и семья': 'misc',
  'Религия, духовность': 'misc',
};

// ─── Service ────────────────────────────────────────────────────────────────

export const categorizationService = {

  /**
   * Classify a book into a library based on its metadata.
   * Returns library slug or null if unclassifiable.
   */
  classifyBook(params: {
    genres?: string[];
    genreGroups?: string[];
    tags?: string[];
    title?: string;
    topic?: string;        // LibGen topic string (e.g., "Компьютеры\\Программирование")
    genreMeta?: string;    // Flib genre meta category
  }): string | null {
    // 1. LibGen topic — most precise
    if (params.topic) {
      for (const [pattern, slug] of TOPIC_TO_LIBRARY) {
        if (pattern.test(params.topic)) return slug;
      }
    }

    // 2. Flib genre_meta
    if (params.genreMeta) {
      const slug = GENRE_META_TO_LIBRARY[params.genreMeta];
      if (slug) return slug;
    }

    // 3. Genre/tag pattern matching
    const allGenres = [
      ...(params.genres || []),
      ...(params.genreGroups || []),
    ];
    const allTags = [
      ...(params.tags || []),
    ];

    for (const rule of RULES) {
      // Check genres
      for (const genre of allGenres) {
        for (const pattern of rule.genrePatterns) {
          if (pattern.test(genre)) return rule.librarySlug;
        }
      }

      // Check tags
      for (const tag of allTags) {
        for (const pattern of rule.tagPatterns) {
          if (pattern.test(tag)) return rule.librarySlug;
        }
      }
    }

    // 4. Title keyword analysis (last resort)
    if (params.title) {
      for (const rule of RULES) {
        for (const pattern of rule.titlePatterns) {
          if (pattern.test(params.title)) return rule.librarySlug;
        }
      }
    }

    return null;
  },

  /**
   * Batch: auto-assign library for all uncategorized books.
   * Books are assigned to libraries via books_to_categories junction table.
   */
  categorizeUncategorized(batchSize = 5000): { categorized: number; uncategorized: number } {
    const db = getDb();
    let categorized = 0;
    let uncategorized = 0;

    // Get library slug → id mapping
    const libraries = db.prepare(`SELECT id, slug FROM libraries`).all() as { id: number; slug: string }[];
    const libMap = new Map<string, number>();
    for (const lib of libraries) {
      libMap.set(lib.slug, lib.id);
    }

    // Find root categories (one per library)
    const rootCategories = db.prepare(`
      SELECT id, library_id FROM categories WHERE parent_id IS NULL
    `).all() as { id: number; library_id: number }[];
    const libToCategoryId = new Map<number, number>();
    for (const cat of rootCategories) {
      libToCategoryId.set(cat.library_id, cat.id);
    }

    // Process books without category assignment
    let lastId = 0;

    while (true) {
      const rows = db.prepare(`
        SELECT b.id, b.title,
          (SELECT GROUP_CONCAT(eg.name, '|||') FROM book_genres bg JOIN enum_genres eg ON bg.genre_id = eg.id WHERE bg.book_id = b.id) as _genres,
          (SELECT GROUP_CONCAT(eg.group_name, '|||') FROM book_genres bg JOIN enum_genres eg ON bg.genre_id = eg.id WHERE bg.book_id = b.id AND eg.group_name IS NOT NULL) as _genre_groups,
          (SELECT GROUP_CONCAT(et.name, '|||') FROM book_tags bt JOIN enum_tags et ON bt.tag_id = et.id WHERE bt.book_id = b.id) as _tags
        FROM books b
        WHERE b.id NOT IN (SELECT book_id FROM books_to_categories)
          AND b.deleted_at IS NULL
          AND b.id > ?
        ORDER BY b.id LIMIT ?
      `).all(lastId, batchSize) as any[];

      if (rows.length === 0) break;

      db.transaction(() => {
        for (const row of rows) {
          const genres = row._genres ? row._genres.split('|||') : [];
          const genreGroups = row._genre_groups ? row._genre_groups.split('|||') : [];
          const tags = row._tags ? row._tags.split('|||') : [];

          const slug = this.classifyBook({
            genres,
            genreGroups,
            tags,
            title: row.title,
          });

          if (slug) {
            const libId = libMap.get(slug);
            if (libId) {
              const catId = libToCategoryId.get(libId);
              if (catId) {
                db.prepare(`INSERT OR IGNORE INTO books_to_categories (book_id, category_id) VALUES (?, ?)`)
                  .run(row.id, catId);
                categorized++;
              }
            }
          } else {
            uncategorized++;
          }
        }
      })();

      lastId = rows[rows.length - 1].id;
    }

    return { categorized, uncategorized };
  },
};
