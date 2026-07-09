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
  .filter(l => l.length > 0 && !l.startsWith('--'));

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
    .replace(/[.,\/\\:\*\?"<>\|\[\]\(\)\{\}\-–—_!\s+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Извлекаем слова из строки (длиной > 2)
function getWords(str) {
  return normalize(str).split(' ').filter(w => w.length > 2);
}

// Jaccard similarity между двумя множествами слов
function jaccardSimilarity(setA, setB) {
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const w of setA) { if (setB.has(w)) intersection++; }
  const union = setA.size + setB.size - intersection;
  return intersection / union;
}

// === Строим индексы обложек ===
const coverByName = new Map();     // нормализованное имя -> файл
const coverWordSets = [];          // [{file, words: Set}] для быстрого поиска

for (const cf of coverFiles) {
  const nameWithoutExt = cf.replace(/\.\w+$/, '');
  const norm = normalize(nameWithoutExt);
  if (norm) {
    coverByName.set(norm, cf);
  }
  const words = new Set(getWords(nameWithoutExt));
  if (words.size > 0) {
    coverWordSets.push({ file: cf, words });
  }
}

console.log(`\nИндексы обложек:`);
console.log(`  По имени: ${coverByName.size}`);
console.log(`  Словарных наборов: ${coverWordSets.length}`);

// Создаём обратный индекс: слово -> [индексы в coverWordSets]
const wordToCovers = new Map();
for (let i = 0; i < coverWordSets.length; i++) {
  for (const word of coverWordSets[i].words) {
    if (!wordToCovers.has(word)) wordToCovers.set(word, []);
    wordToCovers.get(word).push(i);
  }
}
console.log(`  Уникальных слов: ${wordToCovers.size}`);

// === Сопоставление ===
const results = [];
const stats = {
  direct_cover_field: 0,    // cover field -> точное имя на диске
  fuzzy_cover_field: 0,     // cover field -> fuzzy match (высокая точность)
  no_match: 0
};

// Строим inverted index для быстрого fuzzy поиска
function findBestCoverMatch(searchText, minJaccard = 0.3) {
  const searchWords = new Set(getWords(searchText));
  if (searchWords.size === 0) return null;
  
  // Находим кандидатов: обложки, у которых есть хотя бы одно общее слово
  const candidateIndices = new Set();
  for (const word of searchWords) {
    const indices = wordToCovers.get(word);
    if (indices) {
      for (const idx of indices) candidateIndices.add(idx);
    }
  }
  
  if (candidateIndices.size === 0) return null;
  
  // Находим лучший по Jaccard
  let bestIdx = -1, bestScore = 0;
  for (const idx of candidateIndices) {
    const score = jaccardSimilarity(searchWords, coverWordSets[idx].words);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  }
  
  if (bestScore >= minJaccard) {
    return { file: coverWordSets[bestIdx].file, score: bestScore };
  }
  return null;
}

for (const book of books) {
  let match = null;
  let method = 'none';
  
  // --- Метод 1: cover field -> точное имя ---
  if (!match && book.cover) {
    const coverNameNorm = normalize(book.cover.replace(/\.\w+$/, ''));
    const found = coverByName.get(coverNameNorm);
    if (found) {
      match = found;
      method = 'direct_cover_field';
    }
  }
  
  // --- Метод 2: cover field -> fuzzy с высоким порогом ---
  if (!match && book.cover) {
    const result = findBestCoverMatch(book.cover, 0.4);
    if (result) {
      match = result.file;
      method = 'fuzzy_cover_field';
    }
  }
  
  // --- Статистика ---
  if (method === 'direct_cover_field') stats.direct_cover_field++;
  else if (method === 'fuzzy_cover_field') stats.fuzzy_cover_field++;
  else stats.no_match++;
  
  results.push({
    id: book.id,
    title: book.title,
    cover_field: book.cover || null,
    matched_cover: match,
    method
  });
}

// === Итоги ===
console.log('\n=== РЕЗУЛЬТАТЫ СОПОСТАВЛЕНИЯ ===');
console.log(`  Прямое (cover field -> имя): ${stats.direct_cover_field}`);
console.log(`  Fuzzy (cover field, Jaccard>=0.4): ${stats.fuzzy_cover_field}`);
console.log(`  Без обложки:                   ${stats.no_match}`);
console.log(`  Итого с обложкой:              ${stats.direct_cover_field + stats.fuzzy_cover_field}`);
console.log(`  Всего книг:                    ${books.length}`);

// === Примеры несопоставленных ===
const unmatched = results.filter(r => r.method === 'none');
console.log(`\n=== ПРИМЕРЫ НЕСОПОСТАВЛЕННЫХ (первые 20) ===`);
for (const r of unmatched.slice(0, 20)) {
  console.log(`  ID ${r.id}: "${r.title.substring(0, 80)}..."`);
  console.log(`    cover: ${r.cover_field || '-'}`);
}

// === Примеры fuzzy для ручной проверки ===
console.log(`\n=== ПРИМЕРЫ FUZZY-СОВПАДЕНИЙ (первые 20) ===`);
const fuzzyMatches = results.filter(r => r.method === 'fuzzy_cover_field');
for (const r of fuzzyMatches.slice(0, 20)) {
  const book = books.find(b => b.id === r.id);
  console.log(`  ID ${r.id}: "${book.title.substring(0, 70)}..."`);
  console.log(`    cover_field: ${r.cover_field ? r.cover_field.substring(0, 60) : '-'}`);
  console.log(`    => ${r.matched_cover}`);
}

// === Сохраняем результат ===
const output = {
  stats,
  unmatched_count: stats.no_match,
  matched_count: stats.direct_cover_field + stats.fuzzy_cover_field,
  unmatched_examples: unmatched.slice(0, 50).map(r => ({
    id: r.id,
    title: r.title,
    cover: r.cover_field
  })),
  fuzzy_examples: fuzzyMatches.slice(0, 50).map(r => {
    const book = books.find(b => b.id === r.id);
    return {
      id: r.id,
      title: book.title,
      cover_field: r.cover_field,
      matched_cover: r.matched_cover
    };
  }),
  // Все сопоставления
  all_matches: results
    .filter(r => r.matched_cover)
    .map(r => ({ id: r.id, cover_file: r.matched_cover, method: r.method }))
};

fs.writeFileSync(OUTPUT_FILE, JSON.stringify(output, null, 2), 'utf8');
console.log(`\nРезультаты сохранены в ${OUTPUT_FILE}`);

// SQL для обновления
const updateSQL = results
  .filter(r => r.matched_cover && r.method === 'fuzzy_cover_field')
  .map(r => `UPDATE books SET cover_url = '${r.matched_cover.replace(/'/g, "''")}' WHERE id = ${r.id};`);

if (updateSQL.length > 0) {
  const sqlFile = path.join(__dirname, 'update-covers-fuzzy.sql');
  fs.writeFileSync(sqlFile, updateSQL.join('\n'), 'utf8');
  console.log(`SQL для fuzzy-обновления: ${sqlFile} (${updateSQL.length} запросов)`);
}

// Файл соответствия: book_id -> cover_file
const mappingFile = path.join(__dirname, 'book-cover-mapping.tsv');
const tsvLines = ['book_id\tcover_file\tmethod'];
for (const r of results) {
  if (r.matched_cover) {
    tsvLines.push(`${r.id}\t${r.matched_cover}\t${r.method}`);
  }
}
fs.writeFileSync(mappingFile, tsvLines.join('\n'), 'utf8');
console.log(`TSV-файл соответствия: ${mappingFile}`);

db.close();
