export interface ImportFtsRow {
  id: number;
  title: string;
  author: string;
  series: string;
}

interface BuildImportFtsIndexParams {
  db: any;
  ftsBuffer: ImportFtsRow[];
}

function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}

/**
 * Persist the current import batch to FTS and release its strings afterwards.
 * Keeping this bounded is essential for million-book imports: an import-wide
 * buffer used to retain every new title and author until the final phase.
 */
export async function flushImportFtsIndex(params: BuildImportFtsIndexParams): Promise<void> {
  const { db, ftsBuffer } = params;
  if (ftsBuffer.length === 0) return;

  const rows = ftsBuffer.slice();

  const insertFts = db.prepare(
    `INSERT INTO books_fts (rowid, title, author_text, series_text) VALUES (?, ?, ?, ?)`
  );
  const FTS_BATCH = 10000;

  for (let i = 0; i < rows.length; i += FTS_BATCH) {
    const chunk = rows.slice(i, i + FTS_BATCH);
    db.transaction(() => {
      for (const row of chunk) {
        try {
          insertFts.run(row.id, row.title, row.author, row.series);
        } catch { /* FTS may fail on edge cases */ }
      }
    })();
    await yieldToEventLoop();
  }

  // The runner is single-writer, so no rows can be appended while this async
  // flush yields. Clear only after all chunks were committed.
  ftsBuffer.splice(0, rows.length);
}
