import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { FilesystemImporter } from '../src/services/importers/filesystemImporter';

function assertSmoke(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`[filesystem-streaming-smoke] ${message}`);
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'book-lib-filesystem-stream-'));
  const previousWorkers = process.env.FILESYSTEM_METADATA_WORKERS;
  process.env.FILESYSTEM_METADATA_WORKERS = '1';
  try {
    mkdirSync(join(root, 'Books'), { recursive: true });
    mkdirSync(join(root, 'examples', 'src'), { recursive: true });
    writeFileSync(join(root, 'Books', 'Streamed Book.txt'), 'A short text book fixture.');
    writeFileSync(join(root, 'examples', 'src', 'README.md'), '# support artefact');

    const stages: string[] = [];
    const importer = new FilesystemImporter();
    const plan = await importer.prepareScan(7, {
      root_path: root,
      recursive: true,
    } as any, {
      onStage: (stage) => stages.push(stage),
    });
    assertSmoke(
      plan.totalItems === 1 && plan.summary?.includes('1'),
      `filesystem preflight did not count the one importable file: ${JSON.stringify(plan)}`,
    );
    const imported = [];
    for await (const book of importer.scan(7, {
      root_path: root,
      recursive: true,
    } as any, {
      onStage: (stage) => stages.push(stage),
    })) {
      imported.push(book);
    }

    assertSmoke(imported.length === 1, `expected one book candidate, got ${imported.length}`);
    assertSmoke(
      imported[0].filePath === 'fs://7/Books/Streamed Book.txt'
        && imported[0].sourceMetadata?.filesystemWorkKey === 'books/streamed book',
      'streaming importer did not preserve the filesystem-relative identity',
    );
    assertSmoke(
      stages.some(stage => stage.includes('вспомогательных файлов: 1')),
      'streaming importer did not report a skipped support artefact',
    );
    assertSmoke(
      stages.some(stage => stage.includes('Чтение файлов и извлечение метаданных')),
      'streaming importer did not publish an active import stage',
    );
    console.log('[filesystem-streaming-smoke] ok');
  } finally {
    if (previousWorkers == null) delete process.env.FILESYSTEM_METADATA_WORKERS;
    else process.env.FILESYSTEM_METADATA_WORKERS = previousWorkers;
    rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
