#!/usr/bin/env tsx

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FIELD_SEPARATOR,
  INPX_STRUCTURE_INFO,
  LEGACY_INPX_FIELDS,
  STANDARD_INPX_FIELDS,
} from '@/services/inpx/constants';
import {
  createInpxFieldLayout,
  createStandardInpxFieldLayout,
  parseInpxLine,
} from '@/services/inpx/parser';
import { formatInpLine } from '@/services/exporters/inpx/formatters';
import type { InpxExportBookRow } from '@/services/exporters/inpx/types';
import { readInpxCatalog } from '@/services/inpx/extractor';

function lineFromLayout(fields: readonly string[], values: Record<string, string>): string {
  return fields.map((field) => values[field] ?? '').join(FIELD_SEPARATOR);
}

async function main(): Promise<void> {
  const common: Record<string, string> = {
    AUTHOR: 'Иванов,Иван,Иванович',
    GENRE: 'sf:adventure',
    TITLE: 'Проверочная книга',
    SERIES: 'Цикл',
    SERNO: '2',
    FILE: '12345',
    SIZE: '4567',
    LIBID: '12345',
    DEL: '0',
    EXT: 'fb2',
    DATE: '2026-07-18',
    INSNO: '7',
    LANG: 'ru',
    LIBRATE: '4.25',
    KEYWORDS: 'тест, inpx',
    YEAR: '2025',
    SOURCELIB: 'fixture',
  };

  const legacyLine = lineFromLayout(LEGACY_INPX_FIELDS, common);
  assert.equal(legacyLine.split(FIELD_SEPARATOR).length, 17);
  const legacy = parseInpxLine(legacyLine, 'legacy');
  assert(legacy);
  assert.equal(legacy.insideNo, 7);
  assert.equal(legacy.language, 'ru');
  assert.equal(legacy.rate, 4.25);
  assert.deepEqual(legacy.keywords, ['тест', 'inpx']);

  const structuredLayout = createInpxFieldLayout(INPX_STRUCTURE_INFO);
  assert(structuredLayout);
  const structuredLine = lineFromLayout(STANDARD_INPX_FIELDS, common) + FIELD_SEPARATOR;
  assert.equal(structuredLine.split(FIELD_SEPARATOR).length, 18);
  const structured = parseInpxLine(structuredLine, 'modern', structuredLayout);
  assert(structured);
  assert.equal(structured.insideNo, 7);
  assert.equal(structured.rate, 4.25);

  // An unknown eighteenth field must not shift any known values: names from
  // structure.info, rather than physical positions, are authoritative.
  const extendedFields = [...STANDARD_INPX_FIELDS, 'CUSTOM'];
  const extendedLayout = createInpxFieldLayout(`${extendedFields.join(';')};`);
  assert(extendedLayout);
  const extendedLine = lineFromLayout(extendedFields, { ...common, CUSTOM: 'future-value' });
  assert.equal(extendedLine.split(FIELD_SEPARATOR).length, 18);
  const extended = parseInpxLine(extendedLine, 'modern', extendedLayout);
  assert(extended);
  assert.equal(extended.insideNo, 7);
  assert.equal(extended.language, 'ru');
  assert.equal(extended.rate, 4.25);
  assert.equal(parseInpxLine(
    lineFromLayout(extendedFields, { ...common, LIBRATE: '0' }),
    'modern',
    extendedLayout,
  )?.rate, null);

  const exportRow: InpxExportBookRow = {
    id: 42,
    title: 'Экспортируемая книга',
    year: 2024,
    rating: 4.5,
    description: null,
    cover_path: null,
    language: 'ru',
    authors_raw: 'Петров Петр Петрович@@0',
    genre_codes: 'sf',
    keywords: 'круговой импорт',
    series_name: 'Экспортный цикл',
    series_index: 3,
    format: 'fb2',
    file_path: null,
    file_size: 100,
    source_id: null,
    source_type: null,
    source_config: null,
  };
  const exportedLine = formatInpLine(exportRow, '42', 9, '2026-07-18', 'book-lib');
  assert.equal(exportedLine.trimEnd().split(FIELD_SEPARATOR).length, 18);
  const roundTrip = parseInpxLine(exportedLine, 'export', createStandardInpxFieldLayout());
  assert(roundTrip);
  assert.equal(roundTrip.title, exportRow.title);
  assert.equal(roundTrip.insideNo, 9);
  assert.equal(roundTrip.rate, 4.5);
  assert.equal(roundTrip.sourceLib, 'book-lib');

  const temp = mkdtempSync(join(tmpdir(), 'book-lib-inpx-format-'));
  try {
    const archivePath = join(temp, 'fixture.inpx');
    const { BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js');
    const writer = new ZipWriter(new BlobWriter('application/zip'));
    await writer.add('structure.info', new TextReader(INPX_STRUCTURE_INFO));
    await writer.add('fixture.inp', new TextReader(exportedLine));
    const blob = await writer.close();
    writeFileSync(archivePath, Buffer.from(await blob.arrayBuffer()));
    const catalog = await readInpxCatalog(archivePath);
    assert.equal(catalog.meta.structureInfo, INPX_STRUCTURE_INFO);
    assert.equal(catalog.manifest.length, 1);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }

  console.log('INPX format smoke passed: legacy 17 fields, structured 18 fields, rating and export round-trip');
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
