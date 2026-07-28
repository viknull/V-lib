#!/usr/bin/env tsx

/**
 * Lightweight guard for the image format shared by INPX export and delivery.
 * The full exporter is covered by the fresh-database smoke suite; this check
 * validates that a real INPX JXL cover can still be decoded after bundler or
 * codec changes.
 */

import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { join } from 'node:path';
import sharp from 'sharp';
import { jxlToImageVariant } from '@/libs/jxlConvert';
import { readCoverFromArchive, closeInpxCoverArchives } from '@/services/inpxCoverService';

interface CoverRow {
  config: string;
  folder: string;
  filename: string;
}

async function main(): Promise<void> {
  const requestedId = Number.parseInt(process.argv[2] ?? '500766', 10);
  const db = new Database(join(process.cwd(), 'data', 'library.db'), { readonly: true });
  const row = db.prepare(`
    SELECT s.config, bsi.folder, bsi.filename
    FROM book_source_inpx bsi
    JOIN sources s ON s.id = bsi.source_id
    WHERE bsi.book_id = ?
    ORDER BY (s.id = (SELECT primary_source_id FROM books WHERE id = ?)) DESC
    LIMIT 1
  `).get(requestedId, requestedId) as CoverRow | undefined;
  db.close();
  assert(row, `Book ${requestedId} has no INPX source`);

  const config = JSON.parse(row.config) as { archives_path?: string; covers_path?: string };
  assert(config.archives_path, 'INPX source has no archives_path');
  const coversPath = config.covers_path ?? join(config.archives_path, 'covers');
  const jxl = await readCoverFromArchive(coversPath, row.folder, row.filename);
  assert(jxl && jxl.length > 0, `No JXL cover for book ${requestedId}`);

  const webp = await jxlToImageVariant(jxl, { width: 320, quality: 80, format: 'webp' });
  assert(webp && webp.length > 0, 'JXL to WebP conversion failed');
  const metadata = await sharp(webp).metadata();
  assert.equal(metadata.format, 'webp');
  assert((metadata.width ?? 0) <= 320, `Unexpected derivative width: ${metadata.width}`);

  console.log(`INPX cover smoke passed: ${requestedId}, ${jxl.length}b JXL -> ${webp.length}b WebP ${metadata.width}x${metadata.height}`);
  await closeInpxCoverArchives();
}

void main().catch(async (error) => {
  await closeInpxCoverArchives().catch(() => {});
  console.error(error);
  process.exitCode = 1;
});
