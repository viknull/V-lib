/**
 * Canonical, source-neutral metadata normalization.
 *
 * Importers, scanners and direct uploads must use these helpers instead of
 * inventing their own cleanup rules. The functions deliberately return
 * `undefined` for unknown values: a missing value is safer than a plausible
 * but fabricated one during deduplication and merge.
 */

const HTML_ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  laquo: '«',
  raquo: '»',
  mdash: '—',
  ndash: '–',
  copy: '',
  reg: '',
  trade: '',
};

const BOOK_EXT_RE = /\.(?:pdf|djvu?|epub|fb2|docx?|mobi|azw3?|rtf|txt|md|htm|html|zip|rar)$/i;
const WATERMARK_RE = /\b(?:tlgm|it[_\s-]?boooks?|telegram|t\.me\/\S+|@\w{3,})\b.*$/i;
const SERVICE_TITLE_RE = /^(?:database\s*-\s*[\d,\s]+|vas|https?:\/\/\S+|www\.\S+)$/i;
const SERVICE_DESCRIPTION_EXACT = new Set([
  'none',
  'null',
  'undefined',
  '()',
  'team ddu',
  'downloaded from z-lib.org',
  'цифровая книга',
]);

const LANGUAGE_ALIASES: Record<string, string> = {
  ru: 'ru', rus: 'ru', russian: 'ru', русский: 'ru', рус: 'ru',
  en: 'en', eng: 'en', english: 'en', английский: 'en', англ: 'en',
  de: 'de', deu: 'de', ger: 'de', german: 'de', deutsch: 'de', немецкий: 'de',
  fr: 'fr', fra: 'fr', fre: 'fr', french: 'fr', français: 'fr', французский: 'fr',
  es: 'es', spa: 'es', spanish: 'es', español: 'es', испанский: 'es',
  it: 'it', ita: 'it', italian: 'it', italiano: 'it', итальянский: 'it',
  uk: 'uk', ukr: 'uk', ukrainian: 'uk', українська: 'uk', украинский: 'uk',
  be: 'be', bel: 'be', belarusian: 'be', беларуская: 'be', белорусский: 'be',
  pl: 'pl', pol: 'pl', polish: 'pl', polski: 'pl', польский: 'pl',
  cs: 'cs', ces: 'cs', cze: 'cs', czech: 'cs', český: 'cs', чешский: 'cs',
  ja: 'ja', jpn: 'ja', japanese: 'ja', 日本語: 'ja', японский: 'ja',
  zh: 'zh', zho: 'zh', chi: 'zh', chinese: 'zh', 中文: 'zh', китайский: 'zh',
  ko: 'ko', kor: 'ko', korean: 'ko', 한국어: 'ko', корейский: 'ko',
};

export type MetadataIssue =
  | 'invalid_title'
  | 'invalid_author'
  | 'invalid_description'
  | 'invalid_language'
  | 'invalid_isbn';

export interface MetadataNormalizationInput {
  title?: string | null;
  authors?: Array<string | null | undefined> | null;
  description?: string | null;
  language?: string | null;
  isbn?: string | null;
}

export interface NormalizedBookMetadata {
  title?: string;
  authors: string[];
  description?: string;
  language?: string;
  isbn?: string;
  issues: MetadataIssue[];
}

export type DescriptionQuality = 'missing' | 'valid' | 'junk' | 'uncertain';

export type DescriptionQualityReason =
  | 'empty'
  | 'too_short'
  | 'service_placeholder'
  | 'generic_label'
  | 'download_watermark'
  | 'url_only'
  | 'metadata_card'
  | 'catalogue_card';

export interface DescriptionAnalysis {
  quality: DescriptionQuality;
  text?: string;
  reason?: DescriptionQualityReason;
}

function decodeCodePoint(value: string, original: string): string {
  const radix = value.toLowerCase().startsWith('#x') ? 16 : 10;
  const raw = value.slice(radix === 16 ? 2 : 1);
  const code = Number.parseInt(raw, radix);
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return original;
  try {
    return String.fromCodePoint(code);
  } catch {
    return original;
  }
}

export function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity) => {
    const key = String(entity).toLowerCase();
    if (key.startsWith('#')) return decodeCodePoint(key, match);
    return HTML_ENTITY_MAP[key] ?? match;
  });
}

export function collapseMetadataText(value: string): string {
  return value
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t\r\n]+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([([{«])\s+/g, '$1')
    .replace(/\s+([)\]}»])/g, '$1')
    .trim();
}

export function cleanBookTitle(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  let title = decodeHtmlEntities(raw)
    .replace(/[_]+/g, ' ')
    .replace(BOOK_EXT_RE, '')
    .replace(WATERMARK_RE, '')
    .replace(/^\s*\(?ред\.?\)?\s*[-–—]\s*/i, '')
    .replace(/^\s*#\s*/, '')
    .replace(/\s+[-–—]\s*((?:19|20)\d{2})\s*$/i, ' ')
    .replace(/\s+\(((?:19|20)\d{2})\)\s*$/i, ' ')
    .replace(/[-–—]{2,}/g, ' ')
    .trim();

  if (!title.includes(' ') && (title.match(/-/g) || []).length >= 2) {
    title = title.replace(/-/g, ' ');
  }

  title = collapseMetadataText(title)
    .replace(/\s+[-–—]\s*$/g, '')
    .replace(/^[-–—]\s+/g, '')
    .trim();

  if (!title || SERVICE_TITLE_RE.test(title)) return undefined;
  if (!/[а-яёa-z]/i.test(title)) return undefined;
  if (title.length < 3 || title.length > 220) return undefined;
  return title;
}

export function cleanBookAuthor(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  if (/@|book@|https?:\/\/|www\.|Библиотека|Fort\/Da/i.test(raw)) return undefined;
  const author = collapseMetadataText(decodeHtmlEntities(raw))
    .replace(/\s*<[^>]+>\s*/g, '')
    .replace(/\s*=\s*Библиотека.*$/i, '')
    .trim();

  if (!author || author.length < 2 || author.length > 120) return undefined;
  if (/https?:\/\/|www\.|@|book@|Библиотека|Fort\/Da/i.test(author)) return undefined;
  if (!/[а-яёa-z]/i.test(author)) return undefined;
  return author;
}

export function cleanBookAuthors(rawAuthors: Array<string | null | undefined> | null | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawAuthors || []) {
    const author = cleanBookAuthor(raw);
    if (!author) continue;
    const key = author.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(author);
  }
  return out;
}

function normalizeDescriptionText(raw: string): string {
  return collapseMetadataText(
    decodeHtmlEntities(raw)
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|h[1-6])>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/^\s*(?:Описание|Аннотация)\s*:\s*/i, '')
      .replace(/^\s*Ознакомиться с книгой\s*/i, '')
      .replace(/\s*Physics\.Math\.Code\s+о физике, математике и разработке\s*$/i, '')
      .trim(),
  );
}

export function analyzeBookDescription(
  raw: string | null | undefined,
  title?: string,
  authors: string[] = [],
): DescriptionAnalysis {
  if (!raw) return { quality: 'missing' };
  const text = normalizeDescriptionText(raw);
  if (!text) return { quality: 'junk', reason: 'empty' };

  const lower = text.toLowerCase();
  if (SERVICE_DESCRIPTION_EXACT.has(lower)) {
    return { quality: 'junk', text, reason: 'service_placeholder' };
  }
  if (/^(?:описание|аннотация|физика|математика|программирование)$/i.test(text)) {
    return { quality: 'junk', text, reason: 'generic_label' };
  }
  if (/downloaded from|z-lib\.org|team ddu|^\(?\)?$/i.test(text)) {
    return { quality: 'junk', text, reason: 'download_watermark' };
  }
  if (/^(?:https?:\/\/|www\.)[^\s]+$/i.test(text)) {
    return { quality: 'junk', text, reason: 'url_only' };
  }

  const metadataSignals = (text.match(/(?:^|[\s;,.])(?:Название|Автор|Издательство|Год|Страниц|ISBN|Формат|Качество|Язык)\s*:/gi) || []).length;
  if (metadataSignals >= 5 && text.length < 900) {
    return { quality: 'junk', text, reason: 'metadata_card' };
  }

  if (text.length >= 160 && title && !hasSignificantOverlap(`${title} ${authors.join(' ')}`, text)) {
    const catalogueSignals = (text.match(/(?:скачать|читать\s+онлайн|добавить\s+в\s+корзину|каталог|формат\s+файла|доставка)/gi) || []).length;
    if (catalogueSignals >= 3 && text.length < 900) {
      return { quality: 'junk', text, reason: 'catalogue_card' };
    }
  }

  if (text.length < 40) return { quality: 'uncertain', text, reason: 'too_short' };
  return { quality: 'valid', text };
}

export function cleanBookDescription(
  raw: string | null | undefined,
  title?: string,
  authors: string[] = [],
): string | undefined {
  const analysis = analyzeBookDescription(raw, title, authors);
  return analysis.quality === 'valid' ? analysis.text : undefined;
}

export function isUsefulDescription(
  raw: string | null | undefined,
  title?: string,
  authors: string[] = [],
): boolean {
  return analyzeBookDescription(raw, title, authors).quality === 'valid';
}

function hasSignificantOverlap(left: string, right: string): boolean {
  const leftWords = significantWords(left);
  const rightWords = significantWords(right);
  if (leftWords.size === 0 || rightWords.size === 0) return false;
  for (const word of leftWords) {
    if (rightWords.has(word)) return true;
  }
  return false;
}

function significantWords(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .replace(/ё/g, 'е')
      .split(/[\s\-,_.()[\]«»"':;!?/\\]+/)
      .filter(word => word.length > 3 && /[а-яёa-z]/i.test(word)),
  );
}

export function normalizeLanguageCode(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const value = collapseMetadataText(raw).toLowerCase().replace(/_/g, '-');
  if (!value) return undefined;

  const primary = value.split('-', 1)[0];
  if (LANGUAGE_ALIASES[value]) return LANGUAGE_ALIASES[value];
  if (LANGUAGE_ALIASES[primary]) return LANGUAGE_ALIASES[primary];
  return undefined;
}

export function normalizePublicationYear(value: unknown): number | undefined {
  const currentYear = new Date().getFullYear();
  return typeof value === 'number'
    && Number.isInteger(value)
    && value >= 1000
    && value <= currentYear
    ? value
    : undefined;
}

export function normalizePageCount(value: unknown): number | undefined {
  return typeof value === 'number'
    && Number.isInteger(value)
    && value > 0
    && value <= 100_000
    ? value
    : undefined;
}

export function normalizeBookRating(value: unknown): number | undefined {
  return typeof value === 'number'
    && Number.isFinite(value)
    && value > 0
    && value <= 5
    ? value
    : undefined;
}

export function normalizeIsbn(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const value = raw
    .replace(/^\s*isbn(?:-1[03])?\s*:?\s*/i, '')
    .replace(/[\s-]/g, '')
    .toUpperCase();

  if (/^\d{9}[\dX]$/.test(value) && isValidIsbn10(value)) return value;
  if (/^\d{13}$/.test(value) && isValidIsbn13(value)) return value;
  return undefined;
}

/**
 * Return the identity key used for matching ISBNs.
 *
 * ISBN-10 and ISBN-13 can describe the same publication.  We keep the
 * verified source representation in `books.isbn` for display, but every
 * deduplication path must compare this canonical ISBN-13 key instead.
 */
export function canonicalIsbnKey(raw: string | null | undefined): string | undefined {
  const isbn = normalizeIsbn(raw);
  if (!isbn) return undefined;
  if (isbn.length === 13) return isbn;

  const prefix = `978${isbn.slice(0, 9)}`;
  let sum = 0;
  for (let index = 0; index < prefix.length; index++) {
    sum += Number(prefix[index]) * (index % 2 === 0 ? 1 : 3);
  }
  return `${prefix}${(10 - (sum % 10)) % 10}`;
}

function isValidIsbn10(value: string): boolean {
  let sum = 0;
  for (let index = 0; index < 10; index++) {
    const digit = value[index] === 'X' ? 10 : Number(value[index]);
    sum += digit * (10 - index);
  }
  return sum % 11 === 0;
}

function isValidIsbn13(value: string): boolean {
  let sum = 0;
  for (let index = 0; index < 13; index++) {
    sum += Number(value[index]) * (index % 2 === 0 ? 1 : 3);
  }
  return sum % 10 === 0;
}

export function normalizeBookMetadata(input: MetadataNormalizationInput): NormalizedBookMetadata {
  const issues: MetadataIssue[] = [];
  const title = cleanBookTitle(input.title);
  const authors = cleanBookAuthors(input.authors);
  const description = cleanBookDescription(input.description, title, authors);
  const language = normalizeLanguageCode(input.language);
  const isbn = normalizeIsbn(input.isbn);

  if (input.title && !title) issues.push('invalid_title');
  if ((input.authors || []).some(Boolean) && authors.length === 0) issues.push('invalid_author');
  if (input.description && !description) issues.push('invalid_description');
  if (input.language && !language) issues.push('invalid_language');
  if (input.isbn && !isbn) issues.push('invalid_isbn');

  return { title, authors, description, language, isbn, issues };
}
