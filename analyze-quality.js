const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, 'data', 'test6', 'library.db');
const db = new Database(dbPath, { readonly: true });

console.log('=== DETAILED TITLE QUALITY ANALYSIS ===\n');

// Get books with authors
const books = db.prepare(`
  SELECT 
    b.id,
    b.title,
    b.year,
    b.isbn,
    b.description,
    b.language_id,
    b.publisher_id,
    b.pages,
    b.data_quality,
    GROUP_CONCAT(a.name, '; ') as authors
  FROM books b
  LEFT JOIN book_authors ba ON b.id = ba.book_id
  LEFT JOIN enum_authors a ON ba.author_id = a.id
  GROUP BY b.id
`).all();

console.log(`Total books: ${books.length}\n`);

// Quality categories
const qualityIssues = {
  hasAuthor: 0,
  noAuthor: 0,
  hasYear: 0,
  noYear: 0,
  hasISBN: 0,
  hasDescription: 0,
  hasPublisher: 0,
  hasPages: 0,
};

const titleProblems = {
  containsFilename: [],      // Contains .pdf, .djvu, .epub etc.
  containsPath: [],          // Contains file path patterns
  tooLong: [],               // > 150 chars
  tooShort: [],              // < 5 chars
  allCaps: [],               // ALL CAPS (suspicious)
  hasHash: [],               // Contains hash-like strings
  hasTOC: [],                // Contains "toc" or "readme"
  duplicated: [],            // Duplicate titles
  hasUnderscores: [],        // Contains underscores (filename-like)
  hasMetadata: [],           // Contains metadata tags like [2006], М25/2000
  hasAuthorInTitle: [],      // Author name in title
  messyFormat: [],           // Messy formatting
};

// Track duplicates
const titleCounts = {};
books.forEach(b => {
  const normalized = b.title.toLowerCase().trim();
  titleCounts[normalized] = (titleCounts[normalized] || 0) + 1;
});

books.forEach(book => {
  // Basic metadata quality
  if (book.authors) qualityIssues.hasAuthor++;
  else qualityIssues.noAuthor++;
  
  if (book.year) qualityIssues.hasYear++;
  if (book.isbn) qualityIssues.hasISBN++;
  if (book.description) qualityIssues.hasDescription++;
  if (book.publisher_id) qualityIssues.hasPublisher++;
  if (book.pages) qualityIssues.hasPages++;

  const title = book.title;
  
  // Filename patterns
  if (/\.(pdf|djvu|epub|mobi|fb2|azw)(\.| |$)/i.test(title)) {
    titleProblems.containsFilename.push(title);
  }
  
  // File path patterns
  if (/Microsoft Word|\\.doc|\.docx/i.test(title)) {
    titleProblems.containsPath.push(title);
  }
  
  // Length issues
  if (title.length > 150) {
    titleProblems.tooLong.push(title);
  }
  if (title.length < 5) {
    titleProblems.tooShort.push(title);
  }
  
  // ALL CAPS
  if (title === title.toUpperCase() && title.length > 10) {
    titleProblems.allCaps.push(title);
  }
  
  // Hash-like strings
  if (/[a-f0-9]{20,}/i.test(title)) {
    titleProblems.hasHash.push(title);
  }
  
  // TOC, README
  if (/^(toc|readme)$/i.test(title.trim())) {
    titleProblems.hasTOC.push(title);
  }
  
  // Underscores (filename-like)
  if (/[_]{1,}/.test(title) && /[a-z]/.test(title)) {
    titleProblems.hasUnderscores.push(title);
  }
  
  // Metadata tags like [1973], М25/2000
  if (/\[\d{4}\]/.test(title) || /[A-ZА-Я]\d+\/\d+/.test(title)) {
    titleProblems.hasMetadata.push(title);
  }
  
  // Author in title (pattern: Title AuthorName or AuthorName Title)
  if (book.authors) {
    const authorNames = book.authors.split('; ').map(a => {
      const parts = a.trim().split(/\s+/);
      return parts.length > 1 ? parts[parts.length - 1] : a;
    });
    
    for (const authorName of authorNames) {
      if (authorName.length > 3 && title.includes(authorName)) {
        titleProblems.hasAuthorInTitle.push(title);
        break;
      }
    }
  }
  
  // Messy formatting (multiple spaces, mixed patterns)
  if (/  {2,}/.test(title) || /\s{3,}/.test(title)) {
    titleProblems.messyFormat.push(title);
  }
});

// Add duplicates
Object.entries(titleCounts)
  .filter(([_, count]) => count > 1)
  .forEach(([title]) => {
    titleProblems.duplicated.push(title);
  });

// Print results
console.log('--- METADATA QUALITY ---');
console.log(`With authors: ${qualityIssues.hasAuthor} (${(qualityIssues.hasAuthor / books.length * 100).toFixed(1)}%)`);
console.log(`Without authors: ${qualityIssues.noAuthor} (${(qualityIssues.noAuthor / books.length * 100).toFixed(1)}%)`);
console.log(`With year: ${qualityIssues.hasYear} (${(qualityIssues.hasYear / books.length * 100).toFixed(1)}%)`);
console.log(`With ISBN: ${qualityIssues.hasISBN} (${(qualityIssues.hasISBN / books.length * 100).toFixed(1)}%)`);
console.log(`With description: ${qualityIssues.hasDescription} (${(qualityIssues.hasDescription / books.length * 100).toFixed(1)}%)`);
console.log(`With publisher: ${qualityIssues.hasPublisher} (${(qualityIssues.hasPublisher / books.length * 100).toFixed(1)}%)`);
console.log(`With pages: ${qualityIssues.hasPages} (${(qualityIssues.hasPages / books.length * 100).toFixed(1)}%)`);

console.log('\n--- TITLE PROBLEMS ---');
console.log(`With filename extensions: ${titleProblems.containsFilename.length}`);
console.log(`Contains file paths: ${titleProblems.containsPath.length}`);
console.log(`Too long (>150 chars): ${titleProblems.tooLong.length}`);
console.log(`Too short (<5 chars): ${titleProblems.tooShort.length}`);
console.log(`ALL CAPS: ${titleProblems.allCaps.length}`);
console.log(`Hash-like strings: ${titleProblems.hasHash.length}`);
console.log(`TOC/README: ${titleProblems.hasTOC.length}`);
console.log(`Duplicate titles: ${titleProblems.duplicated.length}`);
console.log(`Underscore patterns: ${titleProblems.hasUnderscores.length}`);
console.log(`Metadata tags: ${titleProblems.hasMetadata.length}`);
console.log(`Author in title: ${titleProblems.hasAuthorInTitle.length}`);
console.log(`Messy formatting: ${titleProblems.messyFormat.length}`);

// Show examples
console.log('\n--- EXAMPLES: FILENAME EXTENSIONS ---');
titleProblems.containsFilename.slice(0, 5).forEach((t, i) => console.log(`  ${i + 1}. ${t}`));

console.log('\n--- EXAMPLES: TOO LONG ---');
titleProblems.tooLong.slice(0, 3).forEach((t, i) => console.log(`  ${i + 1}. ${t}`));

console.log('\n--- EXAMPLES: ALL CAPS ---');
titleProblems.allCaps.slice(0, 5).forEach((t, i) => console.log(`  ${i + 1}. ${t}`));

console.log('\n--- EXAMPLES: HASH-LIKE ---');
titleProblems.hasHash.slice(0, 3).forEach((t, i) => console.log(`  ${i + 1}. ${t}`));

console.log('\n--- EXAMPLES: AUTHOR IN TITLE ---');
titleProblems.hasAuthorInTitle.slice(0, 5).forEach((t, i) => console.log(`  ${i + 1}. ${t}`));

console.log('\n--- EXAMPLES: METADATA TAGS ---');
titleProblems.hasMetadata.slice(0, 5).forEach((t, i) => console.log(`  ${i + 1}. ${t}`));

// Overall quality score
const totalProblems = Object.values(titleProblems).reduce((sum, arr) => sum + arr.length, 0);
const booksWithIssues = new Set();

Object.values(titleProblems).forEach(arr => {
  arr.forEach(title => booksWithIssues.add(title));
});

const cleanBooks = books.length - booksWithIssues.size;
console.log('\n--- OVERALL QUALITY SCORE ---');
console.log(`Books with title issues: ${booksWithIssues.size} (${(booksWithIssues.size / books.length * 100).toFixed(1)}%)`);
console.log(`Clean titles: ${cleanBooks} (${(cleanBooks / books.length * 100).toFixed(1)}%)`);
console.log(`Total title problems found: ${totalProblems}`);

// Language analysis
const languages = db.prepare('SELECT id, code FROM enum_languages').all();
console.log('\n--- LANGUAGES ---');
languages.forEach(lang => {
  const count = db.prepare('SELECT COUNT(*) as cnt FROM books WHERE language_id = ?').get(lang.id);
  console.log(`${lang.code}: ${count.cnt}`);
});

// Genre analysis
const genreCount = db.prepare('SELECT COUNT(DISTINCT book_id) as cnt FROM book_genres').get();
console.log(`\n--- GENRES ---`);
console.log(`Books with genres: ${genreCount.cnt} (${(genreCount.cnt / books.length * 100).toFixed(1)}%)`);

// Series analysis
const seriesCount = db.prepare('SELECT COUNT(DISTINCT book_id) as cnt FROM book_series').get();
console.log(`\n--- SERIES ---`);
console.log(`Books in series: ${seriesCount.cnt} (${(seriesCount.cnt / books.length * 100).toFixed(1)}%)`);

db.close();
