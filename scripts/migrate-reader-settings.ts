import { getDb } from '../src/libs/database';

export function migrateReaderSettings() {
  const db = getDb();
  
  // Создаём таблицу настроек читалки
  db.exec(`
    CREATE TABLE IF NOT EXISTS reader_settings (
      user_id INTEGER PRIMARY KEY,
      scrolled_mode INTEGER DEFAULT 0,
      theme TEXT DEFAULT 'light',
      font_family TEXT,
      font_size INTEGER DEFAULT 16,
      line_height REAL DEFAULT 1.5,
      margin_size INTEGER DEFAULT 20,
      text_align TEXT DEFAULT 'justify',
      hyphenation INTEGER DEFAULT 0,
      background_color TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  // Копируем данные из user_settings если они есть
  db.exec(`
    INSERT OR IGNORE INTO reader_settings (user_id, scrolled_mode, theme, font_family, font_size, line_height, margin_size, text_align, hyphenation)
    SELECT user_id, scroll_mode, theme, font_family, font_size, line_height, margin_size, text_align, hyphenation
    FROM user_settings
  `);

  console.log('Reader settings table created/migrated');
}

migrateReaderSettings();
