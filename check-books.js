const sqlite3 = require('better-sqlite3');
const db = sqlite3('data/library.db');

console.log('Books:');
const books = db.prepare('SELECT id, hash, title, file_path FROM books').all();
console.log(JSON.stringify(books, null, 2));

db.close();
