#!/usr/bin/env tsx

import assert from 'node:assert/strict';
import sharp from 'sharp';
import { getDb } from '@/libs/database';
import { resolveBookCover } from '@/services/bookCoverDeliveryService';
import { closeInpxCoverArchives } from '@/services/inpxCoverService';

interface Sample {
  bookId: number;
  pass: 'first' | 'warm';
  ms: number;
  bytes: number;
  width: number;
  height: number;
  cache: string;
  serverTiming: string;
}

function percentile(values: number[], ratio: number): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))] ?? 0;
}

async function loadSample(bookId: number, pass: Sample['pass']): Promise<Sample> {
  const row = getDb().prepare(`SELECT updated_at FROM books WHERE id = ?`).get(bookId) as
    { updated_at: number } | undefined;
  assert(row, `Unknown book ${bookId}`);

  const startedAt = performance.now();
  const payload = await resolveBookCover({
    hash: String(bookId),
    src: null,
    sid: null,
    variant: 'card-2x',
    version: String(row.updated_at),
    acceptsJxl: false,
    acceptsWebp: true,
  });
  const ms = performance.now() - startedAt;
  assert(payload, `No cover for book ${bookId}`);
  assert.equal(payload.mimeType, 'image/webp');
  const metadata = await sharp(payload.data).metadata();
  assert(metadata.width && metadata.height, `Invalid image for book ${bookId}`);

  return {
    bookId,
    pass,
    ms: Number(ms.toFixed(1)),
    bytes: payload.data.length,
    width: metadata.width,
    height: metadata.height,
    cache: payload.cacheStatus ?? 'unknown',
    serverTiming: payload.serverTiming ?? '',
  };
}

async function main(): Promise<void> {
  const assertBudgets = process.argv.includes('--assert');
  const ids = process.argv
    .slice(2)
    .filter((arg) => !arg.startsWith('--'))
    .map((arg) => Number.parseInt(arg, 10))
    .filter(Number.isFinite);
  const bookIds = ids.length > 0 ? ids : [184790, 500766];
  const samples: Sample[] = [];

  for (const bookId of bookIds) samples.push(await loadSample(bookId, 'first'));
  for (const bookId of bookIds) samples.push(await loadSample(bookId, 'warm'));

  const first = samples.filter((sample) => sample.pass === 'first');
  const warm = samples.filter((sample) => sample.pass === 'warm');
  const report = {
    books: bookIds.length,
    firstP95Ms: percentile(first.map((sample) => sample.ms), 0.95),
    warmP95Ms: percentile(warm.map((sample) => sample.ms), 0.95),
    maxBytes: Math.max(...samples.map((sample) => sample.bytes)),
    samples,
  };
  console.log(JSON.stringify(report, null, 2));

  if (assertBudgets) {
    assert(report.firstP95Ms <= 2_000, `First cover p95 exceeded 2000ms: ${report.firstP95Ms}`);
    assert(report.warmP95Ms <= 50, `Warm cover p95 exceeded 50ms: ${report.warmP95Ms}`);
    assert(report.maxBytes <= 120 * 1024, `Card cover exceeded 120KiB: ${report.maxBytes}`);
    assert(samples.every((sample) => sample.width <= 320), 'Card derivative exceeded 320px');
  }

  await closeInpxCoverArchives();
}

void main().catch(async (error) => {
  await closeInpxCoverArchives().catch(() => {});
  console.error(error);
  process.exitCode = 1;
});
