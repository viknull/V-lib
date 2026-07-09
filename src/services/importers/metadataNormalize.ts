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

const BOOK_EXT_RE = /\.(?:pdf|djvu?|epub|fb2|docx?|mobi|rtf|txt|htm|html|zip|rar)$/i;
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

function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity) => {
    const key = String(entity).toLowerCase();
    if (key.startsWith('#x')) {
      const code = parseInt(key.slice(2), 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : match;
    }
    if (key.startsWith('#')) {
      const code = parseInt(key.slice(1), 10);
      return Number.isFinite(code) ? String.fromCharCode(code) : match;
    }
    return HTML_ENTITY_MAP[key] ?? match;
  });
}

function collapseText(value: string): string {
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

  title = collapseText(title)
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
  const author = collapseText(decodeHtmlEntities(raw))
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
    const key = author.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(author);
  }
  return out;
}

export function cleanBookDescription(
  raw: string | null | undefined,
  title?: string,
  authors: string[] = [],
): string | undefined {
  if (!raw) return undefined;
  let text = decodeHtmlEntities(raw)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^\s*(?:Описание|Аннотация)\s*:\s*/i, '')
    .replace(/^\s*Ознакомиться с книгой\s*/i, '')
    .replace(/\s*Physics\.Math\.Code\s+о физике, математике и разработке\s*$/i, '')
    .trim();

  text = collapseText(text);
  if (!isUsefulDescription(text, title, authors)) return undefined;
  return text;
}

export function isUsefulDescription(
  raw: string | null | undefined,
  title?: string,
  authors: string[] = [],
): boolean {
  if (!raw) return false;
  const text = collapseText(decodeHtmlEntities(raw).replace(/<[^>]+>/g, ' '));
  const lower = text.toLowerCase();

  if (!text || text.length < 40) return false;
  if (SERVICE_DESCRIPTION_EXACT.has(lower)) return false;
  if (/^(?:описание|аннотация|физика|математика|программирование)$/i.test(text)) return false;
  if (/downloaded from|z-lib\.org|team ddu|^\(?\)?$/i.test(text)) return false;
  if (/^www\.[^\s]+$/i.test(text)) return false;

  const metadataSignals = (text.match(/\b(?:Название|Автор|Издательство|Год|Страниц|ISBN|Формат|Качество|Язык)\s*:/gi) || []).length;
  if (metadataSignals >= 5 && text.length < 900) return false;

  if (text.length >= 160 && title) {
    const identity = `${title} ${authors.join(' ')}`;
    const overlaps = hasSignificantOverlap(identity, text);
    const hasDomainSignal = /(excel|дизайн|программ|математ|физик|алгоритм|данн|компьют|сет|безопас|электрон|python|java|c\+\+|linux|web|html|css|sql|машинн|обучен|нейрон|книга|учебник|пособие)/i.test(text);
    if (!overlaps && !hasDomainSignal) return false;
  }

  return true;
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
