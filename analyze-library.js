const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, 'data', 'test6', 'library.db');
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
  try {
    const count = db.prepare(`SELECT COUNT(*) as cnt FROM "${t.name}"`).get();
    console.log(`${t.name}: ${count.cnt}`);
  } catch (e) {
    console.log(`${t.name}: <error>`);
  }
});

// 4. Find books table and analyze titles
console.log('\n=== BOOK TITLES ANALYSIS ===');

// Try to find the books table
const booksTable = 'books';
console.log(`Analyzing table: ${booksTable}`);

// Get columns
const cols = db.prepare(`PRAGMA table_info("${booksTable}")`).all();
console.log('\nColumns:', cols.map(c => c.name).join(', '));

// Find title column
const titleCol = cols.find(c => c.name.toLowerCase().includes('title'))?.name || cols[1]?.name;
console.log(`Title column: ${titleCol}`);

// Get sample titles
const allBooks = db.prepare(`SELECT * FROM "${booksTable}"`).all();
console.log(`\nTotal books: ${allBooks.length}`);

// Analyze title quality
const titles = allBooks.map(b => b[titleCol]).filter(Boolean);

console.log('\n--- SAMPLE TITLES (first 20) ---');
titles.slice(0, 20).forEach((t, i) => console.log(`${i + 1}. ${t}`));

// Quality metrics
console.log('\n--- TITLE QUALITY METRICS ---');

const emptyTitles = titles.filter(t => t.trim() === '').length;
const nullTitles = allBooks.length - titles.length;
const veryShort = titles.filter(t => t.length < 5).length;
const short = titles.filter(t => t.length >= 5 && t.length < 15).length;
const medium = titles.filter(t => t.length >= 15 && t.length < 50).length;
const long = titles.filter(t => t.length >= 50).length;

console.log(`Null/NULL titles: ${nullTitles}`);
console.log(`Empty titles: ${emptyTitles}`);
console.log(`Very short (<5 chars): ${veryShort}`);
console.log(`Short (5-14 chars): ${short}`);
console.log(`Medium (15-49 chars): ${medium}`);
console.log(`Long (50+ chars): ${long}`);

// Check for common patterns
const hasISBN = titles.filter(t => /ISBN|isbn/i.test(t)).length;
const hasFileExt = titles.filter(t => /\.(pdf|epub|mobi|djvu|fb2)(\.| |$)/i.test(t)).length;
const hasUnderscores = titles.filter(t => /_/.test(t)).length;
const hasBrackets = titles.filter(t => /[\[\]\(\)\{\}]/.test(t)).length;
const hasDashes = titles.filter(t => /[-—–]/.test(t)).length;
const hasNumbers = titles.filter(t => /\d/.test(t)).length;
const allCaps = titles.filter(t => t === t.toUpperCase() && t.length > 3).length;
const hasNonAscii = titles.filter(t => /[^\x00-\x7F]/.test(t)).length;
const cyrillic = titles.filter(t => /[\u0400-\u04FF]/.test(t)).length;

console.log('\n--- PATTERNS ---');
console.log(`With "ISBN": ${hasISBN}`);
console.log(`With file extensions: ${hasFileExt}`);
console.log(`With underscores: ${hasUnderscores}`);
console.log(`With brackets: ${hasBrackets}`);
console.log(`With dashes: ${hasDashes}`);
console.log(`With numbers: ${hasNumbers}`);
console.log(`ALL CAPS: ${allCaps}`);
console.log(`Non-ASCII: ${hasNonAscii}`);
console.log(`Cyrillic: ${cyrillic}`);

// Check for duplicates
const titleCounts = {};
titles.forEach(t => {
  const normalized = t.toLowerCase().trim();
  titleCounts[normalized] = (titleCounts[normalized] || 0) + 1;
});
const duplicates = Object.entries(titleCounts).filter(([_, count]) => count > 1);
console.log(`\nDuplicate titles: ${duplicates.length}`);
if (duplicates.length > 0 && duplicates.length <= 10) {
  duplicates.forEach(([title, count]) => console.log(`  "${title}" (${count} times)`));
} else if (duplicates.length > 10) {
  console.log('Top 10 duplicates:');
  duplicates.slice(0, 10).forEach(([title, count]) => console.log(`  "${title}" (${count} times)`));
}

// Potentially problematic titles
console.log('\n--- PROBLEMATIC TITLES ---');
const problematic = titles.filter(t => {
  const normalized = t.trim();
  return normalized.length < 5 || 
         normalized === normalized.toUpperCase() && normalized.length > 5 ||
         /_[a-z]/.test(normalized) ||
         /\.(pdf|epub|mobi|djvu)/i.test(normalized);
});

if (problematic.length > 0) {
  console.log(`Found ${problematic.length} potentially problematic titles:`);
  problematic.slice(0, 30).forEach((t, i) => console.log(`  ${i + 1}. ${t}`));
  if (problematic.length > 30) console.log(`  ... and ${problematic.length - 30} more`);
}

// Title length statistics
const lengths = titles.map(t => t.length);
const avgLength = lengths.reduce((a, b) => a + b, 0) / lengths.length;
const minLength = Math.min(...lengths);
const maxLength = Math.max(...lengths);
console.log('\n--- LENGTH STATISTICS ---');
console.log(`Average length: ${avgLength.toFixed(1)} chars`);
console.log(`Min length: ${minLength}`);
console.log(`Max length: ${maxLength}`);

db.close();
