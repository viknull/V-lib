import type { InpxAnnotationEntry, InpxExportBookRow } from './types';
import { FIELD_SEPARATOR } from '@/services/inpx/constants';
import { normalizeBookRating } from '@/services/metadata/metadataNormalizer';

function cleanInpField(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/[\r\n\u0000-\u0003\u0004]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function groupName(groupIndex: number, batchSize: number): string {
  const start = groupIndex * batchSize;
  const end = start + batchSize;
  const pad = (n: number) => String(n).padStart(6, '0');
  return `v-${pad(start)}-${pad(end)}`;
}

function splitAuthorToInp(name: string): string {
  const parts = cleanInpField(name).split(/\s+/);
  const cleanPart = (part: string) => part.replace(/[,:]/g, ' ');
  const lastName = cleanPart(parts[0] ?? '');
  const firstName = cleanPart(parts[1] ?? '');
  const middleName = cleanPart(parts.slice(2).join(' '));
  return `${lastName},${firstName},${middleName}`;
}

function parseAuthors(raw: string | null): string[] {
  if (!raw) return [];
  return raw
    .split('||')
    .map((entry) => {
      const idx = entry.lastIndexOf('@@');
      return { name: entry.slice(0, idx), pos: Number(entry.slice(idx + 2)) };
    })
    .sort((a, b) => a.pos - b.pos)
    .map((a) => a.name)
    .filter(Boolean);
}

function formatAuthorsInp(raw: string | null): string {
  return parseAuthors(raw).map(splitAuthorToInp).join(':');
}

function formatGenresInp(raw: string | null): string {
  if (!raw) return '';
  return raw
    .split(',')
    .map((genre) => cleanInpField(genre).replace(/:/g, ' '))
    .filter(Boolean)
    .join(':');
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function formatInpLine(
  book: InpxExportBookRow,
  libId: string,
  insideNo: number,
  exportDate: string,
  sourceLib: string,
): string {
  const format = (book.format ?? 'fb2').toLowerCase();
  const fileName = libId;
  const rating = normalizeBookRating(book.rating);
  const fields = [
    formatAuthorsInp(book.authors_raw),
    formatGenresInp(book.genre_codes),
    cleanInpField(book.title),
    cleanInpField(book.series_name),
    String(Math.round(book.series_index ?? 0)),
    cleanInpField(fileName),
    String(book.file_size ?? 0),
    cleanInpField(libId),
    '0',
    cleanInpField(format),
    cleanInpField(exportDate),
    String(insideNo),
    cleanInpField(book.language ?? 'ru'),
    rating == null ? '' : cleanInpField(rating),
    cleanInpField(book.keywords),
    String(book.year ?? ''),
    cleanInpField(sourceLib),
  ];
  // Canonical INPX rows terminate with a field separator. The 17 named
  // structure fields therefore produce 18 split segments, matching Flibusta.
  return fields.join(FIELD_SEPARATOR) + FIELD_SEPARATOR + '\r\n';
}

export function formatAnnotationXmlEntry(book: InpxAnnotationEntry): string {
  const fileName = escapeXml(`${book.libId}.${book.format}`);
  const lines = [`<file name="${fileName}">`];
  for (const para of book.description.split('\n')) {
    const text = para.trim();
    if (text) lines.push(`  <p>${escapeXml(text)}</p>`);
  }
  lines.push('</file>');
  return lines.join('\n');
}

export function buildAnnotationsXml(books: InpxAnnotationEntry[]): string {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<annotations>'];
  for (const book of books) {
    lines.push(formatAnnotationXmlEntry(book));
  }
  lines.push('</annotations>');
  return lines.join('\n');
}
