const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, 'ext', 'catalog.db');
const db = new Database(dbPath, { readonly: true });

// 1. List tables
console.log('=== TABLES ===');
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all();
tables.forEach(t => console.log(t.name));

// 2. Schema for each table
console.log('\n=== SCHEMA ===');
const schema = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' ORDER BY name").all();
schema.forEach(s => console.log(s.sql + '\n'));

// 3. Row counts
console.log('=== ROW COUNTS ===');
tables.forEach(t => {
  const count = db.prepare(`SELECT COUNT(*) as cnt FROM "${t.name}"`).get();
  console.log(`${t.name}: ${count.cnt}`);
});

// 4. Sample data from key tables
console.log('\n=== SAMPLE DATA ===');
tables.forEach(t => {
  const cols = db.prepare(`PRAGMA table_info("${t.name}")`).all();
  const colNames = cols.map(c => c.name);
  const rows = db.prepare(`SELECT * FROM "${t.name}" LIMIT 3`).all();
  console.log(`\n--- ${t.name} ---`);
  console.log('Columns:', colNames.join(', '));
  rows.forEach((r, i) => {
    console.log(`Row ${i}:`, JSON.stringify(r));
  });
});

db.close();
