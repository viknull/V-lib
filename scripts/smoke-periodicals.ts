import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  detectPeriodical,
  isAutomaticPeriodical,
  PERIODICAL_AUTO_CLASSIFICATION_CONFIDENCE,
  periodicalSeriesName,
} from '../src/services/periodicals/periodicalDetector';

function input(title: string, filename = title): any {
  return {
    title,
    authors: [],
    format: 'pdf',
    filePath: `fs://1/${filename}.pdf`,
    sourceMetadata: { originalFilename: `${filename}.pdf` },
  };
}

function assertAutomatic(title: string, filename: string, code: string, year: number, issue: number): void {
  const detection = detectPeriodical(input(title, filename));
  assert.ok(isAutomaticPeriodical(detection), `${title}: expected confidence >= ${PERIODICAL_AUTO_CLASSIFICATION_CONFIDENCE}`);
  assert.equal(detection.periodicalCode, code, `${title}: wrong periodical`);
  assert.equal(detection.issueYear, year, `${title}: wrong issue year`);
  assert.equal(detection.issueNumber, issue, `${title}: wrong issue number`);
}

function smokeParser(): void {
  assertAutomatic('Хакер 2015 03', 'Хакер 2015 03', 'xakep', 2015, 3);
  assertAutomatic('][akep 2015 №03', '][akep 2015 №03', 'xakep', 2015, 3);
  assertAutomatic('Хакер Спец 2000 01', 'Хакер Спец 2000 01', 'xakep', 2000, 1);
  const special = detectPeriodical(input('Хакер Спец 2000 01'));
  assert.ok(isAutomaticPeriodical(special));
  assert.equal(periodicalSeriesName(special), 'Хакер — спецвыпуски', 'special issue was mixed into the main series');
  assertAutomatic('chip102017', 'chip102017', 'chip', 2017, 10);
  assertAutomatic('CHIP no3 март 2018', 'chip-no3-март-2018', 'chip', 2018, 3);
  assertAutomatic('Linux Format no10 октябрь 2018', 'linux-format-no10-октябрь-2018', 'linux-format', 2018, 10);
  assertAutomatic('Linux User amp amp Developer 2017-05-04 178', 'linux-user-2017-05-04-178', 'linux-user-developer', 2017, 178);

  const firstOpenSource = detectPeriodical(input('Open Source For You 2017 05-10 July'));
  const secondOpenSource = detectPeriodical(input('Open Source For You 2017 05-11 August'));
  assert.ok(isAutomaticPeriodical(firstOpenSource) && isAutomaticPeriodical(secondOpenSource));
  assert.notEqual(firstOpenSource.issueKey, secondOpenSource.issueKey,
    'two counters in a periodical filename collapsed different issues');

  assert.equal(detectPeriodical(input('Linux глазами хакера', 'Linux глазами хакера 2021')), null,
    'a book mentioning hackers was classified as a magazine');
  assert.equal(detectPeriodical(input('Network on Chip Архитектура SoC', 'network-on-chip-2021')), null,
    'a technical book containing CHIP was classified as the magazine');
}

async function smokePersistence(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'book-lib-periodicals-'));
  try {
    process.env.DATA_DIR = join(root, 'data');
    process.env.DATABASE_PATH = join(root, 'data', 'library.db');
    await import('./create-db');

    const { getDb, closeDb } = await import('../src/libs/database');
    const { FastDedup } = await import('../src/services/import/fastDedup');
    const { EnumCache } = await import('../src/services/import/enumCache');
    const { createStatements } = await import('../src/services/import/importStatements');
    const { processImportBatch } = await import('../src/services/import/importBatchProcessor');
    const { CategoryCache } = await import('../src/services/import/categoryCache');
    const { SourceLinkWriter } = await import('../src/services/import/sourceLinkWriter');
    const { DupLogger } = await import('../src/services/import/dupLogger');
    const { LibraryRouter } = await import('../src/services/import/libraryRouter');
    const { PeriodicalIssueStore } = await import('../src/services/periodicals/periodicalIssueStore');
    const db = getDb();
    try {
      const periodicalsLibrary = db.prepare(`SELECT id FROM libraries WHERE slug = 'periodicals'`).get() as { id: number };
      const router = new LibraryRouter(db);
      const original = input('Хакер 2015 03', 'Хакер 2015 03');
      const detection = detectPeriodical(original);
      assert.ok(isAutomaticPeriodical(detection));
      assert.equal(
        router.resolve([], [], [], undefined, { title: original.title, periodicalDetection: detection }),
        periodicalsLibrary.id,
        'an automatic issue was not routed to periodicals',
      );

      const bookId = db.prepare(`
        INSERT INTO books (title, author, title_sort, author_sort, library_id, date_added)
        VALUES (?, NULL, ?, '', ?, unixepoch())
      `).run(original.title, original.title.toLowerCase(), periodicalsLibrary.id).lastInsertRowid as number;
      new PeriodicalIssueStore(db).record(bookId, detection);
      const persisted = db.prepare(`
        SELECT bpi.status, bpi.confidence, p.code, pi.issue_key
        FROM book_periodical_issues bpi
        JOIN periodical_issues pi ON pi.id = bpi.issue_id
        JOIN periodicals p ON p.id = pi.periodical_id
        WHERE bpi.book_id = ?
      `).get(bookId) as { status: string; confidence: number; code: string; issue_key: string } | undefined;
      assert.deepEqual(persisted, {
        status: 'auto', confidence: 96, code: 'xakep', issue_key: '2015:n0003',
      }, 'automatic issue provenance was not persisted');

      const alternate = input('][akep 2015 №03', '][akep 2015 №03');
      for (const [label, options] of [
        ['memory', {}],
        ['disk', { maxInMemoryBooks: 0 }],
        ['indexed', { strategy: 'indexed' as const }],
      ] as const) {
        const dedup = new FastDedup(db, options);
        try {
          const match = dedup.check(alternate, 1);
          assert.equal(match?.bookId, bookId, `${label}: same issue from another source did not match`);
          assert.equal(match?.reason, 'periodical_issue', `${label}: issue match used the wrong dedup reason`);
        } finally {
          dedup.dispose();
        }
      }

      const sourceId = db.prepare(`INSERT INTO sources (type, name, config) VALUES (?, ?, ?)`)
        .run('filesystem', 'periodicals smoke', JSON.stringify({ root_path: 'D:\\periodicals' })).lastInsertRowid as number;
      const source = {
        id: sourceId,
        type: 'filesystem' as const,
        name: 'periodicals smoke',
        config: { root_path: 'D:\\periodicals' },
        status: 'active' as const,
        totalBooks: 0,
        lastSyncAt: null,
        lastError: null,
        createdAt: Math.floor(Date.now() / 1000),
      };
      const stmts = createStatements(db);
      const importDedup = new FastDedup(db);
      try {
        const importResult = await processImportBatch({
          db,
          source,
          books: [input('CHIP no3 март 2018', 'chip-no3-март-2018')],
          stmts,
          enumCache: new EnumCache(db),
          dedup: importDedup,
          dupLogger: new DupLogger(join(root, 'duplicates.log')),
          libraryRouter: router,
          categoryCache: new CategoryCache(db),
          sourceLinkWriter: new SourceLinkWriter(stmts),
          ftsBuffer: [],
        });
        assert.equal(importResult.added, 1, 'periodical import did not create a book');
      } finally {
        importDedup.dispose();
      }
      const imported = db.prepare(`
        SELECT b.library_id, p.code, bpi.status, es.name AS series_name, bs.series_index
        FROM books b
        JOIN book_periodical_issues bpi ON bpi.book_id = b.id
        JOIN periodical_issues pi ON pi.id = bpi.issue_id
        JOIN periodicals p ON p.id = pi.periodical_id
        JOIN book_series bs ON bs.book_id = b.id AND bs.position = 1
        JOIN enum_series es ON es.id = bs.series_id
        WHERE b.title = ?
      `).get('CHIP no3 март 2018') as {
        library_id: number; code: string; status: string; series_name: string; series_index: number;
      } | undefined;
      assert.deepEqual(imported, {
        library_id: periodicalsLibrary.id, code: 'chip', status: 'auto', series_name: 'CHIP', series_index: 3,
      },
        'import pipeline did not persist or route a detected issue');
    } finally {
      closeDb();
    }
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

async function main(): Promise<void> {
  smokeParser();
  await smokePersistence();
  console.log('[periodicals-smoke] ok');
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
