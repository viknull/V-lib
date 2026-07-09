const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const dbPath = path.join(__dirname, 'ext', 'catalog.db');
const db = new Database(dbPath, { readonly: true });

const FILES_ROOT = '\\\\192.168.1.73\\database\\files\\';
const COVERS_ROOT = '\\\\192.168.1.73\\database\\covers\\';

// Получаем все книги из БД
const books = db.prepare(`
  SELECT 
    b.id,
    b.title,
    b.file_name,
    b.file_ext,
    b.cover,
    b.cover_url,
    b.isbn,
    b.meta_authors,
    b.orig_txt,
    (SELECT GROUP_CONCAT(a.name, ', ') 
     FROM book_authors ba 
     JOIN authors a ON a.id = ba.author_id 
     WHERE ba.book_id = b.id) as authors
  FROM books b
  WHERE b.duplicate_of IS NULL
`).all();

console.log(`Всего книг в каталоге: ${books.length}`);

// Функция для нормализации имени (убираем спецсимволы, приводим к нижнему регистру)
function normalize(str) {
  if (!str) return '';
  return str.toLowerCase()
    .replace(/[.,\/\\:\*\?"<>\|\[\]\(\)\{\}\-–—_!\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Получаем список файлов обложек
function getCoversList() {
  try {
    const files = fs.readdirSync(COVERS_ROOT);
    return files.filter(f => /\.(jpg|jpeg|png|gif|webp|jxl)$/i.test(f));
  } catch (e) {
    console.error(`Ошибка чтения папки обложек: ${e.message}`);
    return [];
  }
}

// Получаем список файлов книг (по подпапкам)
function getFilesList() {
  const result = [];
  try {
    // Сканируем подпапки (они вида XXXX000/)
    const dirs = fs.readdirSync(FILES_ROOT).filter(d => !d.includes('.'));
    for (const dir of dirs.slice(0, 5)) { // ограничим для теста
      try {
        const files = fs.readdirSync(path.join(FILES_ROOT, dir));
        for (const f of files) {
          result.push({ dir, file: f, fullPath: path.join(FILES_ROOT, dir, f) });
        }
      } catch (e) {
        // skip
      }
    }
  } catch (e) {
    console.error(`Ошибка чтения папки файлов: ${e.message}`);
  }
  return result;
}

console.log('\n=== АНАЛИЗ СВЯЗЕЙ КНИГ С ОБЛОЖКАМИ ===\n');

// Статистика по cover/covers_url
let withCoverField = 0;
let withCoverUrl = 0;
let withBoth = 0;
let withNone = 0;

const matches = [];

for (const book of books) {
  const hasCoverField = book.cover && book.cover.trim() !== '';
  const hasCoverUrl = book.cover_url && book.cover_url.trim() !== '';
  
  if (hasCoverField) withCoverField++;
  if (hasCoverUrl) withCoverUrl++;
  if (hasCoverField && hasCoverUrl) withBoth++;
  if (!hasCoverField && !hasCoverUrl) withNone++;

  // Собираем ключи для поиска обложки
  const keys = new Set();
  
  // 1. Поле cover
  if (hasCoverField) {
    keys.add(normalize(book.cover));
    keys.add(normalize(book.cover.replace(/\.(jpg|jpeg|png|gif|webp|jxl)$/i, '')));
  }
  
  // 2. Поле cover_url (формат: "3782000/4f2ca33181d6fce44070efb46bd5e4cf-g.jpg")
  if (hasCoverUrl) {
    const coverUrlParts = book.cover_url.split('/');
    if (coverUrlParts.length === 2) {
      const folder = coverUrlParts[0];
      const fileName = coverUrlParts[1];
      keys.add(normalize(fileName));
      keys.add(normalize(fileName.replace(/\.(jpg|jpeg|png|gif|webp|jxl)$/i, '')));
      // md5 без суффикса
      const md5 = fileName.split('-')[0];
      if (md5) keys.add(normalize(md5));
    }
  }
  
  // 3. По file_name (без расширения)
  if (book.file_name) {
    const nameWithoutExt = book.file_name.replace(/\.\w+$/, '');
    keys.add(normalize(nameWithoutExt));
  }
  
  // 4. По title (для fuzzy поиска)
  if (book.title) {
    keys.add(normalize(book.title));
    // Первые 3-5 слов из названия
    const words = normalize(book.title).split(' ');
    if (words.length >= 3) {
      keys.add(words.slice(0, 3).join(' '));
      keys.add(words.slice(0, 5).join(' '));
    }
  }
  
  matches.push({
    id: book.id,
    title: book.title,
    file_name: book.file_name,
    cover: book.cover,
    cover_url: book.cover_url,
    authors: book.authors,
    isbn: book.isbn,
    searchKeys: Array.from(keys),
    hasCoverField,
    hasCoverUrl
  });
}

console.log(`Книг с полем cover: ${withCoverField}`);
console.log(`Книг с полем cover_url: ${withCoverUrl}`);
console.log(`Книг с обоими полями: ${withBoth}`);
console.log(`Книг без обложки: ${withNone}`);

// Примеры обложек
console.log('\n=== ПРИМЕРЫ СВЯЗЕЙ (первые 20) ===\n');
for (const m of matches.slice(0, 20)) {
  console.log(`ID: ${m.id}`);
  console.log(`  Title: ${m.title}`);
  console.log(`  File: ${m.file_name}`);
  console.log(`  Cover (field): ${m.cover || '-'}`);
  console.log(`  Cover (url): ${m.cover_url || '-'}`);
  console.log(`  Authors: ${m.authors || '-'}`);
  console.log(`  Search keys: ${m.searchKeys.slice(0, 5).join(' | ')}`);
  console.log('');
}

// Статистика по форматам имён обложек
console.log('\n=== ФОРМАТЫ COVER_URL ===\n');
const coverUrlExamples = books.filter(b => b.cover_url).slice(0, 10);
for (const b of coverUrlExamples) {
  console.log(`ID ${b.id}: cover_url="${b.cover_url}"`);
  console.log(`         cover="${b.cover}"`);
  console.log(`         file="${b.file_name}"`);
  console.log('');
}

db.close();
