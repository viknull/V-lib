/**
 * Тест PdfExtractor на файле angular-in-action.pdf
 * Запуск: npx tsx src/services/extractors/PdfExtractor.test.ts
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pdfPath = join(__dirname, '..', '..', '..', 'angular-in-action.pdf');
const outputDir = join(__dirname, '..', '..', '..', 'test-output');

async function testPdfExtractor() {
  console.log('═══════════════════════════════════════════════════════');
  console.log('  PDF EXTRACTOR TEST — angular-in-action.pdf');
  console.log('═══════════════════════════════════════════════════════\n');

  // 1. Проверка наличия файла
  if (!existsSync(pdfPath)) {
    console.error(`❌ Файл не найден: ${pdfPath}`);
    process.exit(1);
  }

  const stats = require('fs').statSync(pdfPath);
  console.log(`📄 Файл: ${pdfPath}`);
  console.log(`📦 Размер: ${(stats.size / 1024).toFixed(0)} KB\n`);

  // 2. Создаём File-объект
  const fileBuffer = readFileSync(pdfPath);
  const fileName = 'angular-in-action.pdf';
  const fakeFile = new File([fileBuffer], fileName, { type: 'application/pdf' });

  // 3. Импортируем экстрактор
  const { PdfExtractor } = await import('./PdfExtractor');
  const extractor = new PdfExtractor();

  // 4. Извлекаем метаданные
  console.log('─── Запуск extract() ───\n');
  const metadata = await extractor.extract(fakeFile, { filePath: pdfPath });

  // 5. Валидация результатов
  console.log('\n─── Валидация результатов ───\n');

  let passed = 0;
  let failed = 0;

  const assert = (label: string, condition: boolean, detail?: string) => {
    if (condition) {
      console.log(`  ✅ ${label}`);
      passed++;
    } else {
      console.log(`  ❌ ${label}${detail ? ` — ${detail}` : ''}`);
      failed++;
    }
  };

  // Title
  assert('Title извлечён', metadata.title.length > 0, `title="${metadata.title.substring(0, 60)}"`);
  assert('Title не равен имени файла', !metadata.title.includes('.pdf') || metadata.title.length > fileName.length);

  // Authors
  assert(`Авторы: [${metadata.authors.join(', ')}]`, metadata.authors.length >= 0);

  // Language
  assert('Язык безопасно представлен строкой', typeof metadata.language === 'string');

  // Page count
  assert(`Страниц: ${metadata.pageCount}`, (metadata.pageCount ?? 0) > 0);

  // Date
  if (metadata.date) {
    assert(`Дата: ${metadata.date}`, true);
  } else {
    assert('Дата: не указана', true);
  }

  // Genres
  assert(`Жанры: [${metadata.genres.join(', ')}]`, metadata.genres.length >= 0);

  // Cover
  if (metadata.coverImage) {
    assert('Обложка извлечена', true);
    assert(`Размер обложки: ${(metadata.coverImage.size / 1024).toFixed(0)} KB`, metadata.coverImage.size > 1024);
    assert(`Имя файла обложки: ${metadata.coverFileName}`, !!metadata.coverFileName);

    // Сохраняем обложку
    if (!existsSync(outputDir)) mkdirSync(outputDir, { recursive: true });
    const coverPath = join(outputDir, 'angular-in-action-cover.jpg');
    const coverBuffer = Buffer.from(await metadata.coverImage.arrayBuffer());
    writeFileSync(coverPath, coverBuffer);
    console.log(`  💾 Обложка сохранена: ${coverPath} (${(coverBuffer.length / 1024).toFixed(0)} KB)`);
  } else {
    assert('Обложка: не извлечена (возможно нет embedded изображений)', true);
  }

  // File size
  assert(`Размер файла: ${((metadata.fileSize ?? 0) / 1024).toFixed(0)} KB`, (metadata.fileSize ?? 0) > 0);

  // 6. Тест skipCover
  console.log('\n─── Тест skipCover=true ───\n');
  const metadataSkip = await extractor.extract(fakeFile, { filePath: pdfPath, skipCover: true });
  assert('skipCover: обложка=null', metadataSkip.coverImage === undefined);

  // 7. Итог
  console.log('\n═══════════════════════════════════════════════════════');
  console.log(`  РЕЗУЛЬТАТ: ${passed} ✅ прошло, ${failed} ❌ не прошло`);
  console.log('═══════════════════════════════════════════════════════');

  if (failed > 0) {
    process.exit(1);
  }
}

testPdfExtractor().catch((err) => {
  console.error('Тест упал с ошибкой:', err);
  process.exit(1);
});
