const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

const dbPath = path.join(__dirname, 'ext', 'catalog.db');
const db = new Database(dbPath);

// Загружаем обложки из covers.txt
const COVERS_FILE = path.join(__dirname, 'covers.txt');
const coverFiles = new Set(
  fs.readFileSync(COVERS_FILE, 'utf8')
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.length > 0 && !l.startsWith('--'))
);
console.log(`Обложек в covers.txt: ${coverFiles.size}`);

// Загружаем mapping
const mappingFile = path.join(__dirname, 'book-cover-mapping.tsv');
const mappingLines = fs.readFileSync(mappingFile, 'utf8').split('\n').slice(1);
const mapping = new Map();
for (const line of mappingLines) {
  const parts = line.split('\t');
  if (parts.length === 3) {
    mapping.set(parseInt(parts[0]), { cover: parts[1], method: parts[2] });
  }
}
console.log(`Записей в mapping: ${mapping.size}`);

// === Шаг 1: Находим все книги с cover_url, файла которых нет в covers.txt ===
const booksWithCoverUrl = db.prepare(`
  SELECT id, cover_url FROM books WHERE cover_url IS NOT NULL AND cover_url != ''
`).all();

console.log(`\nКниг с cover_url: ${booksWithCoverUrl.length}`);

let invalidCount = 0;
const invalidIds = [];

for (const book of booksWithCoverUrl) {
  const coverUrl = book.cover_url;
  // Проверяем: это MD5-путь (типа "3280000/xxx-g.jpg") или просто имя файла?
  if (coverUrl.includes('/')) {
    // MD5-формат: берём имя файла
    const fileName = coverUrl.split('/').pop();
    if (!coverFiles.has(fileName)) {
      invalidCount++;
      invalidIds.push(book.id);
    }
  } else {
    // Простое имя файла
    if (!coverFiles.has(coverUrl)) {
      invalidCount++;
      invalidIds.push(book.id);
    }
  }
}

console.log(`Обложек, отсутствующих на диске: ${invalidCount}`);

// === Шаг 2: Очищаем невалидные cover_url ===
if (invalidIds.length > 0) {
  console.log('\nОчистка невалидных cover_url...');
  
  const clearStmt = db.prepare(`UPDATE books SET cover_url = '' WHERE id = ?`);
  const txn = db.transaction((ids) => {
    for (const id of ids) {
      clearStmt.run(id);
    }
  });
  
  txn(invalidIds);
  console.log(`Очищено записей: ${invalidIds.length}`);
}

// === Шаг 3: Применяем mapping — только для книг с пустым cover_url ===
console.log('\nПрименение mapping...');

const updateStmt = db.prepare(`
  UPDATE books SET cover_url = ? WHERE id = ? AND (cover_url IS NULL OR cover_url = '')
`);

let updated = 0;
let skipped = 0;

const txn = db.transaction((mapping) => {
  for (const [id, data] of mapping) {
    const result = updateStmt.run(data.cover, id);
    if (result.changes > 0) updated++;
    else skipped++;
  }
});

txn(mapping);

console.log(`Обновлено: ${updated}`);
console.log(`Пропущено (уже есть cover_url): ${skipped}`);

// === Итоговая проверка ===
const finalCheck = db.prepare(`
  SELECT COUNT(*) as cnt FROM books WHERE cover_url IS NOT NULL AND cover_url != ''
`).get();
console.log(`\nИтого книг с cover_url: ${finalCheck.cnt}`);

// Проверяем что все cover_url теперь валидны
const stillInvalid = db.prepare(`
  SELECT id, cover_url FROM books WHERE cover_url IS NOT NULL AND cover_url != ''
`).all();

let stillBad = 0;
for (const book of stillInvalid) {
  const coverUrl = book.cover_url;
  const fileName = coverUrl.includes('/') ? coverUrl.split('/').pop() : coverUrl;
  if (!coverFiles.has(fileName)) {
    stillBad++;
    if (stillBad <= 5) {
      console.log(`  ID ${book.id}: cover_url="${coverUrl}" — файла нет на диске`);
    }
  }
}
console.log(`Осталось невалидных cover_url: ${stillBad}`);

// Примеры
const samples = db.prepare(`
  SELECT id, title, cover, cover_url FROM books WHERE cover_url != '' ORDER BY id LIMIT 10
`).all();
console.log('\nПримеры:');
for (const s of samples) {
  console.log(`  ID ${s.id}: cover="${s.cover}" => cover_url="${s.cover_url}"`);
}

db.close();
console.log('\nГотово.');
