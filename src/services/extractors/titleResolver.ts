import { cleanRawTitle, isJunkBookTitle, titleQuality } from './filenameParser';

export type TitleSource =
  | 'pdf-info'
  | 'pdf-xmp'
  | 'pdf-text'
  | 'extractor'
  | 'filename'
  | 'fallback';

export interface TitleCandidateInput {
  source: TitleSource;
  value?: string | null;
}

export interface NormalizedTitleCandidate {
  source: TitleSource;
  raw: string;
  title: string;
  quality: number;
  score: number;
  valid: boolean;
  derivedAuthor?: string;
  derivedYear?: number;
  diagnostics: string[];
}

export interface ResolvedTitle {
  title: string;
  source: TitleSource;
  quality: number;
  score: number;
  derivedAuthor?: string;
  derivedYear?: number;
  candidates: NormalizedTitleCandidate[];
}

interface NormalizeResult {
  title: string;
  derivedAuthor?: string;
  derivedYear?: number;
}

interface ResolveTitleOptions {
  filePath?: string;
  fallbackTitle?: string;
}

const SOURCE_BONUS: Record<TitleSource, number> = {
  'pdf-xmp': 10,
  'pdf-info': 6,
  'pdf-text': 4,
  extractor: 7,
  filename: 1,
  fallback: -2,
};

const SOURCE_PRIORITY: Record<TitleSource, number> = {
  'pdf-xmp': 6,
  'pdf-info': 5,
  extractor: 4,
  'pdf-text': 3,
  filename: 2,
  fallback: 1,
};

export function resolveTitle(
  inputs: TitleCandidateInput[],
  options: ResolveTitleOptions = {},
): ResolvedTitle {
  const normalized = dedupeCandidates(inputs.map(normalizeCandidate));
  const validCandidates = normalized.filter(candidate => candidate.valid);

  const scored = normalized.map(candidate => {
    const diagnostics = [...candidate.diagnostics];
    let score = candidate.quality + SOURCE_BONUS[candidate.source];

    if (isGenericIdentifierTitle(candidate.title)) {
      score -= 35;
      diagnostics.push('generic-identifier');
    }

    if (isPartialTitle(candidate.title)) {
      score -= 10;
      diagnostics.push('partial-title');
    }

    const overlaps = validCandidates.filter(other =>
      other !== candidate && titlesOverlap(candidate.title, other.title),
    ).length;

    if (overlaps > 0) {
      const overlapBonus = Math.min(12, overlaps * 4);
      score += overlapBonus;
      diagnostics.push(`overlap:+${overlapBonus}`);
    }

    if (candidate.source === 'filename') {
      const strongerTrustedCandidate = validCandidates.some(other =>
        other !== candidate &&
        other.source !== 'filename' &&
        other.source !== 'fallback' &&
        other.quality >= candidate.quality + 8 &&
        !titlesOverlap(candidate.title, other.title),
      );
      if (strongerTrustedCandidate) {
        score -= 8;
        diagnostics.push('filename-mismatch');
      }
    }

    return { ...candidate, score, diagnostics };
  });

  const winner = pickBestCandidate(scored)
    ?? buildFallbackCandidate(options.fallbackTitle || '');

  return {
    title: enrichTitleFromPath(winner.title, options.filePath || ''),
    source: winner.source,
    quality: winner.quality,
    score: winner.score,
    derivedAuthor: winner.derivedAuthor,
    derivedYear: winner.derivedYear,
    candidates: scored,
  };
}

export function isMeaningfulTitle(value: string | null | undefined): boolean {
  if (!value || value.length < 2) return false;
  const s = value.trim();
  if (!s) return false;
  if (isJunkBookTitle(s)) return false;
  if (/^<[0-9A-Fa-f]+>$/.test(s)) return false;
  if (/^\d+$/.test(s)) return false;
  if (!/[а-яёА-ЯЁa-zA-Z]/.test(s)) return false;
  if (/^\d[\d\-.,]*\.\w{1,4}$/i.test(s)) return false;
  if (/©/.test(s)) return false;
  if (s.length > 160) return false;
  if (s.includes('\uFFFD')) return false;
  if (/[\x00-\x08\x0A-\x1F]/.test(s)) return false;
  if ((s.match(/[●•·◆◇■□▪▫▸▹◉]/g) || []).length > 2) return false;
  if (/(?:^|[\s\d])УДК(?:[\s\d]|$)|(?:^|[\s\d])ББК(?:[\s\d]|$)/.test(s)) return false;
  if (/\.{4,}/.test(s)) return false;
  if (/(([А-ЯA-Z0-9] ){3,})/.test(s)) return false;
  if (/^\([^)]+\.(doc|docx|pdf|djvu|epub|fb2|txt|rtf)\)$/i.test(s)) return false;
  if (/^\(Microsoft Word/i.test(s)) return false;
  if (/\\[0-9]{3}/.test(s)) return false;
  if ((s.match(/[,;.]\s+[а-яa-z]/g) || []).length >= 3) return false;
  if ((s.match(/\s{2,}/g) || []).length > 3) return false;
  const alphanumCount = (s.match(/[а-яёА-ЯЁa-zA-Z0-9]/g) || []).length;
  if (alphanumCount === 0) return false;
  if (s.length > 4 && alphanumCount / s.length < 0.25) return false;
  if (/[%~±›‹|]/.test(s)) return false;
  if (/\\/.test(s)) return false;
  if (/\s=\s|^\s*=|=\s*$/.test(s)) return false;
  if ((s.match(/\//g) || []).length >= 3) return false;
  if (/\s\/\s/.test(s)) return false;
  if (/[А-ЯЁ]\d[А-ЯЁІії]/.test(s) || /\d[А-ЯЁІії]\d/.test(s)) return false;
  if (/\.(pdf|djvu|djv|epub|fb2|doc|docx|dvi|indd|mobi|rtf|txt|zip|rar|tif|tiff|p65|ai|eps|cdr|psd|svg|bmp|gif|png|jpg|jpeg|xps)\s*$/i.test(s)) return false;
  if (/\?{3,}/.test(s)) return false;
  if (!s.includes(' ') && (s.match(/-/g) || []).length >= 3 &&
      /^[а-яёА-ЯЁa-zA-Z0-9][а-яёА-ЯЁa-zA-Z0-9-]*[а-яёА-ЯЁa-zA-Z0-9]$/.test(s)) return false;
  const tokens = s.split(/\s+/).filter(Boolean);
  if (tokens.length >= 5 && tokens.filter(token => token.length === 1).length / tokens.length >= 0.5) return false;
  return true;
}

export function enrichTitleFromPath(title: string, filePath: string): string {
  if (!title || !filePath) return title;

  const normalizedTitle = title.trim();
  const parts = filePath.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length < 2) return normalizedTitle;

  if (isPartialTitle(normalizedTitle)) {
    for (let i = parts.length - 2; i >= Math.max(0, parts.length - 4); i--) {
      const dir = cleanPathSegment(parts[i]);
      if (!dir) continue;

      const dashMatch = dir.match(/^.+?\s+-\s+(.+)$/);
      const parentTitle = dashMatch?.[1]?.trim();
      if (parentTitle && parentTitle.length > 2 && !normalizedTitle.toLowerCase().startsWith(parentTitle.toLowerCase())) {
        return `${parentTitle}. ${normalizedTitle}`;
      }
    }
  }

  if (hasInformativeLetters(normalizedTitle)) return normalizedTitle;

  for (let i = parts.length - 2; i >= 0; i--) {
    const cleanDir = cleanPathSegment(parts[i]);
    if (!cleanDir || !hasInformativeLetters(cleanDir)) continue;
    return `${cleanDir} - ${normalizedTitle}`;
  }

  return normalizedTitle;
}

function normalizeCandidate(input: TitleCandidateInput): NormalizedTitleCandidate {
  const raw = (input.value || '').trim();
  if (!raw) {
    return {
      source: input.source,
      raw,
      title: '',
      quality: 0,
      score: 0,
      valid: false,
      diagnostics: ['empty'],
    };
  }

  const normalized = normalizeBySource(raw, input.source);
  const title = normalized.title.trim();
  const quality = titleQuality(title);
  const valid = isMeaningfulTitle(title) && quality >= 25;
  const diagnostics = valid ? [] : ['rejected'];

  return {
    source: input.source,
    raw,
    title,
    quality,
    score: quality,
    valid,
    derivedAuthor: normalized.derivedAuthor,
    derivedYear: normalized.derivedYear,
    diagnostics,
  };
}

function normalizeBySource(raw: string, source: TitleSource): NormalizeResult {
  if (source === 'filename' || source === 'fallback') {
    const cleaned = cleanRawTitle(raw);
    return {
      title: cleaned.title,
      derivedAuthor: cleaned.author,
      derivedYear: cleaned.year,
    };
  }

  let s = normalizeDecorations(raw);

  if (looksFilenameLike(raw)) {
    const cleaned = cleanRawTitle(s);
    return {
      title: cleaned.title,
      derivedAuthor: cleaned.author,
      derivedYear: cleaned.year,
    };
  }

  if (isUrlSlugLike(s)) {
    s = s.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  }

  return { title: s };
}

function normalizeDecorations(raw: string): string {
  return raw
    .replace(/_/g, ' ')
    .replace(/\s*\[(?:PDF|DjVu|DJVU|RUS|ENG|RU|EN|fb2|epub|mobi)(?:\s*[,+]\s*(?:PDF|DjVu|DJVU|RUS|ENG|RU|EN|fb2|epub|mobi))*\s*\]/gi, '')
    .replace(/\s*\((?:z-lib\.org|libgen)\)\s*/gi, ' ')
    .replace(/\s*\(\s*etc\.\s*\)\s*/gi, ' ')
    .replace(/\s*\(T\)\s*$/g, '')
    .replace(/\s*\(\d+\.?\s*изд\.?\)\s*/gi, ' ')
    .replace(/\.(pdf|djvu?|epub|fb2|doc|docx|mobi|rtf|txt|htm|html)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function looksFilenameLike(raw: string): boolean {
  return (
    raw.includes('_') ||
    raw.includes('\\') ||
    raw.includes('/') ||
    /\.(pdf|djvu?|epub|fb2|doc|docx|mobi|rtf|txt|htm|html)\s*$/i.test(raw) ||
    /\[(?:PDF|DjVu|DJVU|RUS|ENG|RU|EN|fb2|epub|mobi)/i.test(raw) ||
    /\b(z-lib\.org|libgen)\b/i.test(raw)
  );
}

function isUrlSlugLike(value: string): boolean {
  if (value.includes(' ')) return false;
  const hyphens = (value.match(/-/g) || []).length;
  if (hyphens < 2) return false;
  return /^[а-яёА-ЯЁa-zA-Z0-9][а-яёА-ЯЁa-zA-Z0-9-]*[а-яёА-ЯЁa-zA-Z0-9]$/.test(value);
}

function hasInformativeLetters(value: string): boolean {
  const stripped = value.replace(/\b(variant|copy|scan|ver|vol|pt|ч|том|часть|chapter|part|lecture|section|раздел)\b/gi, '');
  return /[а-яёА-ЯЁa-zA-Z]/.test(stripped);
}

function isPartialTitle(value: string): boolean {
  const trimmed = value.trim();
  return (
    /^(часть|глава|chapter|part|лекция|lecture|section|раздел)\b/i.test(trimmed) ||
    /^\d+[\.)]\s/.test(trimmed) ||
    /^(lect|lecture|ch|chapter|part|vol|volume|lesson|sec|section)[\s_-]*\d+$/i.test(trimmed)
  );
}

function isGenericIdentifierTitle(value: string): boolean {
  const trimmed = value.trim();
  return (
    /^[a-zA-Z]{0,10}\d+$/.test(trimmed) ||
    /^(scan|doc|file|page|img|image|book|text|untitled|new)[\s_-]*\d+$/i.test(trimmed)
  );
}

function significantWords(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .split(/[\s\-,_.()[\]«»"':;!?©]+/)
      .filter(word => word.length > 2 && /[а-яёa-z]/i.test(word)),
  );
}

function titlesOverlap(a: string, b: string): boolean {
  const wordsA = significantWords(a);
  const wordsB = significantWords(b);
  if (wordsA.size === 0 || wordsB.size === 0) return false;

  let overlap = 0;
  wordsA.forEach(word => {
    if (wordsB.has(word)) overlap++;
  });

  const minSize = Math.min(wordsA.size, wordsB.size);
  return overlap >= Math.max(1, Math.ceil(minSize * 0.2));
}

function dedupeCandidates(candidates: NormalizedTitleCandidate[]): NormalizedTitleCandidate[] {
  const byKey = new Map<string, NormalizedTitleCandidate>();

  for (const candidate of candidates) {
    const key = `${candidate.source}:${candidate.title.toLowerCase()}`;
    const existing = byKey.get(key);
    if (!existing || candidate.quality > existing.quality) {
      byKey.set(key, candidate);
    }
  }

  return Array.from(byKey.values());
}

function pickBestCandidate(candidates: NormalizedTitleCandidate[]): NormalizedTitleCandidate | undefined {
  return candidates
    .filter(candidate => candidate.valid)
    .sort((left, right) =>
      right.score - left.score ||
      right.quality - left.quality ||
      SOURCE_PRIORITY[right.source] - SOURCE_PRIORITY[left.source] ||
      left.title.length - right.title.length,
    )[0];
}

function buildFallbackCandidate(rawFallback: string): NormalizedTitleCandidate {
  const cleaned = normalizeBySource(rawFallback || 'Untitled', 'fallback');
  const title = cleaned.title || 'Untitled';
  return {
    source: 'fallback',
    raw: rawFallback,
    title,
    quality: titleQuality(title),
    score: titleQuality(title) + SOURCE_BONUS.fallback,
    valid: true,
    derivedAuthor: cleaned.derivedAuthor,
    derivedYear: cleaned.derivedYear,
    diagnostics: ['fallback'],
  };
}

function cleanPathSegment(value: string): string {
  if (!value) return '';
  if (/^[a-zA-Z]:?$/.test(value)) return '';
  if (/^(books?|lib|library|downloads?|documents?|data|files?|uploads?|tmp|temp|src|dist|public|static|home|users?|var|opt|mnt|media|volumes?)$/i.test(value)) {
    return '';
  }

  return value
    .replace(/\s*\[[\d\s\-–—]+\]\s*/g, ' ')
    .replace(/\s*\([\d\s\-–—]+\)\s*/g, ' ')
    .replace(/^\d+[-_\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}
