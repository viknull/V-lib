const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

const dbPath = path.join(__dirname, 'ext', 'catalog.db');
const db = new Database(dbPath, { readonly: true });

const COVERS_FILE = path.join(__dirname, 'covers.txt');
const OUTPUT_FILE = path.join(__dirname, 'cover-match-final.json');

// Загружаем обложки
const coverFiles = fs.readFileSync(COVERS_FILE, 'utf8')
  .split('\n')
  .map(l => l.trim())
  .filter(l => l.length > 0 && l.startsWith('--') === false);

console.log(`Обложек в covers.txt: ${coverFiles.length}`);

// Загружаем книги
const books = db.prepare(`
  SELECT 
    b.id, b.title, b.file_name, b.file_ext, b.cover, b.cover_url, b.isbn,
    (SELECT GROUP_CONCAT(a.name, ', ') 
     FROM book_authors ba JOIN authors a ON a.id = ba.author_id 
     WHERE ba.book_id = b.id) as authors
  FROM books b
  WHERE b.duplicate_of IS NULL
`).all();

console.log(`Книг в каталоге: ${books.length}`);

// === Нормализация ===
function normalize(str) {
  if (!str) return '';
  return str.toLowerCase()
    .replace(/[.,\/\\:\*\?"<>\|\[\]\(\)\{\}\-–—_!\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Извлекаем MD5 из имени файла обложки
function extractMD5(filename) {
  const m = filename.match(/^([a-f0-9]{32})/i);
  return m ? m[1].toLowerCase() : null;
}

// === Строим индексы обложек ===

// Индекс по MD5
const coverByMD5 = new Map();
// Индекс по полному нормализованному имени (без расширения)
const coverByName = new Map();
// Словарный индекс: слово -> [обложки]
const coverWordIndex = new Map();
// Индекс по префиксу (первые 3 символа нормализованного имени)
const coverPrefixIndex = new Map();

for (const cf of coverFiles) {
  const nameWithoutExt = cf.replace(/\.\w+$/, '');
  const norm = normalize(nameWithoutExt);
  
  // MD5
  const md5 = extractMD5(cf);
  if (md5) coverByMD5.set(md5, cf);
  
  // По имени
  if (norm) coverByName.set(norm, cf);
  
  // Слова
  const words = norm.split(' ').filter(w => w.length > 2);
  for (const word of words) {
    if (!coverWordIndex.has(word)) coverWordIndex.set(word, []);
    coverWordIndex.get(word).push(cf);
  }
  
  // Префикс (первые 10 символов)
  if (norm.length >= 3) {
    const prefix = norm.substring(0, 10);
    if (!coverPrefixIndex.has(prefix)) coverPrefixIndex.set(prefix, []);
    coverPrefixIndex.get(prefix).push(cf);
  }
}

console.log(`\nИндексы обложек:`);
console.log(`  MD5: ${coverByMD5.size}`);
console.log(`  По имени: ${coverByName.size}`);
console.log(`  Слова: ${coverWordIndex.size}`);
console.log(`  Префиксы: ${coverPrefixIndex.size}`);

// === Сопоставление ===

const results = [];
const stats = {
  direct_cover_url: 0,      // cover_url -> MD5 на диске
  direct_cover_field: 0,    // cover field -> точное имя на диске
  fuzzy_cover_field: 0,     // cover field -> fuzzy match
  fuzzy_title: 0,           // title -> fuzzy match
  no_match: 0
};

for (const book of books) {
  let match = null;
  let method = 'none';
  
  // --- Метод 1: cover_url -> MD5 ---
  if (!match && book.cover_url) {
    const urlParts = book.cover_url.split('/');
    if (urlParts.length === 2) {
      const md5 = urlParts[1].split('-')[0].toLowerCase();
      const found = coverByMD5.get(md5);
      if (found) {
        match = found;
        method = 'direct_cover_url';
      }
    }
  }
  
  // --- Метод 2: cover field -> точное имя ---
  if (!match && book.cover) {
    const coverNameNorm = normalize(book.cover.replace(/\.\w+$/, ''));
    const found = coverByName.get(coverNameNorm);
    if (found) {
      match = found;
      method = 'direct_cover_field';
    }
  }
  
  // --- Метод 3: cover field -> fuzzy (по ключевым словам) ---
  if (!match && book.cover) {
    const coverWords = normalize(book.cover.replace(/\.\w+$/, '')).split(' ').filter(w => w.length > 3);
    if (coverWords.length > 0) {
      // Ищем обложки, содержащие все ключевые слова
      let candidates = null;
      for (const word of coverWords) {
        const covers = coverWordIndex.get(word);
        if (!covers) { candidates = null; break; }
        if (!candidates) {
          candidates = new Set(covers);
        } else {
          candidates = new Set(covers.filter(c => candidates.has(c)));
        }
        if (candidates.size === 0) break;
      }
      
      if (candidates && candidates.size > 0) {
        // Если несколько — берём с наибольшим совпадением слов
        let best = null, bestScore = 0;
        for (const cf of candidates) {
          const cfNorm = normalize(cf.replace(/\.\w+$/, ''));
          let score = 0;
          for (const word of coverWords) {
            if (cfNorm.includes(word)) score++;
          }
          if (score > bestScore) {
            bestScore = score;
            best = cf;
          }
        }
        if (best && bestScore >= Math.min(coverWords.length, 3)) {
          match = best;
          method = 'fuzzy_cover_field';
        }
      }
    }
  }
  
  // --- Метод 4: title -> fuzzy (первые 3-5 значимых слов) ---
  if (!match && book.title) {
    const titleWords = normalize(book.title).split(' ').filter(w => w.length > 4);
    const searchWords = titleWords.slice(0, 5);
    
    if (searchWords.length >= 2) {
      // Ищем по префиксу первых слов
      const firstWord = searchWords[0];
      const prefixCandidates = coverPrefixIndex.get(firstWord.substring(0, 10)) || [];
      
      if (prefixCandidates.length > 0) {
        let best = null, bestScore = 0;
        for (const cf of prefixCandidates) {
          const cfNorm = normalize(cf.replace(/\.\w+$/, ''));
          let score = 0;
          for (const word of searchWords) {
            if (cfNorm.includes(word)) score++;
          }
          if (score > bestScore) {
            bestScore = score;
            best = cf;
          }
        }
        if (best && bestScore >= 2) {
          match = best;
          method = 'fuzzy_title';
        }
      }
    }
  }
  
  // --- Статистика ---
  if (method === 'direct_cover_url') stats.direct_cover_url++;
  else if (method === 'direct_cover_field') stats.direct_cover_field++;
  else if (method === 'fuzzy_cover_field') stats.fuzzy_cover_field++;
  else if (method === 'fuzzy_title') stats.fuzzy_title++;
  else stats.no_match++;
  
  results.push({
    id: book.id,
    title: book.title,
    file_name: book.file_name,
    cover_field: book.cover || null,
    cover_url: book.cover_url || null,
    matched_cover: match,
    method
  });
}

// === Итоги ===
console.log('\n=== РЕЗУЛЬТАТЫ СОПОСТАВЛЕНИЯ ===');
console.log(`  Прямое (cover_url -> MD5):   ${stats.direct_cover_url}`);
console.log(`  Прямое (cover field -> имя): ${stats.direct_cover_field}`);
console.log(`  Fuzzy (cover field):         ${stats.fuzzy_cover_field}`);
console.log(`  Fuzzy (title):               ${stats.fuzzy_title}`);
console.log(`  Без обложки:                 ${stats.no_match}`);
console.log(`  Итого с обложкой:            ${stats.direct_cover_url + stats.direct_cover_field + stats.fuzzy_cover_field + stats.fuzzy_title}`);
console.log(`  Всего книг:                  ${books.length}`);

// === Примеры несопоставленных ===
const unmatched = results.filter(r => r.method === 'none');
console.log(`\n=== ПРИМЕРЫ НЕСОПОСТАВЛЕННЫХ (первые 30) ===`);
for (const r of unmatched.slice(0, 30)) {
  console.log(`  ID ${r.id}: "${r.title}"`);
  console.log(`    cover: ${r.cover_field || '-'}`);
  console.log(`    cover_url: ${r.cover_url || '-'}`);
}

// === Примеры fuzzy-совпадений для проверки ===
console.log(`\n=== ПРИМЕРЫ FUZZY-СОВПАДЕНИЙ (первые 20) ===`);
const fuzzyMatches = results.filter(r => r.method.startsWith('fuzzy'));
for (const r of fuzzyMatches.slice(0, 20)) {
  console.log(`  ID ${r.id} [${r.method}]: "${r.title}"`);
  console.log(`    cover_field: ${r.cover_field || '-'}`);
  console.log(`    => ${r.matched_cover}`);
}

// === Сохраняем полный результат ===
const output = {
  stats,
  unmatched: unmatched.slice(0, 100).map(r => ({
    id: r.id,
    title: r.title,
    file_name: r.file_name,
    cover: r.cover_field,
    cover_url: r.cover_url
  })),
  all_matches: results.map(r => ({
    id: r.id,
    cover_file: r.matched_cover,
    method: r.method
  })).filter(r => r.cover_file)
};

fs.writeFileSync(OUTPUT_FILE, JSON.stringify(output, null, 2), 'utf8');
console.log(`\nРезультаты сохранены в ${OUTPUT_FILE}`);

// === SQL для обновления БД ===
const updateSQL = results
  .filter(r => r.matched_cover && r.method !== 'direct_cover_url')
  .map(r => `UPDATE books SET cover_url = '${r.matched_cover.replace(/'/g, "''")}' WHERE id = ${r.id};`);

if (updateSQL.length > 0) {
  const sqlFile = path.join(__dirname, 'update-covers.sql');
  fs.writeFileSync(sqlFile, updateSQL.join('\n'), 'utf8');
  console.log(`SQL-запросы для обновления сохранены в ${sqlFile} (${updateSQL.length} запросов)`);
}

db.close();
