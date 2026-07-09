import type { InpxAnnotationEntry, InpxExportBookRow } from './types';

const FIELD_SEP = '\x04';

export function groupName(groupIndex: number, batchSize: number): string {
  const start = groupIndex * batchSize;
  const end = start + batchSize;
  const pad = (n: number) => String(n).padStart(6, '0');
  return `v-${pad(start)}-${pad(end)}`;
}

function splitAuthorToInp(name: string): string {
  const parts = name.trim().split(/\s+/);
  const lastName = parts[0] ?? '';
  const firstName = parts[1] ?? '';
  const middleName = parts.slice(2).join(' ');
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
  return raw.replace(/,/g, ':');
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
  const fields = [
    formatAuthorsInp(book.authors_raw),
    formatGenresInp(book.genre_codes),
    book.title,
    book.series_name ?? '',
    String(Math.round(book.series_index ?? 0)),
    fileName,
    String(book.file_size ?? 0),
    libId,
    '0',
    format,
    exportDate,
    book.language ?? 'ru',
    '0',
    book.keywords ?? '',
    String(book.year ?? ''),
    sourceLib,
    String(insideNo),
  ];
  return fields.join(FIELD_SEP) + '\r\n';
}

export function buildAnnotationsXml(books: InpxAnnotationEntry[]): string {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<annotations>'];
  for (const book of books) {
    const fileName = escapeXml(`${book.libId}.${book.format}`);
    lines.push(`<file name="${fileName}">`);
    for (const para of book.description.split('\n')) {
      const text = para.trim();
      if (text) lines.push(`  <p>${escapeXml(text)}</p>`);
    }
    lines.push('</file>');
  }
  lines.push('</annotations>');
  return lines.join('\n');
}
