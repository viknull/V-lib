import { createHash } from 'node:crypto';
import { normalizeBookRating } from '@/services/metadata/metadataNormalizer';
import {
  FIELD_SEPARATOR,
  AUTHOR_SEPARATOR,
  NAME_SEPARATOR,
  LEGACY_INPX_FIELDS,
  STANDARD_INPX_FIELDS,
} from './constants';
import type { InpxRecord, InpxAuthor, InpxFieldLayout } from './types';

const REQUIRED_FIELDS = ['AUTHOR', 'GENRE', 'TITLE', 'FILE', 'SIZE', 'LIBID'] as const;

function normalizeFieldName(value: string): string {
  return value.trim().toUpperCase().replace(/[\s_-]+/g, '');
}

function layoutFromFields(
  fields: readonly string[],
  source: InpxFieldLayout['source'],
): InpxFieldLayout {
  const normalized = fields.map(normalizeFieldName).filter(Boolean);
  const indexes = Object.fromEntries(normalized.map((field, index) => [field, index]));
  const missing = REQUIRED_FIELDS.filter((field) => indexes[field] == null);
  if (missing.length > 0) {
    throw new Error(`INPX structure is missing required fields: ${missing.join(', ')}`);
  }
  const canonical = normalized.join(';');
  return {
    source,
    fields: normalized,
    indexes,
    fingerprint: createHash('sha256').update(canonical).digest('hex'),
  };
}

export function createInpxFieldLayout(structureInfo?: string | null): InpxFieldLayout | undefined {
  if (!structureInfo?.trim()) return undefined;
  return layoutFromFields(structureInfo.split(';'), 'structure');
}

export function createLegacyInpxFieldLayout(): InpxFieldLayout {
  return layoutFromFields(LEGACY_INPX_FIELDS, 'legacy');
}

export function createStandardInpxFieldLayout(): InpxFieldLayout {
  return layoutFromFields(STANDARD_INPX_FIELDS, 'inferred-standard');
}

function isLikelyLanguage(value: string | undefined): boolean {
  return /^[a-z]{2,3}(?:-[a-z]{2,4})?$/i.test(value?.trim() ?? '');
}

function inferLayout(fields: string[]): InpxFieldLayout {
  // Modern feeds insert INSNO before LANG. Field count alone is insufficient:
  // both layouts may end in a separator and therefore have an empty tail.
  if (/^\d*$/.test(fields[11]?.trim() ?? '') && isLikelyLanguage(fields[12])) {
    return createStandardInpxFieldLayout();
  }
  return createLegacyInpxFieldLayout();
}

function field(fields: string[], layout: InpxFieldLayout, name: string): string {
  const index = layout.indexes[name];
  return index == null ? '' : fields[index] ?? '';
}

/**
 * Parse a single line from an .inp file into an InpxRecord.
 * Returns null for comments, empty lines, or unparseable lines.
 */
export function parseInpxLine(
  line: string,
  folder: string,
  configuredLayout?: InpxFieldLayout,
): InpxRecord | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;

  const fields = trimmed.split(FIELD_SEPARATOR);
  if (fields.length < 8) return null;

  const layout = configuredLayout ?? inferLayout(fields);

  const authors = parseAuthors(field(fields, layout, 'AUTHOR'));
  const genres = field(fields, layout, 'GENRE').split(':').filter(Boolean);
  const title = field(fields, layout, 'TITLE');
  const series = field(fields, layout, 'SERIES');
  const seriesNumber = parseInt(field(fields, layout, 'SERNO') || '0', 10) || 0;
  const fileName = field(fields, layout, 'FILE');
  const size = parseInt(field(fields, layout, 'SIZE') || '0', 10) || 0;
  const libId = field(fields, layout, 'LIBID');
  const isDeleted = field(fields, layout, 'DEL') === '1';
  const extension = (field(fields, layout, 'EXT') || 'fb2').toLowerCase();
  const date = field(fields, layout, 'DATE');
  const language = field(fields, layout, 'LANG').toLowerCase();
  const rawRate = field(fields, layout, 'LIBRATE').trim();
  const rate = rawRate ? normalizeBookRating(Number(rawRate)) ?? null : null;
  const keywords = field(fields, layout, 'KEYWORDS')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
  const rawYear = field(fields, layout, 'YEAR');
  const year = rawYear ? parseInt(rawYear, 10) || null : null;
  const sourceLib = field(fields, layout, 'SOURCELIB');
  const insideNo = parseInt(field(fields, layout, 'INSNO') || '0', 10) || 0;

  if (!title || !libId) return null;

  return {
    authors,
    genres,
    title,
    series,
    seriesNumber,
    fileName,
    size,
    libId,
    isDeleted,
    extension,
    date,
    language,
    rate,
    keywords,
    year,
    sourceLib,
    insideNo,
    folder,
  };
}

function parseAuthors(raw: string): InpxAuthor[] {
  if (!raw) return [];

  return raw
    .split(AUTHOR_SEPARATOR)
    .filter(Boolean)
    .map((authorStr) => {
      const parts = authorStr.split(NAME_SEPARATOR);
      return {
        lastName: (parts[0] || '').trim(),
        firstName: (parts[1] || '').trim(),
        middleName: (parts[2] || '').trim(),
      };
    });
}

/** Format InpxAuthor[] into a readable string like "Иванов И. П., Петров С." */
export function formatAuthors(authors: InpxAuthor[]): string {
  return authors
    .map((a) => {
      const parts = [a.lastName];
      if (a.firstName) parts.push(a.firstName.charAt(0) + '.');
      if (a.middleName) parts.push(a.middleName.charAt(0) + '.');
      return parts.join(' ');
    })
    .join(', ');
}

/** Format full author names like "Иванов Иван Петрович, Петров Сергей" */
export function formatAuthorsFull(authors: InpxAuthor[]): string {
  return authors
    .map((a) => [a.lastName, a.firstName, a.middleName].filter(Boolean).join(' '))
    .join(', ');
}
