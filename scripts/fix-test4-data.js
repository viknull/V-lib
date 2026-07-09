/**
 * Миграция данных data/test4/library.db:
 * 1. Soft-delete книг с "Ravesli" в названии
 * 2. Исправление плохих title (bullets, FFFD, УДК/ББК, OCR-мусор и т.д.)
 * 3. Исправление абсолютных cover_path → только имя файла
 *
 * Запуск: node scripts/fix-test4-data.js [--dry-run]
 */
const db = require('better-sqlite3')('data/test4/library.db');
const path = require('path');

const DRY_RUN = process.argv.includes('--dry-run');
const now = Math.floor(Date.now() / 1000);

if (DRY_RUN) console.log('=== DRY RUN — изменения не применяются ===\n');

// ═══════════════════════════════════════════════════════════════
// 1. SOFT-DELETE книг с "Ravesli" в title
// ═══════════════════════════════════════════════════════════════
console.log('=== STEP 1: Soft-delete Ravesli books ===');

const ravesliBooks = db.prepare(
  "SELECT id, title FROM books WHERE (title LIKE '%Ravesli%' OR title LIKE '%ravesli%') AND deleted_at IS NULL"
).all();

console.log(`Найдено: ${ravesliBooks.length} книг`);
ravesliBooks.slice(0, 5).forEach(r => console.log(`  id=${r.id} "${r.title.substring(0, 70)}"`));
if (ravesliBooks.length > 5) console.log(`  ... и ещё ${ravesliBooks.length - 5}`);

if (!DRY_RUN && ravesliBooks.length > 0) {
  const stmt = db.prepare('UPDATE books SET deleted_at = ? WHERE id = ?');
  const run = db.transaction(() => {
    for (const b of ravesliBooks) stmt.run(now, b.id);
  });
  run();
  console.log(`✓ Помечено deleted_at для ${ravesliBooks.length} книг`);
}

// ═══════════════════════════════════════════════════════════════
// Вспомогательная: получить имя файла для книги
// ═══════════════════════════════════════════════════════════════
function getFileStem(bookId) {
  const row = db.prepare('SELECT file_path FROM book_files WHERE book_id = ? LIMIT 1').get(bookId);
  if (!row) return null;
  const p = row.file_path;
  // "fs://1/some/path/filename.pdf" или "catalog_db://3/filename.pdf"
  const base = p.split('/').pop() || '';
  return path.basename(base, path.extname(base));
}

// ═══════════════════════════════════════════════════════════════
// Вспомогательная: normalize stem → title
// Реплицирует логику PdfExtractor.parseFilename
// ═══════════════════════════════════════════════════════════════
function stemToTitle(stem) {
  if (!stem) return null;
  let s = stem.trim();

  // UUID — не годится
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return null;
  if (/^\d+$/.test(s)) return null;

  // Pattern 1: "Автор -- Название"
  const p1 = s.match(/^(.+?)\s+--\s+(.+?)(?:\s+--\s+(?:19|20)\d{2})?$/);
  if (p1 && p1[1].length <= 60 && !p1[1].includes('--')) {
    s = p1[2].trim();
  }

  // Pattern 2: "(Серия) Автор - Название [(Год)]"
  if (!p1) {
    const p2 = s.match(/^\([^)]{1,50}\)\s+(.+?)\s+-\s+(.+?)(?:\s+\((?:19|20)\d{2}\))?$/);
    if (p2 && p2[1].length <= 60) s = p2[2].trim();
  }

  // Pattern 3: "Фамилия_И.О._Title"
  const p3 = s.match(/^([А-ЯA-Z][а-яa-z]{1,20})_((?:[А-ЯA-Z]\.){1,3})_(.+?)(?:_(?:19|20)\d{2})?$/);
  if (p3 && p3[3].length > 2) s = p3[3].replace(/_/g, ' ').trim();

  // Pattern 3b: "Фамилия_И_В_,_Title"
  const p3b = s.match(/^([А-ЯA-Z][а-яa-z]{1,20})_((?:[А-ЯA-Z]_){1,3}),_(.+?)(?:_(?:19|20)\d{2})?$/);
  if (p3b && p3b[3].length > 2) s = p3b[3].replace(/_/g, ' ').trim();

  // Убрать числовой префикс "108_" / ведущий "#"
  s = s.replace(/^#\s*/, '').replace(/^\d+[-_\s]+/, '');

  // Заменить _ на пробел, нормализовать пробелы
  s = s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

  if (!s || s.length < 2) return null;
  return s;
}

// ═══════════════════════════════════════════════════════════════
// Проверка плохого title
// ═══════════════════════════════════════════════════════════════
function isBadTitle(t) {
  if (!t || t.trim().length < 2) return true;
  if (t.includes('\uFFFD')) return true;
  if (/[\x00-\x08\x0A-\x1F]/.test(t)) return true;
  if ((t.match(/[●•·◆◇■□▪▫▸▹◉]/g) || []).length > 2) return true;
  // Кириллица: \b в JS работает только с ASCII, поэтому используем явные паттерны
  if (/УДК\s*[\d(:]|ББК\s*[\d(:]/.test(t)) return true;
  if (/^УДК |^ББК /.test(t)) return true;
  if (/\.{4,}/.test(t)) return true;
  if (/(([А-ЯA-Z] ){4,})/.test(t)) return true;
  if (/^\([^)]+\.(doc|docx|pdf|djvu|epub|fb2|txt|rtf)\)$/i.test(t)) return true;
  // Escape-последовательности в виде \NNN (octal) — артефакт кривого декодирования
  if (/\\[0-9]{3}/.test(t)) return true;
  // Word-процессор в скобках — имя файла попало в title
  if (/^\(Microsoft Word/i.test(t)) return true;
  // Filename-as-title: Кириллическая_Фамилия_И_В_ (surname + initials with underscores)
  if (/[А-ЯЁ][а-яё]+_[А-ЯЁ]_[А-ЯЁ]_/.test(t)) return true;
  // Noise/junk: строка из спецсимволов и немногих букв (почти нет букв/цифр)
  const letters = (t.match(/[а-яёА-ЯЁa-zA-Z0-9]/g) || []).length;
  if (letters > 0 && letters / t.length < 0.25 && t.length < 30) return true;
  if ((t.match(/[,;.]\s+[а-яa-z]/g) || []).length >= 3) return true;
  if ((t.match(/\s{2,}/g) || []).length > 5) return true;
  return false;
}

// Убрать watermark-подстроки из title (из имён файлов)
const WATERMARK_SUBSTRINGS = [
  /[-_\s]?tlgm[-_\s]?it[-_\s]?boooks?/gi,
  /[-_\s]?tlgm[-_\s]?it/gi,
  /[-_\s]?t\.me\/\S+/gi,
  /[-_\s]?ravesli/gi,
  /[-_\s]?flibusta/gi,
];
function removeWatermarks(t) {
  let s = t;
  for (const p of WATERMARK_SUBSTRINGS) s = s.replace(p, '');
  return s.replace(/\s+/g, ' ').trim();
}

// ═══════════════════════════════════════════════════════════════
// 2. FIX BAD TITLES
// ═══════════════════════════════════════════════════════════════
console.log('\n=== STEP 2: Fix bad titles ===');

// Все не-удалённые книги с потенциально плохими title (из FS или не только)
const allBooks = db.prepare(
  "SELECT id, title FROM books WHERE deleted_at IS NULL"
).all();

const badBooks = allBooks.filter(b => isBadTitle(b.title));
console.log(`Книг с плохим title: ${badBooks.length} из ${allBooks.length}`);

let fixed = 0, noFix = 0;
const fixLog = [];

for (const b of badBooks) {
  const stem = getFileStem(b.id);
  const newTitle = stemToTitle(stem);

  const cleanTitle = newTitle ? removeWatermarks(newTitle) : null;
  if (cleanTitle && cleanTitle !== b.title && cleanTitle.length >= 2) {
    const newTitle2 = cleanTitle;
    fixLog.push({ id: b.id, old: b.title.substring(0, 60), new: newTitle2.substring(0, 60) });
    if (!DRY_RUN) {
      db.prepare(
        "UPDATE books SET title = ?, title_sort = ?, updated_at = ? WHERE id = ?"
      ).run(newTitle2, newTitle2.toLowerCase(), now, b.id);
    }
    fixed++;
  } else {
    noFix++;
  }
}

console.log(`Исправлено: ${fixed}, не удалось исправить: ${noFix}`);
console.log('\nПримеры исправлений:');
fixLog.slice(0, 15).forEach(r =>
  console.log(`  id=${r.id}\n    было: "${r.old}"\n    стало: "${r.new}"`)
);
if (fixLog.length > 15) console.log(`  ... и ещё ${fixLog.length - 15}`);

if (noFix > 0) {
  console.log('\nКниги без исправления (примеры):');
  const noFixBooks = badBooks.filter(b => {
    const stem = getFileStem(b.id);
    const t = stemToTitle(stem);
    return !t || t === b.title || t.length < 2;
  });
  noFixBooks.slice(0, 10).forEach(b => {
    const stem = getFileStem(b.id);
    console.log(`  id=${b.id} stem="${stem}" title="${b.title.substring(0, 60)}"`);
  });
}

// ═══════════════════════════════════════════════════════════════
// 3. FIX ABSOLUTE COVER PATHS
// ═══════════════════════════════════════════════════════════════
console.log('\n=== STEP 3: Fix absolute cover_path → filename only ===');

const absCoverBooks = db.prepare(
  "SELECT id, cover_path FROM books WHERE deleted_at IS NULL AND cover_path IS NOT NULL AND (cover_path LIKE 'C:\\%' OR cover_path LIKE 'c:\\%' OR cover_path LIKE '/%')"
).all();

console.log(`Книг с абсолютным cover_path: ${absCoverBooks.length}`);
absCoverBooks.slice(0, 5).forEach(r =>
  console.log(`  id=${r.id}: "${r.cover_path.substring(0, 80)}"`)
);

if (!DRY_RUN && absCoverBooks.length > 0) {
  const stmt = db.prepare('UPDATE books SET cover_path = ?, updated_at = ? WHERE id = ?');
  const run = db.transaction(() => {
    let cnt = 0;
    for (const b of absCoverBooks) {
      const filename = path.basename(b.cover_path);
      if (filename && filename !== b.cover_path) {
        stmt.run(filename, now, b.id);
        cnt++;
      }
    }
    return cnt;
  });
  const cnt = run();
  console.log(`✓ Исправлено ${cnt} cover_path`);
}

// ═══════════════════════════════════════════════════════════════
// ИТОГ
// ═══════════════════════════════════════════════════════════════
console.log('\n=== ИТОГ ===');
const totalBooks = db.prepare('SELECT COUNT(*) as n FROM books WHERE deleted_at IS NULL').get().n;
const ravesliRemain = db.prepare("SELECT COUNT(*) as n FROM books WHERE title LIKE '%Ravesli%' AND deleted_at IS NULL").get().n;

console.log(`Активных книг: ${totalBooks}`);
console.log(`Ravesli (активных): ${ravesliRemain}`);

const absCoverRemain = db.prepare(
  "SELECT COUNT(*) as n FROM books WHERE deleted_at IS NULL AND cover_path IS NOT NULL AND (cover_path LIKE 'C:\\%' OR cover_path LIKE 'c:\\%')"
).get().n;
console.log(`Абсолютных cover_path (осталось): ${absCoverRemain}`);

db.close();
