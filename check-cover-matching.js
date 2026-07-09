const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const dbPath = path.join(__dirname, 'ext', 'catalog.db');
const db = new Database(dbPath, { readonly: true });

const FILES_ROOT = '\\\\192.168.1.73\\database\\files\\';
const COVERS_ROOT = '\\\\192.168.1.73\\database\\covers\\';

// Нормализация строки
function normalize(str) {
  if (!str) return '';
  return str.toLowerCase()
    .replace(/[.,\/\\:\*\?"<>\|\[\]\(\)\{\}\-–—_!\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Проверка существования файла
function fileExists(filePath) {
  try {
    return fs.existsSync(filePath);
  } catch {
    return false;
  }
}

// Получить все обложки с сетевого диска
function getAllCoversFromDisk() {
  const covers = [];
  console.log('Сканирование папки обложек...');
  
  try {
    const dirs = fs.readdirSync(COVERS_ROOT);
    let dirCount = 0;
    
    for (const dir of dirs) {
      const dirPath = path.join(COVERS_ROOT, dir);
      if (!fs.statSync(dirPath).isDirectory()) continue;
      dirCount++;
      
      try {
        const files = fs.readdirSync(dirPath);
        for (const file of files) {
          if (/\.(jpg|jpeg|png|gif|webp|jxl)$/i.test(file)) {
            covers.push({
              dir,
              file,
              fullPath: path.join(COVERS_ROOT, dir, file),
              nameNormalized: normalize(file.replace(/\.\w+$/, ''))
            });
          }
        }
      } catch (e) {
        // skip
      }
      
      if (dirCount % 500 === 0) {
        process.stdout.write(`\r  Обработано папок: ${dirCount}`);
      }
    }
    process.stdout.write('\r  Обработано папок: ' + dirCount + '\n');
  } catch (e) {
    console.error(`Ошибка: ${e.message}`);
    return [];
  }
  
  console.log(`Найдено обложек на диске: ${covers.length}`);
  return covers;
}

// Строим индекс обложек по MD5
function buildCoverIndexByMD5(covers) {
  const index = new Map();
  for (const cover of covers) {
    // Извлекаем MD5 из имени файла (часть до -g.jpg, -d.jpg и т.д.)
    const md5Match = cover.file.match(/^([a-f0-9]{32})/i);
    if (md5Match) {
      const md5 = md5Match[1].toLowerCase();
      index.set(md5, cover);
    }
  }
  console.log(`Индексировано обложек по MD5: ${index.size}`);
  return index;
}

// Строим индекс обложек по нормализованному имени
function buildCoverIndexByName(covers) {
  const index = new Map();
  for (const cover of covers) {
    index.set(cover.nameNormalized, cover);
  }
  console.log(`Индексировано обложек по имени: ${index.size}`);
  return index;
}

// Строим индекс обложек по словам в имени
function buildCoverWordIndex(covers) {
  const index = new Map();
  for (const cover of covers) {
    const words = cover.nameNormalized.split(' ').filter(w => w.length > 2);
    for (const word of words) {
      if (!index.has(word)) index.set(word, []);
      index.get(word).push(cover);
    }
  }
  console.log(`Построен словесный индекс: ${index.size} уникальных слов`);
  return index;
}

// Получаем все книги
const books = db.prepare(`
  SELECT 
    b.id, b.title, b.file_name, b.file_ext, b.cover, b.cover_url, b.isbn,
    (SELECT GROUP_CONCAT(a.name, ', ') 
     FROM book_authors ba JOIN authors a ON a.id = ba.author_id 
     WHERE ba.book_id = b.id) as authors
  FROM books b
  WHERE b.duplicate_of IS NULL
`).all();

console.log(`\nВсего книг для проверки: ${books.length}\n`);

// === ШАГ 1: Прямое соответствие по cover_url ===
console.log('=== ШАГ 1: Прямое соответствие по cover_url ===');

const coverIndexMD5 = buildCoverIndexByMD5(getAllCoversFromDisk());

const results = [];
let directMatch = 0;
let coverUrlMissing = 0;

for (const book of books) {
  const result = {
    id: book.id,
    title: book.title,
    file_name: book.file_name,
    cover_field: book.cover,
    cover_url: book.cover_url,
    matchedCover: null,
    matchMethod: 'none'
  };

  if (book.cover_url) {
    // Извлекаем MD5 из cover_url
    const urlParts = book.cover_url.split('/');
    if (urlParts.length === 2) {
      const md5 = urlParts[1].split('-')[0].toLowerCase();
      const found = coverIndexMD5.get(md5);
      
      if (found) {
        result.matchedCover = found.fullPath;
        result.matchMethod = 'direct_url';
        directMatch++;
      } else {
        result.matchMethod = 'url_not_found';
        coverUrlMissing++;
      }
    }
  }
  
  results.push(result);
}

console.log(`\nНайдено по cover_url: ${directMatch}`);
console.log(`cover_url указан, но файл отсутствует: ${coverUrlMissing}`);

// === ШАГ 2: Прямое соответствие по полю cover ===
console.log('\n=== ШАГ 2: Соответствие по полю cover ===');

const coverIndexName = buildCoverIndexByName(getAllCoversFromDisk());

let coverFieldMatch = 0;
let noMatchYet = 0;

for (const r of results) {
  if (r.matchMethod !== 'none') continue;
  
  const book = books.find(b => b.id === r.id);
  if (book && book.cover) {
    const coverName = normalize(book.cover.replace(/\.\w+$/, ''));
    const found = coverIndexName.get(coverName);
    
    if (found) {
      r.matchedCover = found.fullPath;
      r.matchMethod = 'direct_cover_field';
      coverFieldMatch++;
    } else {
      noMatchYet++;
    }
  } else {
    noMatchYet++;
  }
}

console.log(`Найдено по полю cover: ${coverFieldMatch}`);
console.log(`Ещё не найдено: ${noMatchYet}`);

// === ШАГ 3: Эвристическое сопоставление ===
console.log('\n=== ШАГ 3: Эвристическое сопоставление ===');

const coverWordIndex = buildCoverWordIndex(getAllCoversFromDisk());

let heuristicMatch = 0;
let stillNoMatch = 0;

for (const r of results) {
  if (r.matchMethod !== 'none') continue;
  
  const book = books.find(b => b.id === r.id);
  if (!book) { stillNoMatch++; continue; }
  
  // Собираем ключевые слова из title + cover
  const searchTerms = new Set();
  
  if (book.cover) {
    const coverWords = normalize(book.cover.replace(/\.\w+$/, '')).split(' ').filter(w => w.length > 2);
    for (const w of coverWords) searchTerms.add(w);
  }
  
  if (book.title) {
    const titleWords = normalize(book.title).split(' ').filter(w => w.length > 3);
    // Берём первые 5 значимых слов
    for (const w of titleWords.slice(0, 5)) searchTerms.add(w);
  }
  
  // Ищем обложки по совпадению наибольшего числа слов
  const candidates = new Map();
  
  for (const term of searchTerms) {
    const matchingCovers = coverWordIndex.get(term) || [];
    for (const cover of matchingCovers) {
      if (!candidates.has(cover.fullPath)) {
        candidates.set(cover.fullPath, { cover, score: 0, matchedWords: [] });
      }
      const entry = candidates.get(cover.fullPath);
      entry.score++;
      entry.matchedWords.push(term);
    }
  }
  
  // Находим лучший кандидат
  let bestCandidate = null;
  let bestScore = 0;
  
  for (const [fullPath, data] of candidates) {
    // Минимум 2 совпавших слова
    if (data.score >= 2 && data.score > bestScore) {
      // Проверяем, что все ключевые слова из cover_field присутствуют
      if (book.cover) {
        const coverWords = normalize(book.cover.replace(/\.\w+$/, '')).split(' ').filter(w => w.length > 2);
        const allMatch = coverWords.every(w => data.matchedWords.includes(w));
        if (allMatch && coverWords.length > 0) {
          bestScore = data.score;
          bestCandidate = data.cover;
        }
      } else {
        bestScore = data.score;
        bestCandidate = data.cover;
      }
    }
  }
  
  if (bestCandidate) {
    r.matchedCover = bestCandidate.fullPath;
    r.matchMethod = 'heuristic_cover_field';
    heuristicMatch++;
  } else {
    // Пробуем по title (первые 3 слова)
    if (book.title) {
      const titleWords = normalize(book.title).split(' ').filter(w => w.length > 3).slice(0, 3);
      
      if (titleWords.length >= 2) {
        const titleCandidates = new Map();
        
        for (const term of titleWords) {
          const matchingCovers = coverWordIndex.get(term) || [];
          for (const cover of matchingCovers) {
            if (!titleCandidates.has(cover.fullPath)) {
              titleCandidates.set(cover.fullPath, { cover, score: 0 });
            }
            titleCandidates.get(cover.fullPath).score++;
          }
        }
        
        for (const [fullPath, data] of titleCandidates) {
          if (data.score === titleWords.length && data.score > bestScore) {
            bestScore = data.score;
            bestCandidate = data.cover;
          }
        }
      }
    }
    
    if (bestCandidate) {
      r.matchedCover = bestCandidate.fullPath;
      r.matchMethod = 'heuristic_title';
      heuristicMatch++;
    } else {
      stillNoMatch++;
    }
  }
}

console.log(`Эвристически найдено: ${heuristicMatch}`);
console.log(`Осталось без обложки: ${stillNoMatch}`);

// === ИТОГИ ===
console.log('\n=== ИТОГИ ===');
console.log(`Всего книг: ${results.length}`);
console.log(`  Прямое соответствие (cover_url): ${results.filter(r => r.matchMethod === 'direct_url').length}`);
console.log(`  Прямое соответствие (cover field): ${results.filter(r => r.matchMethod === 'direct_cover_field').length}`);
console.log(`  Эвристическое: ${results.filter(r => r.matchMethod.startsWith('heuristic')).length}`);
console.log(`  Без обложки: ${results.filter(r => r.matchMethod === 'none').length}`);

// === Примеры проблемных книг ===
console.log('\n=== ПРИМЕРЫ: cover_url указан, но файл НЕ найден (первые 15) ===');
const missingByUrl = results.filter(r => r.matchMethod === 'url_not_found').slice(0, 15);
for (const r of missingByUrl) {
  console.log(`  ID ${r.id}: "${r.title}"`);
  console.log(`    cover_url: ${r.cover_url}`);
  console.log(`    cover: ${r.cover_field || '-'}`);
}

console.log('\n=== ПРИМЕРЫ: книги без обложки (первые 15) ===');
const noCover = results.filter(r => r.matchMethod === 'none').slice(0, 15);
for (const r of noCover) {
  const book = books.find(b => b.id === r.id);
  console.log(`  ID ${r.id}: "${r.title}"`);
  console.log(`    file: ${r.file_name}`);
  console.log(`    cover: ${r.cover_field || '-'}`);
  console.log(`    cover_url: ${r.cover_url || '-'}`);
}

// === Сохраняем результаты ===
const output = {
  totalBooks: results.length,
  matched: {
    direct_url: results.filter(r => r.matchMethod === 'direct_url').length,
    direct_cover_field: results.filter(r => r.matchMethod === 'direct_cover_field').length,
    heuristic_cover_field: results.filter(r => r.matchMethod === 'heuristic_cover_field').length,
    heuristic_title: results.filter(r => r.matchMethod === 'heuristic_title').length,
    total_matched: results.filter(r => r.matchMethod !== 'none').length,
    no_cover: results.filter(r => r.matchMethod === 'none').length,
  },
  unmatched_examples: results.filter(r => r.matchMethod === 'none').slice(0, 50).map(r => ({
    id: r.id,
    title: r.title,
    file_name: r.file_name,
    cover: r.cover_field,
    cover_url: r.cover_url
  })),
  cover_url_missing_examples: results.filter(r => r.matchMethod === 'url_not_found').slice(0, 50).map(r => ({
    id: r.id,
    title: r.title,
    cover_url: r.cover_url,
    cover: r.cover_field
  }))
};

fs.writeFileSync(
  path.join(__dirname, 'cover-match-results.json'),
  JSON.stringify(output, null, 2),
  'utf8'
);

console.log('\nРезультаты сохранены в cover-match-results.json');

db.close();
