import Database from 'better-sqlite3';
import {
  analyzeBookDescription,
  cleanBookDescription,
  canonicalIsbnKey,
  normalizeBookRating,
  normalizeBookMetadata,
  normalizeIsbn,
  normalizeLanguageCode,
  normalizePageCount,
  normalizePublicationYear,
} from '../src/services/metadata/metadataNormalizer';
import { shouldMergeDuplicateMetadata } from '../src/services/import/bookImportUtils';
import { normalizeImportedGenres } from '../src/services/import/genreNormalizer';
import { evaluateMetadataQuality } from '../src/services/metadata/metadataQuality';
import { recomputeMetadataQuality } from '../src/services/metadata/metadataQualityBatch';
import { cleanupStoredMetadata } from '../src/services/metadata/metadataCleanupBatch';
import { extractVerifiedIsbn } from '../src/services/extractors/isbn';
import { resolveFilesystemAuthors } from '../src/services/importers/filesystemImporter';

function assertSmoke(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`[metadata-normalization-smoke] ${message}`);
}

function testBatchQualityRecompute(): void {
  const db = new Database(':memory:');
  try {
    db.exec(`
      CREATE TABLE books (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        author TEXT,
        description TEXT,
        year INTEGER,
        isbn TEXT,
        isbn_key TEXT,
        cover_path TEXT,
        publisher_id INTEGER,
        pages INTEGER,
        language_id INTEGER,
        rating REAL,
        data_quality INTEGER,
        deleted_at TEXT
      );
      CREATE TABLE enum_authors (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE book_authors (
        book_id INTEGER NOT NULL,
        author_id INTEGER NOT NULL,
        position INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE book_series (book_id INTEGER NOT NULL, series_id INTEGER NOT NULL);

      INSERT INTO books (
        id, title, description, year, isbn, cover_path, pages, language_id, rating, data_quality
      ) VALUES
        (1, 'Stored quality', 'Downloaded from z-lib.org', 3025, '9783161484101', 'default-cover.svg', -5, 1, 8, 0),
        (5, 'No author', 'Краткая, но авторская аннотация.', NULL, NULL, NULL, NULL, NULL, NULL, 15);
      INSERT INTO books (id, title, author, data_quality, deleted_at)
        VALUES (10, 'Deleted book', 'Deleted Author', 0, CURRENT_TIMESTAMP);
      INSERT INTO enum_authors (id, name) VALUES (1, 'Stored Author');
      INSERT INTO book_authors (book_id, author_id, position) VALUES (1, 1, 0);
    `);

    const result = recomputeMetadataQuality(db, { batchSize: 1 });
    assertSmoke(result.completed, 'full quality recompute did not reach the end');
    assertSmoke(result.processed === 2, 'quality recompute did not skip deleted books');
    assertSmoke(result.changed === 1 && result.unchanged === 1, 'quality recompute rewrote unchanged rows');
    assertSmoke(result.batches === 2 && result.lastProcessedId === 5, 'quality recompute did not use keyset batches');

    const stored = db.prepare('SELECT id, data_quality FROM books ORDER BY id').all() as Array<{
      id: number;
      data_quality: number;
    }>;
    assertSmoke(stored[0].data_quality === 35, 'batch quality ignored normalized authors or language');
    assertSmoke(stored[2].data_quality === 0, 'batch quality modified a deleted book');

    db.prepare('UPDATE books SET data_quality = 0 WHERE id = 5').run();
    const preview = recomputeMetadataQuality(db, { batchSize: 1, dryRun: true, maxBooks: 1, startAfterId: 1 });
    assertSmoke(!preview.completed && preview.processed === 1, 'limited quality preview did not stop at its boundary');
    assertSmoke(preview.changed === 1, 'quality preview did not detect a stale score');
    const previewStored = db.prepare('SELECT data_quality FROM books WHERE id = 5').pluck().get();
    assertSmoke(previewStored === 0, 'quality dry-run wrote to the database');
    db.prepare('UPDATE books SET data_quality = 15 WHERE id = 5').run();

    const cleanupPreview = cleanupStoredMetadata(db, { batchSize: 1 });
    assertSmoke(cleanupPreview.changed === 1, 'metadata cleanup preview missed invalid scalar fields');
    assertSmoke(
      cleanupPreview.junkDescriptions === 1 && cleanupPreview.uncertainDescriptions === 1,
      'metadata cleanup did not distinguish junk and uncertain descriptions',
    );
    const previewIsbn = db.prepare('SELECT isbn FROM books WHERE id = 1').pluck().get();
    assertSmoke(previewIsbn === '9783161484101', 'metadata cleanup preview wrote to the database');

    const cleanup = cleanupStoredMetadata(db, { batchSize: 1, apply: true });
    assertSmoke(cleanup.changed === 1, 'metadata cleanup rewrote an uncertain but unchanged row');
    const cleaned = db.prepare(`
      SELECT description, year, isbn, cover_path, pages, rating
      FROM books WHERE id = 1
    `).get() as Record<string, unknown>;
    assertSmoke(
      Object.values(cleaned).every(value => value == null),
      'metadata cleanup did not clear deterministic invalid values',
    );
    const preservedDescription = db.prepare('SELECT description FROM books WHERE id = 5').pluck().get();
    assertSmoke(
      preservedDescription === 'Краткая, но авторская аннотация.',
      'metadata cleanup removed an uncertain short description',
    );
  } finally {
    db.close();
  }
}

function main(): void {
  assertSmoke(normalizeLanguageCode('Русский') === 'ru', 'Russian language alias was not normalized');
  assertSmoke(normalizeLanguageCode('en-US') === 'en', 'BCP-47 language code was not normalized');
  assertSmoke(normalizeLanguageCode('unknown-language') === undefined, 'unknown language must stay unknown');

  assertSmoke(normalizeIsbn('978-3-16-148410-0') === '9783161484100', 'valid ISBN-13 was rejected');
  assertSmoke(normalizeIsbn('0-306-40615-2') === '0306406152', 'valid ISBN-10 was rejected');
  assertSmoke(
    canonicalIsbnKey('1-61729-331-8') === '9781617293313'
      && canonicalIsbnKey('978-1-61729-331-3') === '9781617293313',
    'ISBN-10 and ISBN-13 representations did not resolve to one identity key',
  );
  assertSmoke(normalizeIsbn('978-3-16-148410-1') === undefined, 'invalid ISBN check digit was accepted');
  assertSmoke(
    extractVerifiedIsbn(['urn:uuid:0beec7b5-ea3f-4f95-a684-978-3-16-148410-0']) === '9783161484100',
    'valid ISBN embedded in a metadata identifier was not extracted',
  );
  assertSmoke(
    extractVerifiedIsbn(['internal-id: 978-3-16-148410-1']) === undefined,
    'invalid ISBN embedded in a metadata identifier was accepted',
  );
  assertSmoke(normalizePublicationYear(2020) === 2020, 'valid publication year was rejected');
  assertSmoke(normalizePublicationYear(3025) === undefined, 'future publication year was accepted');
  assertSmoke(normalizePageCount(500) === 500 && normalizePageCount(-1) === undefined, 'page validation failed');
  assertSmoke(normalizeBookRating(4.5) === 4.5 && normalizeBookRating(8) === undefined, 'rating validation failed');
  assertSmoke(
    resolveFilesystemAuthors(['[]', '1013134417'], 'Иванов И.', 'Петров П.')
      .join('|') === 'Иванов И.',
    'garbage structured authors prevented a filename-author fallback',
  );

  const shortDescription = analyzeBookDescription('Краткая, но авторская аннотация.');
  assertSmoke(shortDescription.quality === 'uncertain', 'short description was classified as deterministic junk');
  const watermarkDescription = analyzeBookDescription('Downloaded from z-lib.org');
  assertSmoke(watermarkDescription.quality === 'junk', 'download watermark was not classified as junk');

  const fictionDescription = cleanBookDescription(
    'В далёком городе молодой музыкант встречает человека из прошлого. Их путешествие меняет судьбу семьи и заставляет каждого сделать непростой выбор.',
    'Музыкант из далёкого города',
    ['Анна Автор'],
  );
  assertSmoke(Boolean(fictionDescription), 'valid fiction annotation was discarded');

  const catalogueDescription = cleanBookDescription(
    'Скачать книгу, читать онлайн и добавить в корзину. Каталог содержит сведения о формате файла, доставке и наличии издания в магазине. Выберите удобный способ оплаты, добавьте товар в заказ и получите уведомление о его готовности.',
    'Несвязанное название',
  );
  assertSmoke(catalogueDescription === undefined, 'catalogue card was accepted as a description');

  const normalized = normalizeBookMetadata({
    title: '  Автор - Роман [PDF]  ',
    authors: ['Иванов Иван', 'Иванов Иван'],
    language: 'Russian',
    isbn: '9783161484101',
  });
  assertSmoke(normalized.title === 'Автор - Роман [PDF]', 'title was unexpectedly changed');
  assertSmoke(normalized.authors.length === 1, 'authors were not deduplicated');
  assertSmoke(normalized.language === 'ru', 'language was not normalized in the shared path');
  assertSmoke(normalized.isbn === undefined && normalized.issues.includes('invalid_isbn'), 'invalid ISBN was not flagged');

  assertSmoke(!shouldMergeDuplicateMetadata('filename', false), 'filename authorized a metadata merge');
  assertSmoke(!shouldMergeDuplicateMetadata('cover_md5', false), 'cover hash authorized a metadata merge');
  assertSmoke(shouldMergeDuplicateMetadata('md5', false), 'content hash did not authorize a metadata merge');
  assertSmoke(!shouldMergeDuplicateMetadata('filesystem_work_key', false), 'filesystem work identity authorized mismatched metadata');
  assertSmoke(shouldMergeDuplicateMetadata('filename', true), 'matching normalized titles did not authorize safe enrichment');

  const normalizedGenres = normalizeImportedGenres('filesystem', {
    title: 'Genre smoke',
    authors: [],
    genres: ['Проза', 'Проза'],
    format: 'fb2',
    filePath: 'smoke://genre.fb2',
  });
  assertSmoke(normalizedGenres.genres.length === 1, 'duplicate genres survived normalization');

  const russianQuality = evaluateMetadataQuality({
    title: 'Проверка качества',
    authors: ['Тестовый Автор'],
    language: 'ru',
  });
  const englishQuality = evaluateMetadataQuality({
    title: 'Metadata quality',
    authors: ['Test Author'],
    language: 'en',
  });
  assertSmoke(russianQuality.score === englishQuality.score, 'quality score is biased by script or language');

  const invalidQuality = evaluateMetadataQuality({
    title: 'Metadata quality',
    authors: ['Test Author'],
    isbn: '9783161484101',
    pages: -10,
    language: 'unknown-language',
    coverPath: 'default-cover.svg',
  });
  assertSmoke(
    invalidQuality.flags.includes('invalid_isbn')
      && invalidQuality.flags.includes('invalid_pages')
      && invalidQuality.flags.includes('invalid_language')
      && invalidQuality.flags.includes('invalid_cover'),
    'invalid non-empty fields increased metadata quality',
  );

  testBatchQualityRecompute();

  console.log('metadata normalization smoke: OK');
}

main();
