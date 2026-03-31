/**
 * Fix genres and library routing for existing books.
 *
 * 1. Merge UPPER_CASE genre duplicates into their normal-case versions
 * 2. Move UPPER_CASE tag-like genres (PYTHON, SQL...) to keywords
 * 3. Split hierarchical genres (Медицина\\Офтальмология) → set group_name
 * 4. Delete junk genres (_CHANNEL_POST, numbers, garbage)
 * 5. Re-route books from "Разное" to correct libraries based on genres/keywords
 *
 * Run: npx tsx scripts/fix-genres-and-routing.ts
 */

import Database from 'better-sqlite3';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dbPath = join(__dirname, '..', 'data', 'library.db');
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = OFF');

// ─── Config ──────────────────────────────────────────────────────────────────

const JUNK_RE = /^(_CHANNEL_POST|_COURSE|_JOB_POST|_TASK_POST|_VIDEO|ARTICLE|ARTCLE|ARTICE|NSIS|GIF|ARCHIVE|ПОДБОРКА_КНИГ|ПОДБОРКА|ВИДЕОУРОКИ|САМОУЧИТЕЛЬ|УЧЕБНИК|СПРАВОЧНИК|ЗАДАЧНИК|ЗАДАЧИ|INDIRECTOBJECT\(.*|WWW\..+|TOO!|OUR INDUSTRY.+|TO-THE-POINT.+|STRATEGIC GUIDE.+|AND PACKS.+|COM\d{6}.+|CHARMING BOOK.+|DESIGNING FOR EMOTION.+|MAKE YOUR USERS.+|HIGHBROW CONCEPTS.+|KEYWORD1.+|NATAHAUS.+|HTTP[S]?:\/\/.+|JOURNAL-OFF.+|ORDERNUMBER.+|И В ФУНКЦИИ БУЛЕВОЙ.+|EXAMPLE ALGORITHMS.+|C\+\+ NOTES.+)\s*$/i;

/** Tag-like: contains underscore, or ALL-CAPS (Latin or Cyrillic 3+ chars) */
function isTagLike(name: string): boolean {
  // Has underscore and is all-caps
  if (name.includes('_') && /^[A-ZА-ЯЁ0-9_#+. ]+$/.test(name)) return true;
  // All-caps Latin (2+ chars)
  if (/^[A-Z][A-Z0-9#+. ]+$/.test(name) && name.length >= 2) return true;
  // All-caps Cyrillic (3+ chars)
  if (/^[А-ЯЁ][А-ЯЁ0-9_ ]+$/.test(name) && name.length >= 3) return true;
  return false;
}

/** UPPER_CASE genres that should be converted to keywords */
const UPPER_TO_KEYWORD: Record<string, string> = {};

/** Genre group → library slug mapping (same as importService) */
const GROUP_TO_LIB: Record<string, string> = {
  'Фантастика': 'fiction', 'Фэнтези': 'fiction', 'Детективы и Триллеры': 'fiction',
  'Проза': 'fiction', 'Любовные романы': 'fiction', 'Приключения': 'fiction',
  'Старинное': 'fiction', 'Поэзия. Драматургия': 'fiction', 'Поэзия': 'fiction',
  'Драматургия': 'fiction', 'Юмор': 'fiction', 'Иностранная литература': 'fiction',
  'Фольклор': 'fiction', 'Литература': 'fiction',
  'Наука. Образование': 'humanities', 'Наука, Образование': 'humanities',
  'Документальная литература': 'humanities', 'Военное': 'humanities',
  'История': 'humanities', 'Общественные науки прочие': 'humanities',
  'Языкознание': 'humanities', 'Психология': 'humanities',
  'Религия': 'humanities', 'Религия и духовность': 'humanities',
  'Религия, духовность, эзотерика': 'humanities',
  'Образование': 'humanities', 'Учебники и пособия': 'humanities',
  'Юридические науки': 'humanities', 'География': 'humanities',
  'Геология': 'humanities', 'Искусство': 'humanities',
  'Искусство, Искусствоведение, Дизайн': 'humanities',
  'Физкультура и спорт': 'humanities',
  'Математика': 'math',
  'Физика': 'science', 'Химия': 'science', 'Биология': 'science',
  'Наука (общее)': 'science',
  'Компьютеры и Интернет': 'programming', 'Компьютеры': 'programming',
  'Деловая литература': 'business', 'Бизнес': 'business',
  'Техника': 'engineering', 'Медицина': 'engineering',
  'Детское': 'children', 'Литература для детей': 'children',
  'Домоводство (Дом и семья)': 'misc', 'Домоводство, досуг': 'misc',
  'Дом и семья': 'misc', 'Справочная литература': 'misc',
  'Периодика': 'misc', 'Ноты и партитуры': 'misc', 'Прочее': 'misc',
  'Антинаука. Мракобесие': 'misc', 'Экономика': 'humanities',
};

const GENRE_TO_LIB: Record<string, string> = {
  'Математика': 'math', 'Физика': 'science', 'Химия': 'science',
  'Физическая химия': 'science', 'Биология': 'science', 'Биохимия': 'science',
  'Ботаника': 'science', 'Зоология': 'science', 'Экология': 'science',
  'Астрономия и Космос': 'science', 'Научная литература': 'science',
  'История': 'humanities', 'Философия': 'humanities', 'Политика': 'humanities',
  'Психология': 'humanities', 'Культурология': 'humanities',
  'Языкознание': 'humanities', 'Филология': 'humanities',
  'Педагогика': 'humanities', 'Религиоведение': 'humanities',
  'Государство и право': 'humanities', 'Юриспруденция': 'humanities',
  'Обществознание': 'humanities', 'Востоковедение': 'humanities',
  'Иностранные языки': 'humanities', 'Геология и география': 'humanities',
  'Медицина': 'engineering', 'Ветеринария': 'engineering',
  'Технические науки': 'engineering',
  'О компьютерах': 'programming',
  'Программирование, программы, базы данных': 'programming',
  'Самиздат, сетевая литература': 'fiction',
  'Любовное фэнтези, любовно-фантастические романы': 'fiction',
  'Детективы': 'fiction', 'Проза о войне': 'fiction', 'ЛитРПГ': 'fiction',
  'Любовные романы': 'fiction', 'Роман, повесть': 'fiction',
  'Зарубежная литература для детей': 'children',
  'Приключения для детей и подростков': 'children',
  'Классическая детская литература': 'children',
};

const KW_TO_LIB: Record<string, string> = {
  'PYTHON': 'programming', 'JAVASCRIPT': 'programming', 'JAVA': 'programming',
  'CPP': 'programming', 'C++': 'programming', 'CPLUSPLUS': 'programming',
  'C_LANG': 'programming', 'C_SHARP': 'programming', 'CSHARP': 'programming',
  'KOTLIN': 'programming', 'SWIFT': 'programming', 'PHP': 'programming',
  'SQL': 'programming', 'CSS': 'programming', 'HTML': 'programming',
  'WEB': 'programming', 'ANGULAR': 'programming', 'ANDROID': 'programming',
  'MOBILE': 'programming', 'GAMEDEV': 'programming', 'PROGRAMMING': 'programming',
  'ПРОГРАММИРОВАНИЕ': 'programming', 'DEVOPS': 'programming',
  'LINUX': 'programming', 'ASSEMBLY': 'programming', 'АЛГОРИТМЫ': 'programming',
  'MACHINE_LEARNING': 'data-ai', 'AI': 'data-ai',
  'SECURITY': 'security',
  'EMBEDDED': 'electronics', 'ARDUINO': 'electronics', 'HARDWARE': 'electronics',
  'ЭЛЕКТРОНИКА': 'electronics',
  'ФИЗИКА': 'science', 'PHYSICS': 'science', 'ХИМИЯ': 'science',
  'АСТРОНОМИЯ': 'science', 'МЕХАНИКА': 'science',
  'МАТЕМАТИКА': 'math', 'MATH': 'math', 'MATHS': 'math',
  'АЛГЕБРА': 'math', 'ГЕОМЕТРИЯ': 'math', 'МАТАНАЛИЗ': 'math', 'ТЕОРВЕР': 'math',
  'ИСТОРИЯ': 'humanities', 'НАУКА': 'science',
};

const CHILDREN_RE = /детск|сказк|для детей/i;

// ─── Build library slug → id map ─────────────────────────────────────────────

const libs = db.prepare('SELECT id, slug FROM libraries').all() as { id: number; slug: string }[];
const slugToId = new Map<string, number>();
for (const l of libs) slugToId.set(l.slug, l.id);
const miscId = slugToId.get('misc')!;

console.log('Libraries:', [...slugToId.entries()].map(([s, i]) => `${s}=${i}`).join(', '));

// ═══════════════════════════════════════════════════════════════════════════════
//  STEP 1: Clean up genres in enum_genres
// ═══════════════════════════════════════════════════════════════════════════════

console.log('\n=== STEP 1: Clean genres ===');

const allGenres = db.prepare('SELECT id, name, group_name FROM enum_genres').all() as {
  id: number; name: string; group_name: string | null;
}[];

let deletedJunk = 0;
let movedToKeyword = 0;
let mergedDupes = 0;
let fixedHierarchical = 0;

// 1a. Delete junk genres
const junkIds: number[] = [];
for (const g of allGenres) {
  const isJunk = JUNK_RE.test(g.name) || /^\d+$/.test(g.name) || /^[0-9a-f)(\[\]]{5,}$/i.test(g.name) || g.name.length < 2;
  if (isJunk) junkIds.push(g.id);
}
if (junkIds.length > 0) {
  const deleteLinks = db.prepare('DELETE FROM book_genres WHERE genre_id = ?');
  const deleteGenre = db.prepare('DELETE FROM enum_genres WHERE id = ?');
  db.transaction(() => {
    for (const id of junkIds) {
      deleteLinks.run(id);
      deleteGenre.run(id);
      deletedJunk++;
    }
  })();
  console.log(`  Deleted ${deletedJunk} junk genres`);
}

// 1b. Move UPPER_CASE tag-like genres → keywords
const tagGenres = allGenres.filter(g => isTagLike(g.name) && !junkIds.includes(g.id));
if (tagGenres.length > 0) {
  const getOrCreateKw = db.prepare('INSERT OR IGNORE INTO enum_keywords (name) VALUES (?)');
  const getKwId = db.prepare('SELECT id FROM enum_keywords WHERE name = ?');
  const getBookIds = db.prepare('SELECT book_id FROM book_genres WHERE genre_id = ?');
  const insertBk = db.prepare('INSERT OR IGNORE INTO book_keywords (book_id, keyword_id) VALUES (?, ?)');
  const deleteLinks = db.prepare('DELETE FROM book_genres WHERE genre_id = ?');
  const deleteGenre = db.prepare('DELETE FROM enum_genres WHERE id = ?');

  db.transaction(() => {
    for (const g of tagGenres) {
      // Create keyword
      getOrCreateKw.run(g.name);
      const kwId = (getKwId.get(g.name) as { id: number }).id;

      // Move book links from genre to keyword
      const books = getBookIds.all(g.id) as { book_id: number }[];
      for (const b of books) {
        insertBk.run(b.book_id, kwId);
      }

      // Delete genre
      deleteLinks.run(g.id);
      deleteGenre.run(g.id);
      movedToKeyword++;
    }
  })();
  console.log(`  Moved ${movedToKeyword} UPPER_CASE genres → keywords`);
}

// 1c. Merge case-duplicates (МАТЕМАТИКА → Математика)
const remaining = db.prepare('SELECT id, name, group_name FROM enum_genres').all() as {
  id: number; name: string; group_name: string | null;
}[];
const normMap = new Map<string, { id: number; name: string }>();
const toMerge: { sourceId: number; targetId: number }[] = [];

for (const g of remaining) {
  const norm = g.name.trim().toLowerCase().replace(/\s+/g, ' ');
  const existing = normMap.get(norm);
  if (existing) {
    // Keep the one that starts with uppercase (not all-caps)
    const keepExisting = !(/^[A-ZА-ЯЁ]{2,}$/.test(existing.name));
    if (keepExisting) {
      toMerge.push({ sourceId: g.id, targetId: existing.id });
    } else {
      toMerge.push({ sourceId: existing.id, targetId: g.id });
      normMap.set(norm, { id: g.id, name: g.name });
    }
  } else {
    normMap.set(norm, { id: g.id, name: g.name });
  }
}

if (toMerge.length > 0) {
  const updateLink = db.prepare('UPDATE OR IGNORE book_genres SET genre_id = ? WHERE genre_id = ?');
  const deleteOrphan = db.prepare('DELETE FROM book_genres WHERE genre_id = ?');
  const deleteGenre = db.prepare('DELETE FROM enum_genres WHERE id = ?');

  db.transaction(() => {
    for (const m of toMerge) {
      updateLink.run(m.targetId, m.sourceId);
      deleteOrphan.run(m.sourceId); // clean up any remaining (OR IGNORE'd duplicates)
      deleteGenre.run(m.sourceId);
      mergedDupes++;
    }
  })();
  console.log(`  Merged ${mergedDupes} case-duplicate genres`);
}

// 1d. Fix hierarchical genres — set group_name from parent
const hierGenres = db.prepare("SELECT id, name, group_name FROM enum_genres WHERE name LIKE '%\\%'").all() as {
  id: number; name: string; group_name: string | null;
}[];
if (hierGenres.length > 0) {
  const updateGroup = db.prepare('UPDATE enum_genres SET group_name = ? WHERE id = ?');
  db.transaction(() => {
    for (const g of hierGenres) {
      const bsIdx = g.name.indexOf('\\');
      if (bsIdx > 0) {
        const parent = g.name.slice(0, bsIdx).trim();
        if (!g.group_name || g.group_name !== parent) {
          // Don't rename the genre itself — just ensure group_name is set
          updateGroup.run(parent, g.id);
          fixedHierarchical++;
        }
      }
    }
  })();
  console.log(`  Fixed group_name for ${fixedHierarchical} hierarchical genres`);
}

console.log(`  Summary: ${deletedJunk} junk, ${movedToKeyword} →keywords, ${mergedDupes} merged, ${fixedHierarchical} hierarchical`);

// ═══════════════════════════════════════════════════════════════════════════════
//  STEP 2: Re-route books from "Разное" to correct libraries
// ═══════════════════════════════════════════════════════════════════════════════

console.log('\n=== STEP 2: Re-route books from misc ===');

function resolveLibrary(
  genreGroups: string[],
  genreNames: string[],
  keywords: string[],
): number | null {
  // Children check
  for (const g of genreNames) {
    if (CHILDREN_RE.test(g)) return slugToId.get('children') || null;
  }

  // Genre groups
  for (const g of genreGroups) {
    const slug = GROUP_TO_LIB[g];
    if (slug && slug !== 'misc') {
      const id = slugToId.get(slug);
      if (id) return id;
    }
  }

  // Genre names
  for (const g of genreNames) {
    const slug = GENRE_TO_LIB[g];
    if (slug) {
      const id = slugToId.get(slug);
      if (id) return id;
    }
  }

  // Keywords
  for (const kw of keywords) {
    const slug = KW_TO_LIB[kw];
    if (slug) {
      const id = slugToId.get(slug);
      if (id) return id;
    }
  }

  return null;
}

// Load misc books with their genres and keywords
const BATCH = 10000;
let lastId = 0;
let rerouted = 0;
const rerouteStats = new Map<string, number>();

const updateLibrary = db.prepare('UPDATE books SET library_id = ? WHERE id = ?');

while (true) {
  const books = db.prepare(`
    SELECT b.id,
      (SELECT GROUP_CONCAT(eg.group_name, '|||') FROM (
        SELECT DISTINCT eg2.group_name FROM book_genres bg2
        JOIN enum_genres eg2 ON bg2.genre_id = eg2.id
        WHERE bg2.book_id = b.id AND eg2.group_name IS NOT NULL
      ) eg) as _groups,
      (SELECT GROUP_CONCAT(eg.name, '|||') FROM (
        SELECT DISTINCT eg2.name FROM book_genres bg2
        JOIN enum_genres eg2 ON bg2.genre_id = eg2.id
        WHERE bg2.book_id = b.id
      ) eg) as _genres,
      (SELECT GROUP_CONCAT(ek.name, '|||') FROM (
        SELECT DISTINCT ek2.name FROM book_keywords bk2
        JOIN enum_keywords ek2 ON bk2.keyword_id = ek2.id
        WHERE bk2.book_id = b.id
      ) ek) as _keywords
    FROM books b
    WHERE b.library_id = ? AND b.id > ? AND b.deleted_at IS NULL
    ORDER BY b.id LIMIT ?
  `).all(miscId, lastId, BATCH) as any[];

  if (books.length === 0) break;

  db.transaction(() => {
    for (const b of books) {
      const groups = b._groups ? b._groups.split('|||') : [];
      const genres = b._genres ? b._genres.split('|||') : [];
      const keywords = b._keywords ? b._keywords.split('|||') : [];

      const newLibId = resolveLibrary(groups, genres, keywords);
      if (newLibId && newLibId !== miscId) {
        updateLibrary.run(newLibId, b.id);
        rerouted++;
        const libSlug = libs.find(l => l.id === newLibId)?.slug || '?';
        rerouteStats.set(libSlug, (rerouteStats.get(libSlug) || 0) + 1);
      }
    }
  })();

  lastId = books[books.length - 1].id;
  if (rerouted > 0 && lastId % 100000 < BATCH) {
    console.log(`  ... processed up to id=${lastId}, rerouted ${rerouted}`);
  }
}

console.log(`\n  Rerouted ${rerouted} books from misc:`);
for (const [slug, count] of [...rerouteStats.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`    → ${slug}: ${count.toLocaleString()}`);
}

// ═══════════════════════════════════════════════════════════════════════════════
//  STEP 3: Recompute filter cache
// ═══════════════════════════════════════════════════════════════════════════════

console.log('\n=== STEP 3: Recompute filter cache ===');

try { db.exec(`ALTER TABLE library_filter_cache ADD COLUMN genre_groups_json TEXT`); } catch {};
db.exec('DELETE FROM library_filter_cache');
console.log('  Cleared filter cache (will recompute on next access or run recompute-filter-cache.ts)');

db.pragma('foreign_keys = ON');

// Final stats
console.log('\n=== Final book counts ===');
const counts = db.prepare(`
  SELECT l.slug, l.name, COUNT(*) as c FROM books b
  JOIN libraries l ON b.library_id = l.id
  WHERE b.deleted_at IS NULL GROUP BY l.id ORDER BY c DESC
`).all() as { slug: string; name: string; c: number }[];
for (const r of counts) {
  console.log(`  ${r.c.toLocaleString().padStart(10)} ${r.name}`);
}

db.close();
console.log('\nDone!');
