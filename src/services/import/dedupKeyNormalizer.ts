import { isSafeTitleForDedup } from '../extractors/filenameParser';
import { canonicalIsbnKey } from '../metadata/metadataNormalizer';

const TITLE_WATERMARK_RE = /\b(?:tlgm|t\.me\/\S+|@\w{3,}|it[_-]?boooks?|flibusta)\b.*/i;

/** Normalize a title/author field for import-time duplicate detection. */
export function normText(s: string): string {
  return s.toLowerCase()
    .replace(TITLE_WATERMARK_RE, '')
    .replace(/ё/g, 'е')
    .replace(/[-—]/g, ' ')
    .replace(/[«»""''.,!?()[\]{}/\\#№@;:+*~`^%$&=|<>_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Normalize valid ISBN-like identifiers; invalid placeholders return null. */
export function normalizeIsbn(raw: string): string | null {
  return canonicalIsbnKey(raw) ?? null;
}

export { isSafeTitleForDedup };
