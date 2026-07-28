import { extname } from 'node:path';
import { getDb } from '@/libs/database';
import {
  open7zEntryStream,
  openZipEntryStream,
  readStreamToBuffer,
} from '@/services/importers/fileStreaming';

const MAX_AUTHOR_PHOTO_BYTES = 20 * 1024 * 1024;

interface AuthorPhotoRow {
  archive_path: string;
  entry_name: string;
}

export interface AuthorPhotoPayload {
  data: Buffer;
  contentType: string;
}

function detectImageContentType(data: Buffer): string | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data.length >= 6 && (data.subarray(0, 6).toString('ascii') === 'GIF87a' || data.subarray(0, 6).toString('ascii') === 'GIF89a')) return 'image/gif';
  if (data.length >= 12 && data.subarray(0, 4).toString('ascii') === 'RIFF' && data.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (data.length >= 2 && data[0] === 0x42 && data[1] === 0x4d) return 'image/bmp';
  if (data.length >= 2 && data[0] === 0xff && data[1] === 0x0a) return 'image/jxl';
  if (data.length >= 12 && data.subarray(4, 8).toString('ascii') === 'ftyp' && /^(?:avif|avis)$/.test(data.subarray(8, 12).toString('ascii'))) return 'image/avif';
  return null;
}

export const authorPhotoService = {
  async read(authorId: number, photoIndex: number): Promise<AuthorPhotoPayload | null> {
    const db = getDb();
    const row = db.prepare(`
      SELECT archive_path, entry_name
      FROM inpx_author_assets
      WHERE author_id = ?
      ORDER BY source_id, archive_path, entry_name
      LIMIT 1 OFFSET ?
    `).get(authorId, photoIndex) as AuthorPhotoRow | undefined;
    if (!row) return null;

    const archiveType = extname(row.archive_path).toLowerCase();
    const entryName = archiveType === '.zip' ? row.entry_name.replace(/\\/g, '/') : row.entry_name;
    const entry = archiveType === '.zip'
      ? await openZipEntryStream(row.archive_path, entryName)
      : await open7zEntryStream(row.archive_path, entryName);
    if (entry.size != null && entry.size > MAX_AUTHOR_PHOTO_BYTES) {
      entry.stream.destroy();
      throw new Error('Author photo exceeds the allowed size');
    }

    const data = await readStreamToBuffer(entry.stream, MAX_AUTHOR_PHOTO_BYTES);
    const contentType = detectImageContentType(data);
    if (!contentType) throw new Error('Unsupported author photo format');
    return { data, contentType };
  },
};
