export interface ImportFtsRow {
  id: number;
  title: string;
  author: string;
  series: string;
}

interface BuildImportFtsIndexParams {
  db: any;
  ftsBuffer: ImportFtsRow[];
  setStage: (msg: string) => void;
  logStage: (msg: string) => void;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}

export async function buildImportFtsIndex(params: BuildImportFtsIndexParams): Promise<void> {
  const { db, ftsBuffer, setStage, logStage } = params;
  if (ftsBuffer.length === 0) return;

  setStage('Построение поискового индекса...');
  logStage(`building FTS index for ${ftsBuffer.length.toLocaleString()} books...`);

  const insertFts = db.prepare(
    `INSERT INTO books_fts (rowid, title, author_text, series_text) VALUES (?, ?, ?, ?)`
  );
  const FTS_BATCH = 10000;

  for (let i = 0; i < ftsBuffer.length; i += FTS_BATCH) {
    const chunk = ftsBuffer.slice(i, i + FTS_BATCH);
    db.transaction(() => {
      for (const row of chunk) {
        try {
          insertFts.run(row.id, row.title, row.author, row.series);
        } catch { /* FTS may fail on edge cases */ }
      }
    })();
    if (i % 50000 === 0 && i > 0) {
      logStage(`FTS: ${i.toLocaleString()} / ${ftsBuffer.length.toLocaleString()}`);
    }
    await yieldToEventLoop();
  }

  logStage('FTS index built.');
}
