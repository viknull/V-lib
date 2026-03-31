import { FIELD_SEPARATOR, AUTHOR_SEPARATOR, NAME_SEPARATOR } from './constants';
import type { InpxRecord, InpxAuthor } from './types';

/**
 * Parse a single line from an .inp file into an InpxRecord.
 * Returns null for comments, empty lines, or unparseable lines.
 */
export function parseInpxLine(line: string, folder: string): InpxRecord | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;

  const fields = trimmed.split(FIELD_SEPARATOR);
  // Minimum required fields: authors, genres, title, series, seriesNumber, fileName, size, libId
  if (fields.length < 8) return null;

  const authors = parseAuthors(fields[0] || '');
  const genres = (fields[1] || '').split(':').filter(Boolean);
  const title = fields[2] || '';
  const series = fields[3] || '';
  const seriesNumber = parseInt(fields[4] || '0', 10) || 0;
  const fileName = fields[5] || '';
  const size = parseInt(fields[6] || '0', 10) || 0;
  const libId = fields[7] || '';
  const isDeleted = (fields[8] || '') === '1';
  const extension = (fields[9] || 'fb2').toLowerCase();
  const date = fields[10] || '';
  const language = (fields[11] || '').toLowerCase();
  const rate = parseInt(fields[12] || '0', 10) || 0;
  const keywords = (fields[13] || '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
  const year = fields[14] ? parseInt(fields[14], 10) || null : null;
  const sourceLib = fields[15] || '';
  const insideNo = parseInt(fields[16] || '0', 10) || 0;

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
