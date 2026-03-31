/**
 * Migration: Restructure libraries from 13 → 9 and reassign all books.
 *
 * Target structure:
 *   1. programming  — Программирование (+ ИИ, Графика)
 *   2. infra        — Железо и сети (+ ИБ, Сист. администрирование)
 *   3. engineering  — Инженерия и техника
 *   4. science      — Наука (Математика, Физика, Естественные науки)
 *   5. humanities   — Гуманитарные науки
 *   6. business     — Бизнес
 *   7. fiction       — Художественная литература
 *   8. children     — Детская литература
 *   9. misc         — Разное
 *
 * Also fixes genre groups: splits "Физика и инженерия" → "Физика" + "Техника, машины и инженерия"
 *
 * Run: npx tsx scripts/migrate-libraries.ts
 */

import Database from 'better-sqlite3';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const dbPath = join(__dirname, '..', 'data', 'library.db');

console.log(`Opening database: ${dbPath}`);
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = OFF');

// ─── Current state ───────────────────────────────────────────────────────────

const existingLibs = db.prepare('SELECT id, slug, name FROM libraries ORDER BY id').all() as
  { id: number; slug: string; name: string }[];
console.log('\nCurrent libraries:');
for (const l of existingLibs) {
  const cnt = (db.prepare('SELECT COUNT(*) as c FROM books WHERE library_id = ? AND deleted_at IS NULL').get(l.id) as any).c;
  console.log(`  ${l.id} | ${l.slug.padEnd(15)} | ${l.name.padEnd(40)} | ${cnt} books`);
}

// ─── Step 1: Fix genre groups ────────────────────────────────────────────────
// Split "Физика и инженерия" into "Физика" (physics genres) and "Техника, машины и инженерия" (engineering genres)

console.log('\n1. Fixing genre groups...');

const PHYSICS_GENRES = ['Общая физика', 'Электротехника', 'Квантовая физика'];
const ENGINEERING_GENRES = ['Термодинамика и энергетика', 'Механика и машиностроение', 'Строительство', 'Инженерные науки', 'Метеорология'];

db.transaction(() => {
  for (const name of PHYSICS_GENRES) {
    const r = db.prepare('UPDATE enum_genres SET group_name = ? WHERE name = ? AND group_name = ?')
      .run('Физика', name, 'Физика и инженерия');
    if (r.changes) console.log(`  "${name}" → Физика`);
  }
  for (const name of ENGINEERING_GENRES) {
    const r = db.prepare('UPDATE enum_genres SET group_name = ? WHERE name = ? AND group_name = ?')
      .run('Техника, машины и инженерия', name, 'Физика и инженерия');
    if (r.changes) console.log(`  "${name}" → Техника, машины и инженерия`);
  }
})();

// Verify no leftovers
const leftover = db.prepare("SELECT COUNT(*) as c FROM enum_genres WHERE group_name = 'Физика и инженерия'").get() as any;
if (leftover.c > 0) {
  console.log(`  WARNING: ${leftover.c} genres still have "Физика и инженерия" group`);
  const rows = db.prepare("SELECT name FROM enum_genres WHERE group_name = 'Физика и инженерия'").all() as any[];
  rows.forEach(r => console.log(`    - ${r.name}`));
}

// ─── Step 2: Create/update libraries ─────────────────────────────────────────

console.log('\n2. Creating/updating libraries...');

interface LibTarget {
  slug: string;
  name: string;
  icon: string;
  sortOrder: number;
}

const TARGET_LIBS: LibTarget[] = [
  { slug: 'programming', name: 'Программирование', icon: '💻', sortOrder: 0 },
  { slug: 'infra',       name: 'Железо и сети',    icon: '🖧', sortOrder: 1 },
  { slug: 'engineering',  name: 'Инженерия и техника', icon: '⚙️', sortOrder: 2 },
  { slug: 'science',     name: 'Наука',             icon: '🔬', sortOrder: 3 },
  { slug: 'humanities',  name: 'Гуманитарные науки', icon: '📜', sortOrder: 4 },
  { slug: 'business',    name: 'Бизнес',            icon: '💼', sortOrder: 5 },
  { slug: 'fiction',     name: 'Художественная литература', icon: '📖', sortOrder: 6 },
  { slug: 'children',    name: 'Детская литература', icon: '🧒', sortOrder: 7 },
  { slug: 'misc',        name: 'Разное',            icon: '📦', sortOrder: 8 },
];

const REMOVED_SLUGS = ['data-ai', 'security', 'sysadmin', 'electronics', 'math'];

const slugToId = new Map<string, number>();

db.transaction(() => {
  for (const lib of TARGET_LIBS) {
    const existing = db.prepare('SELECT id FROM libraries WHERE slug = ?').get(lib.slug) as { id: number } | undefined;
    if (existing) {
      db.prepare('UPDATE libraries SET name = ?, description = ?, icon = ?, sort_order = ? WHERE id = ?')
        .run(lib.name, lib.name, lib.icon, lib.sortOrder, existing.id);
      slugToId.set(lib.slug, existing.id);
      console.log(`  Updated: ${lib.slug} (id=${existing.id}) → "${lib.name}"`);
    } else {
      const r = db.prepare('INSERT INTO libraries (name, slug, description, icon, sort_order) VALUES (?, ?, ?, ?, ?)')
        .run(lib.name, lib.slug, lib.name, lib.icon, lib.sortOrder);
      const id = r.lastInsertRowid as number;
      slugToId.set(lib.slug, id);
      console.log(`  Created: ${lib.slug} (id=${id}) → "${lib.name}"`);
    }
  }
})();

// ─── Step 3: Reassign ALL books based on genre groups ────────────────────────

console.log('\n3. Reassigning books to libraries...');

// Genre group → library slug
const GROUP_TO_SLUG: Record<string, string> = {
  // programming
  'Языки и технологии программирования': 'programming',
  'Программирование': 'programming',  // legacy
  'Искусственный интеллект': 'programming',
  'Графика и дизайн': 'programming',
  'Компьютеры и Интернет': 'programming',
  'Компьютеры': 'programming',

  // infra
  'Аппаратное обеспечение и электроника': 'infra',
  'Сети и системное администрирование': 'infra',
  'Информационная безопасность': 'infra',

  // engineering
  'Техника, машины и инженерия': 'engineering',
  'Техника': 'engineering',

  // science
  'Математика и информатика': 'science',
  'Физика': 'science',
  'Естественные науки': 'science',
  'Математика': 'science',
  'Наука. Образование': 'science',
  'Наука, Образование': 'science',

  // humanities
  'Общество и человек': 'humanities',
  'Гуманитарные науки': 'humanities',  // legacy
  'Военное': 'humanities',
  'Документальная литература': 'humanities',
  'Религия и духовность': 'humanities',
  'Искусство': 'humanities',

  // business
  'Бизнес и управление': 'business',
  'Деловая литература': 'business',

  // fiction
  'Проза и поэзия': 'fiction',
  'Художественная литература': 'fiction',  // legacy
  'Фантастика': 'fiction',
  'Фэнтези': 'fiction',
  'Детективы и Триллеры': 'fiction',
  'Проза': 'fiction',
  'Любовные романы': 'fiction',
  'Приключения': 'fiction',
  'Старинное': 'fiction',
  'Поэзия. Драматургия': 'fiction',
  'Юмор': 'fiction',

  // fiction (FB2 groups)
  'Иностранная литература': 'fiction',
  'Фольклор': 'fiction',

  // children
  'Детское': 'children',
  'Литература для детей': 'children',

  // misc
  'Общее': 'misc',
  'Разное': 'misc',  // legacy
  'Антинаука. Мракобесие': 'misc',
  'Ноты и партитуры': 'misc',
  'Домоводство (Дом и семья)': 'misc',
  'Домоводство, досуг': 'misc',
  'Справочная литература': 'misc',
  'Периодика': 'misc',
  'Прочее': 'misc',
};

// Keyword (tag) → library slug (for books without genre groups, e.g. filesystem imports)
const TAG_TO_SLUG: Record<string, string> = {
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

  'LINUX': 'infra', 'SECURITY': 'infra', 'NETWORKING': 'infra',
  'EMBEDDED': 'infra', 'ARDUINO': 'infra', 'HARDWARE': 'infra',
  'ARM': 'infra', 'ЭЛЕКТРОНИКА': 'infra', 'FPGA': 'infra',
  'RASPBERRY': 'infra', 'STM32': 'infra', 'VHDL': 'infra',
  'VERILOG': 'infra', 'CISCO': 'infra', 'FIREWALL': 'infra',
  'PENTEST': 'infra', 'WIRESHARK': 'infra', 'NMAP': 'infra',
  'CRYPTOGRAPHY': 'infra', 'WINDOWS_SERVER': 'infra',
  'UNIX': 'infra', 'FREEBSD': 'infra', 'ANSIBLE': 'infra',
  'PUPPET': 'infra', 'NAGIOS': 'infra', 'ZABBIX': 'infra',

  'МЕХАНИКА': 'engineering', 'СТРОИТЕЛЬСТВО': 'engineering',
  'СОПРОМАТ': 'engineering', 'ЭЛЕКТРОПРИВОД': 'engineering',

  'ФИЗИКА': 'science', 'PHYSICS': 'science', 'ХИМИЯ': 'science',
  'АСТРОНОМИЯ': 'science', 'БИОЛОГИЯ': 'science',
  'МАТЕМАТИКА': 'science', 'MATH': 'science', 'MATHS': 'science',
  'ALGEBRA': 'science', 'АЛГЕБРА': 'science', 'ГЕОМЕТРИЯ': 'science',
  'МАТАНАЛИЗ': 'science', 'ТЕОРВЕР': 'science',
  'НАУКА': 'science', 'SCIENCE': 'science',
  'CALCULUS': 'science', 'STATISTICS': 'science',

  'ИСТОРИЯ': 'humanities', 'ФИЛОСОФИЯ': 'humanities',
  'ПСИХОЛОГИЯ': 'humanities', 'ПЕДАГОГИКА': 'humanities',
  'СОЦИОЛОГИЯ': 'humanities', 'ЛИНГВИСТИКА': 'humanities',

  'БИЗНЕС': 'business', 'МАРКЕТИНГ': 'business',
  'МЕНЕДЖМЕНТ': 'business', 'ФИНАНСЫ': 'business',
  'ЭКОНОМИКА': 'business',

  // Additional tags found in misc books
  'ИНФОРМАТИКА': 'programming', 'ИНФОРМАТИКА И ВЫЧИСЛИТЕЛЬНАЯ ТЕХНИКА': 'programming',
  'КОМПЬЮТЕРНАЯ ЛИТЕРАТУРА': 'programming', 'КОМПЬЮТЕРЫ И ИНТЕРНЕТ': 'programming',
  'ПРОГРИНЖЕНЕРИЯ': 'programming', 'ПРОГРАММНАЯ ИНЖЕНЕРИЯ': 'programming',
  'ЗАДАЧНИК': 'science', 'ЗАДАЧИ': 'science',
  'ОПТИКА': 'science', 'КИБЕРНЕТИКА': 'science',
  'КИБЕРНЕТИЧЕСКИЙ СБОРНИК': 'science',
  'ДИЗАЙН': 'programming',
  'ТЕХНИКА': 'engineering', 'ПРИБОРОСТРОЕНИЕ': 'engineering',
  'СЕТИ': 'infra',
};

// For each book, find its genre groups and determine the best library
const allBooks = db.prepare(`
  SELECT b.id, b.library_id FROM books b WHERE b.deleted_at IS NULL
`).all() as { id: number; library_id: number }[];

const getBookGenreGroups = db.prepare(`
  SELECT DISTINCT eg.group_name
  FROM book_genres bg
  JOIN enum_genres eg ON bg.genre_id = eg.id
  WHERE bg.book_id = ? AND eg.group_name IS NOT NULL
`);

const getBookTags = db.prepare(`
  SELECT et.name FROM book_tags bt JOIN enum_tags et ON bt.tag_id = et.id WHERE bt.book_id = ?
`);

// Priority order: first match wins (most specific → least)
const SLUG_PRIORITY = ['programming', 'infra', 'engineering', 'science', 'humanities', 'business', 'fiction', 'children', 'misc'];

const miscId = slugToId.get('misc')!;
let reassigned = 0;
let unchanged = 0;
let routedByGenre = 0;
let routedByTag = 0;

const updateBookLib = db.prepare('UPDATE books SET library_id = ? WHERE id = ?');

db.transaction(() => {
  for (const book of allBooks) {
    const groups = (getBookGenreGroups.all(book.id) as { group_name: string }[]).map(r => r.group_name);

    let targetSlug = 'misc';

    if (groups.length > 0) {
      // Find the highest-priority matching slug via genre groups
      const slugs = new Set(groups.map(g => GROUP_TO_SLUG[g]).filter(Boolean));
      for (const s of SLUG_PRIORITY) {
        if (slugs.has(s)) { targetSlug = s; break; }
      }
      if (targetSlug !== 'misc') routedByGenre++;
    }

    // Fallback: try tags (for filesystem imports where genres became tags)
    if (targetSlug === 'misc') {
      const tags = (getBookTags.all(book.id) as { name: string }[]).map(r => r.name.toUpperCase());
      const tagSlugs = new Set<string>();
      for (const t of tags) {
        // Try exact match
        const slug = TAG_TO_SLUG[t];
        if (slug) tagSlugs.add(slug);
        // Try partial match for compound tags like "C++_PROGRAMMING"
        if (!slug) {
          for (const [kw, s] of Object.entries(TAG_TO_SLUG)) {
            if (t.includes(kw) && kw.length >= 3) { tagSlugs.add(s); break; }
          }
        }
      }
      for (const s of SLUG_PRIORITY) {
        if (tagSlugs.has(s)) { targetSlug = s; routedByTag++; break; }
      }
    }

    const targetId = slugToId.get(targetSlug) || miscId;
    if (book.library_id !== targetId) {
      updateBookLib.run(targetId, book.id);
      reassigned++;
    } else {
      unchanged++;
    }
  }
})();

console.log(`  Routed by genre group: ${routedByGenre}`);
console.log(`  Routed by tags: ${routedByTag}`);

console.log(`  Reassigned: ${reassigned}, Unchanged: ${unchanged}`);

// ─── Step 4: Delete removed libraries ────────────────────────────────────────

console.log('\n4. Removing old libraries...');

db.transaction(() => {
  for (const slug of REMOVED_SLUGS) {
    const lib = db.prepare('SELECT id FROM libraries WHERE slug = ?').get(slug) as { id: number } | undefined;
    if (!lib) continue;

    // Check for remaining books
    const cnt = (db.prepare('SELECT COUNT(*) as c FROM books WHERE library_id = ?').get(lib.id) as any).c;
    if (cnt > 0) {
      console.log(`  WARNING: ${slug} still has ${cnt} books — moving to misc`);
      db.prepare('UPDATE books SET library_id = ? WHERE library_id = ?').run(miscId, lib.id);
    }

    // Delete categories
    db.prepare('DELETE FROM categories WHERE library_id = ?').run(lib.id);
    // Delete filter cache
    db.prepare('DELETE FROM library_filter_cache WHERE library_id = ?').run(lib.id);
    // Delete library
    db.prepare('DELETE FROM libraries WHERE id = ?').run(lib.id);
    console.log(`  Deleted: ${slug} (id=${lib.id})`);
  }
})();

// ─── Step 5: Update filter cache ─────────────────────────────────────────────

console.log('\n5. Clearing filter cache (will be rebuilt on next request)...');
db.prepare('DELETE FROM library_filter_cache').run();

// ─── Final state ─────────────────────────────────────────────────────────────

console.log('\nFinal state:');
const finalLibs = db.prepare('SELECT id, slug, name FROM libraries ORDER BY sort_order').all() as
  { id: number; slug: string; name: string }[];
for (const l of finalLibs) {
  const cnt = (db.prepare('SELECT COUNT(*) as c FROM books WHERE library_id = ? AND deleted_at IS NULL').get(l.id) as any).c;
  console.log(`  ${l.id.toString().padStart(2)} | ${l.slug.padEnd(15)} | ${l.name.padEnd(30)} | ${cnt} books`);
}

console.log('\nGenre groups:');
const groups = db.prepare('SELECT group_name, COUNT(*) as cnt FROM enum_genres WHERE group_name IS NOT NULL GROUP BY group_name ORDER BY group_name').all() as any[];
for (const g of groups) {
  const slug = GROUP_TO_SLUG[g.group_name] || '?';
  console.log(`  ${g.group_name.padEnd(40)} → ${slug.padEnd(15)} (${g.cnt} genres)`);
}

const totalBooks = (db.prepare('SELECT COUNT(*) as c FROM books WHERE deleted_at IS NULL').get() as any).c;
console.log(`\nTotal books: ${totalBooks}`);

db.close();
console.log('\nDone!');
