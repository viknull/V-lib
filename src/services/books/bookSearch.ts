import { normalizeYo } from '@/libs/database';

const FTS_SPECIAL_CHARACTERS = /['"*(),:;!?@#$%^&{}[\]\\/<>~`+=-]/g;

/**
 * Converts a user-entered query to the prefix syntax accepted by FTS5.
 * Returns null when the input contains no searchable characters, so callers
 * can omit MATCH entirely instead of binding an invalid empty query.
 */
export function createBookFtsPrefixQuery(query: string | null | undefined): string | null {
  const normalized = normalizeYo((query ?? '').replace(FTS_SPECIAL_CHARACTERS, '').trim());
  if (!normalized) return null;
  return normalized.split(/\s+/).map((word) => `${word}*`).join(' ');
}

/** Escapes a literal substring for SQLite LIKE using ! as an escape character. */
export function createSqlContainsPattern(query: string | null | undefined): string {
  return `%${(query ?? '').replace(/[!%_]/g, '!$&')}%`;
}
