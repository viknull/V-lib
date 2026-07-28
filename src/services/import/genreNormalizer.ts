import type { ImportedBook } from '../importers/types';
import { isValidGenreCandidate, normalizeCatalogGenres } from '../importers/genreNormalize';
import { GENRE_DISPLAY_TO_GROUP } from '../inpx/genreMap';

export interface NormalizedGenres {
  genres: string[];
  genreGroups: string[];
  tags: string[];
  genreToGroup: Map<string, string>;
}

const JUNK_GENRE_RE = /^(_CHANNEL_POST|_COURSE|_JOB_POST|_TASK_POST|_VIDEO|ARTICLE|ARTCLE|ARTICE|NSIS|GIF|ARCHIVE|ПОДБОРКА_КНИГ|ПОДБОРКА|ВИДЕОУРОКИ|САМОУЧИТЕЛЬ|УЧЕБНИК|СПРАВОЧНИК|ЗАДАЧНИК|ЗАДАЧИ)\s*$/i;

function isTagLikeGenre(name: string): boolean {
  if (name.includes('_') && /^[A-ZА-ЯЁ0-9_#+. ]+$/.test(name)) return true;
  if (/^[A-Z][A-Z0-9#+. ]+$/.test(name) && name.length >= 2) return true;
  if (/^[А-ЯЁ][А-ЯЁ0-9_ ]+$/.test(name) && name.length >= 3) return true;
  return false;
}

function isValidTagCandidate(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const tag = raw.trim();
  if (!tag || tag.length < 2 || tag.length > 60) return false;
  if (/^www\.|https?:\/\//i.test(tag)) return false;
  if (/\b(?:allitebooks|it-ebooks|ebook3000|z-lib|avxhome)\b/i.test(tag)) return false;
  if (/\b(?:ISBN|ISSN)\b/i.test(tag)) return false;
  if (/\.(?:pdf|djvu?|epub|fb2|mobi|docx?|rtf|txt|zip|rar)$/i.test(tag)) return false;
  if (/[\r\n]/.test(tag)) return false;
  if (!/[а-яёa-z]/i.test(tag)) return false;
  return true;
}

const EMPTY_GENRE = { genre: null, group: null, tag: null } as const;
const genreNormCache = new Map<string, { genre: string | null; group: string | null; tag: string | null }>();
const MAX_GENRE_CACHE_ENTRIES = 25_000;

function cacheGenreNormalization(
  key: string,
  value: { genre: string | null; group: string | null; tag: string | null },
): void {
  if (!genreNormCache.has(key) && genreNormCache.size >= MAX_GENRE_CACHE_ENTRIES) {
    const oldest = genreNormCache.keys().next().value as string | undefined;
    if (oldest !== undefined) genreNormCache.delete(oldest);
  }
  genreNormCache.set(key, value);
}

function normalizeGenre(name: string): { genre: string | null; group: string | null; tag: string | null } {
  const cached = genreNormCache.get(name);
  if (cached !== undefined) return cached;

  const trimmed = name.trim().replace(/^\\+|\\+$/g, '').trim();
  let result: { genre: string | null; group: string | null; tag: string | null };

  if (!trimmed || trimmed.length < 2) {
    result = EMPTY_GENRE;
  } else if (JUNK_GENRE_RE.test(trimmed)) {
    result = EMPTY_GENRE;
  } else if (/^\d+$/.test(trimmed)) {
    result = EMPTY_GENRE;
  } else if (/^[0-9a-f)(\[\]]{5,}$/i.test(trimmed)) {
    result = EMPTY_GENRE;
  } else if (isTagLikeGenre(trimmed)) {
    result = { genre: null, group: null, tag: trimmed };
  } else {
    const bsIdx = trimmed.indexOf('\\');
    if (bsIdx > 0) {
      const parent = trimmed.slice(0, bsIdx).trim();
      const child = trimmed.slice(bsIdx + 1).trim();
      const genre = child || parent;
      result = isValidGenreCandidate(genre)
        ? { genre, group: parent, tag: null }
        : EMPTY_GENRE;
    } else if (!isValidGenreCandidate(trimmed)) {
      result = EMPTY_GENRE;
    } else {
      result = { genre: trimmed, group: null, tag: null };
    }
  }

  cacheGenreNormalization(name, result);
  return result;
}

function normalizeBookGenres(
  genres?: string[],
  genreGroups?: string[],
  tags?: string[],
): NormalizedGenres {
  const outGenres = new Set<string>();
  const outGroups = new Set<string>(genreGroups || []);
  const outTags = new Set<string>((tags || []).filter(isValidTagCandidate));
  const genreToGroup = new Map<string, string>();

  if (genres) {
    for (const g of genres) {
      const n = normalizeGenre(g);
      if (n.tag && isValidTagCandidate(n.tag)) outTags.add(n.tag);
      if (n.genre) {
        outGenres.add(n.genre);
        const group = n.group || GENRE_DISPLAY_TO_GROUP[n.genre];
        if (group) {
          genreToGroup.set(n.genre, group);
          outGroups.add(group);
        }
      }
    }
  }

  return {
    genres: [...outGenres],
    genreGroups: [...outGroups],
    tags: [...outTags],
    genreToGroup,
  };
}

export function normalizeImportedGenres(sourceType: string, book: ImportedBook): NormalizedGenres {
  if (sourceType === 'catalog_db' && book.genres && book.genres.length > 0) {
    const catNorm = normalizeCatalogGenres(book.genres);
    const genreNames = [...new Set(catNorm.genres.map(g => g.genre))];
    const genreGroups = [...new Set(catNorm.genres.map(g => g.group))];
    const genreToGroup = new Map<string, string>();
    for (const g of catNorm.genres) genreToGroup.set(g.genre, g.group);
    const allTags = [...new Set(
      [...(book.keywords || []), ...catNorm.tags].filter(isValidTagCandidate),
    )];
    return { genres: genreNames, genreGroups, tags: allTags, genreToGroup };
  }

  return normalizeBookGenres(book.genres, book.genreGroups, book.keywords);
}
