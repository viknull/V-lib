/** Verifies that the metadata pool reuses persistent worker threads. */
import { createHash } from 'crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { FilesystemMetadataWorkerPool } from '../src/services/importers/filesystemMetadataWorkerPool';

function assertSmoke(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`[filesystem-metadata-pool-smoke] ${message}`);
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'book-lib-metadata-pool-'));
  const filePath = join(root, 'worker-smoke.fb2');
  const content = Buffer.from(`<?xml version="1.0" encoding="utf-8"?>
    <FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0">
      <description><title-info>
        <genre>sf</genre>
        <author><first-name>Иван</first-name><last-name>Тестов</last-name></author>
        <book-title>Worker Smoke Book</book-title><lang>ru</lang>
      </title-info></description>
      <body><section><p>Worker smoke body.</p></section></body>
    </FictionBook>`);
  writeFileSync(filePath, content);
  const expectedMd5 = createHash('md5').update(content).digest('hex');
  const pool = new FilesystemMetadataWorkerPool(2);

  try {
    const results = await Promise.all(Array.from({ length: 12 }, () => pool.run({
      filePath,
      fileName: 'worker-smoke.fb2',
      mimeType: 'application/fb2',
      skipCover: true,
    })));
    assertSmoke(results.every((result) => result.md5 === expectedMd5), 'worker MD5 result differs');
    assertSmoke(
      results.every((result) => result.metadata?.title === 'Worker Smoke Book'),
      'worker metadata extraction differs',
    );
    const stats = pool.getStats();
    assertSmoke(stats.completedTasks === 12, `completed ${stats.completedTasks} tasks instead of 12`);
    assertSmoke(stats.spawnedWorkers === 2, `spawned ${stats.spawnedWorkers} workers instead of reusing 2`);
    assertSmoke(stats.failedWorkers === 0, `${stats.failedWorkers} workers failed`);
    console.log('[filesystem-metadata-pool-smoke] ok: 12 tasks reused 2 workers');
  } finally {
    await pool.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
