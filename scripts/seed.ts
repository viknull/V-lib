import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');
const dbPath = join(rootDir, 'data', 'library.db');

const db = new Database(dbPath);

console.log('Seeding database with default users...');

// Пользователи по умолчанию
const defaultUsers = [
  { username: 'admin', password: 'admin' },
  { username: 'user1', password: 'user1' },
  { username: 'user2', password: 'user2' },
];

// Хеширование пароля с bcrypt
function hashPassword(password: string): string {
  return bcrypt.hashSync(password, 10);
}

const stmt = db.prepare(`
  INSERT OR IGNORE INTO users (username, password_hash)
  VALUES (?, ?)
`);

// Создаём настройки по умолчанию для каждого пользователя
const settingsStmt = db.prepare(`
  INSERT INTO user_settings (user_id, theme, font_size, line_height)
  VALUES (?, ?, ?, ?)
  ON CONFLICT(user_id) DO NOTHING
`);

for (const user of defaultUsers) {
  const passwordHash = hashPassword(user.password);
  
  try {
    const result = stmt.run(user.username, passwordHash);
    if (result.changes > 0) {
      const userId = Number(result.lastInsertRowid);
      console.log(`✅ Created user: ${user.username} (ID: ${userId})`);
      
      // Создаём настройки по умолчанию
      settingsStmt.run(userId, 'light', 16, 1.5);
    } else {
      console.log(`⚠️  User already exists: ${user.username}`);
    }
  } catch (error) {
    console.error(`❌ Error creating user ${user.username}:`, error);
  }
}

console.log('\n📋 Default users:');
console.log('┌─────────┬─────────┐');
console.log('│ Login   │ Password│');
console.log('├─────────┼─────────┤');
console.log('│ admin   │ admin   │');
console.log('│ user1   │ user1   │');
console.log('│ user2   │ user2   │');
console.log('└─────────┴─────────┘');

db.close();
console.log('\n✅ Seeding completed!');
