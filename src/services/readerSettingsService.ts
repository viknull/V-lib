import { getDb } from '@/libs/database';

export interface ReaderSettings {
  userId: number;
  scrolledMode: boolean;
  theme: string;
  fontFamily?: string;
  fontSize: number;
  lineHeight: number;
  marginSize: number;
  textAlign: string;
  hyphenation: boolean;
  backgroundColor?: string;
}

export const readerSettingsService = {
  getSettings(userId: number): ReaderSettings | null {
    const db = getDb();
    const stmt = db.prepare('SELECT * FROM reader_settings WHERE user_id = ?');
    const row = stmt.get(userId) as any;
    
    if (!row) return null;
    
    return {
      userId: row.user_id,
      scrolledMode: row.scrolled_mode === 1,
      theme: row.theme,
      fontFamily: row.font_family,
      fontSize: row.font_size,
      lineHeight: row.line_height,
      marginSize: row.margin_size,
      textAlign: row.text_align,
      hyphenation: row.hyphenation === 1,
      backgroundColor: row.background_color,
    };
  },

  updateSettings(userId: number, settings: Partial<ReaderSettings>): void {
    const db = getDb();
    const existing = this.getSettings(userId);

    if (existing) {
      const updateStmt = db.prepare(`
        UPDATE reader_settings
        SET scrolled_mode = COALESCE(?, scrolled_mode),
            theme = COALESCE(?, theme),
            font_family = COALESCE(?, font_family),
            font_size = COALESCE(?, font_size),
            line_height = COALESCE(?, line_height),
            margin_size = COALESCE(?, margin_size),
            text_align = COALESCE(?, text_align),
            hyphenation = COALESCE(?, hyphenation),
            background_color = COALESCE(?, background_color),
            updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ?
      `);
      updateStmt.run(
        settings.scrolledMode !== undefined ? (settings.scrolledMode ? 1 : 0) : null,
        settings.theme || null,
        settings.fontFamily || null,
        settings.fontSize || null,
        settings.lineHeight || null,
        settings.marginSize || null,
        settings.textAlign || null,
        settings.hyphenation !== undefined ? (settings.hyphenation ? 1 : 0) : null,
        settings.backgroundColor || null,
        userId
      );
    } else {
      const insertStmt = db.prepare(`
        INSERT INTO reader_settings (user_id, scrolled_mode, theme, font_family, font_size, line_height, margin_size, text_align, hyphenation, background_color)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      insertStmt.run(
        userId,
        settings.scrolledMode ? 1 : 0,
        settings.theme || 'light',
        settings.fontFamily || null,
        settings.fontSize || 16,
        settings.lineHeight || 1.5,
        settings.marginSize || 20,
        settings.textAlign || 'justify',
        settings.hyphenation ? 1 : 0,
        settings.backgroundColor || null
      );
    }
  },
};
