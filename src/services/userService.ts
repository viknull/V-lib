import { getDb } from '@/libs/database';
import { User, UserSettings } from '@/types';

export const userService = {
  findById(id: number): User | undefined {
    const db = getDb();
    const stmt = db.prepare('SELECT * FROM users WHERE id = ?');
    return stmt.get(id) as User | undefined;
  },

  findByUsername(username: string): User | undefined {
    const db = getDb();
    const stmt = db.prepare('SELECT * FROM users WHERE username = ?');
    return stmt.get(username) as User | undefined;
  },

  getSettings(userId: number): UserSettings | null {
    const db = getDb();
    const stmt = db.prepare('SELECT * FROM user_settings WHERE user_id = ?');
    return stmt.get(userId) as UserSettings | null;
  },

  updateSettings(userId: number, settings: Partial<UserSettings>): void {
    const db = getDb();
    const existing = this.getSettings(userId);
    
    if (existing) {
      const updateStmt = db.prepare(`
        UPDATE user_settings 
        SET theme = COALESCE(?, theme),
            font_family = COALESCE(?, font_family),
            font_size = COALESCE(?, font_size),
            line_height = COALESCE(?, line_height),
            margin_size = COALESCE(?, margin_size),
            scroll_mode = COALESCE(?, scroll_mode),
            text_align = COALESCE(?, text_align),
            hyphenation = COALESCE(?, hyphenation)
        WHERE user_id = ?
      `);
      updateStmt.run(
        settings.theme,
        settings.fontFamily,
        settings.fontSize,
        settings.lineHeight,
        settings.marginSize,
        settings.scrollMode ? 1 : 0,
        settings.textAlign,
        settings.hyphenation ? 1 : 0,
        userId
      );
    } else {
      const insertStmt = db.prepare(`
        INSERT INTO user_settings (user_id, theme, font_family, font_size, line_height, margin_size, scroll_mode, text_align, hyphenation)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      insertStmt.run(
        userId,
        settings.theme || 'light',
        settings.fontFamily,
        settings.fontSize || 16,
        settings.lineHeight || 1.5,
        settings.marginSize || 20,
        settings.scrollMode ? 1 : 0,
        settings.textAlign || 'justify',
        settings.hyphenation ? 1 : 0
      );
    }
  },
};
