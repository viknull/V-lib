const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, 'ext', 'catalog.db');
const db = new Database(dbPath);

const mappingFile = path.join(__dirname, 'book-cover-mapping.tsv');
const fs = require('fs');

// Читаем TSV
const lines = fs.readFileSync(mappingFile, 'utf8').split('\n').slice(1); // skip header
console.log(`Записей в mapping: ${lines.length}`);

// Парсим
const mappings = [];
for (const line of lines) {
  const parts = line.split('\t');
  if (parts.length === 3) {
    mappings.push({ id: parseInt(parts[0]), cover: parts[1], method: parts[2] });
  }
}

console.log(`  Прямых: ${mappings.filter(m => m.method === 'direct_cover_field').length}`);
console.log(`  Fuzzy:  ${mappings.filter(m => m.method === 'fuzzy_cover_field').length}`);

// Обновляем БД — только те книги, у которых cover_url пустой или null
const updateStmt = db.prepare(`
  UPDATE books SET cover_url = ? WHERE id = ? AND (cover_url IS NULL OR cover_url = '')
`);

let updated = 0;
let skipped = 0;

const txn = db.transaction((mappings) => {
  for (const m of mappings) {
    const result = updateStmt.run(m.cover, m.id);
    if (result.changes > 0) updated++;
    else skipped++;
  }
});

console.log('\nВыполняется обновление БД...');
txn(mappings);

console.log(`\nОбновлено записей: ${updated}`);
console.log(`Пропущено (уже есть cover_url): ${skipped}`);

// Проверка
const check = db.prepare(`SELECT COUNT(*) as cnt FROM books WHERE cover_url IS NOT NULL AND cover_url != ''`).get();
console.log(`Всего книг с cover_url после обновления: ${check.cnt}`);

// Примеры обновлённых
const samples = db.prepare(`
  SELECT id, title, cover, cover_url FROM books WHERE cover_url != '' ORDER BY id LIMIT 10
`).all();
console.log('\nПримеры:');
for (const s of samples) {
  console.log(`  ID ${s.id}: cover="${s.cover}" => cover_url="${s.cover_url}"`);
}

db.close();
