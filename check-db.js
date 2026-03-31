const Database = require('better-sqlite3');
const db = new Database('data/library.db');

console.log('Users in database:');
const users = db.prepare('SELECT id, username, length(password_hash) as hash_len FROM users').all();
console.log(users);

console.log('\nUser details:');
const details = db.prepare('SELECT * FROM users').all();
console.log(details);

db.close();
