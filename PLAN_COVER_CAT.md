# План реализации загрузки обложек для CatalogDB

**Дата:** 1 апреля 2026 г.  
**Статус:** Черновик

---

## Резюме

Текущая реализация `CatalogDbImporter.getCover()` использует простой подход: поиск файла обложки по имени в директории `covers_path`. Этот план описывает расширение функциональности для поддержки:

1. **Архивов обложек** (`.zip`/`.7z`) — аналогично INPX
2. **Кэширования в памяти** — как в `coverCache.ts`
3. **Централизованного API** — через `/api/covers/[hash]`
4. **Пути из метаданных** — поле `coverPath` из БД catalog.db

---

## 1. Анализ текущей реализации

### 1.1. FileSystem (референс)

**Файл:** `src/services/importers/filesystemImporter.ts`

```typescript
async getCover(config: SourceConfig, book: ImportedBook): Promise<Buffer | null> {
  if (book.coverData) return book.coverData;

  const c = config as FilesystemSourceConfig;
  if (c.covers_path) {
    const name = basename(book.filePath, extname(book.filePath));
    for (const ext of ['jpg', 'jpeg', 'png', 'webp']) {
      const coverPath = join(c.covers_path, `${name}.${ext}`);
      if (existsSync(coverPath)) {
        return readFileSync(coverPath);
      }
    }
  }
  return null;
}
```

**Принцип работы:**
- Обложки хранятся как отдельные файлы в директории `covers_path`
- Имя файла = базовое имя книги (без расширения)
- Поддерживаются форматы: jpg, jpeg, png, webp

---

### 1.2. INPX (референс)

**Файл:** `src/services/importers/inpxImporter.ts` + `src/services/inpxCoverService.ts`

```typescript
async getCover(config: SourceConfig, book: ImportedBook): Promise<Buffer | null> {
  const c = config as InpxSourceConfig;
  if (!c.covers_archive) return null;

  const libId = book.sourceMetadata?.libId;
  // Поиск в ZIP-архиве covers.zip по libId
  // ...
}
```

**Принцип работы:**
- Обложки хранятся в **одном архиве** `covers.zip` (или `covers.7z`)
- Имя записи в архиве = `{libId}.jpg`
- Используется `@zip.js/zip.js` для чтения без распаковки

**API для отдачи:** `src/app/api/covers/[hash]/route.ts`
- Использует `readCoverFromArchive()` из `inpxCoverService.ts`
- Кэширует JXL-обложки в памяти через `coverCache.ts`
- Конвертирует JXL → JPEG при необходимости

---

### 1.3. CatalogDB (текущая)

**Файл:** `src/services/importers/catalogDbImporter.ts`

```typescript
async getCover(config: SourceConfig, book: ImportedBook): Promise<Buffer | null> {
  const c = config as CatalogDbSourceConfig;
  if (!c.covers_path) return null;

  // 1. Попытка по coverPath из метаданных
  if (book.coverPath) {
    const coverFile = join(c.covers_path, book.coverPath);
    if (existsSync(coverFile)) {
      return readFileSync(coverFile);
    }
  }

  // 2. Попытка по catalog ID
  const catalogId = book.sourceMetadata?.catalogId;
  if (catalogId) {
    for (const ext of ['jpg', 'jpeg', 'png']) {
      const coverPath = join(c.covers_path, `${catalogId}.${ext}`);
      if (existsSync(coverPath)) {
        return readFileSync(coverPath);
      }
    }
  }

  return null;
}
```

**Проблемы:**
- ❌ Нет поддержки архивов (`.zip`/`.7z`)
- ❌ Нет кэширования в памяти
- ❌ Нет интеграции с `/api/covers/[hash]`
- ❌ `coverPath` из БД может содержать подпуть (напр. `subdir/12345.jpg`)

---

## 2. Цели реализации

### 2.1. Функциональные требования

1. **Поддержка архивов:**
   - Чтение обложек из `{covers_path}/covers.zip` (или `.7z`)
   - Имя записи: `{catalogId}.jpg` (или `{catalogId}/{ext}`)

2. **Поддержка отдельных файлов:**
   - Сохранение текущей логики с `coverPath`
   - Поддержка подпутей: `subdir/12345.jpg`

3. **Кэширование:**
   - LRU-кэш в памяти (как `coverCache.ts`)
   - Deduplication in-flight запросов

4. **Интеграция с API:**
   - Маршрут `/api/covers/[hash]` должен работать с CatalogDB
   - Хэш = `catalog_{catalogId}` или MD5 от файла

### 2.2. Нефункциональные требования

- **Производительность:** < 50ms на получение обложки (с кэшем)
- **Память:** ≤ 100MB на кэш обложек (настраиваемо)
- **Совместимость:** Не ломать существующие источники

---

## 3. Архитектура решения

### 3.1. Компоненты

```
src/services/
├── catalogDbCoverService.ts    # Новый: чтение обложек CatalogDB
├── importers/
│   └── catalogDbImporter.ts    # Изменения: getCover()
├── libs/
│   └── coverCache.ts           # Без изменений (универсальный)
└── app/api/covers/[hash]/
    └── route.ts                # Изменения: поддержка CatalogDB
```

### 3.2. Схема путей

```
CatalogDB Source Config:
{
  db_path: "/path/to/catalog.db",
  books_path: "/path/to/books/",
  covers_path: "/path/to/covers/"  # ← может содержать:
                                    #   - отдельные файлы: 12345.jpg
                                    #   - подпапки: subdir/12345.jpg
                                    #   - архив: covers.zip
}

Структура covers_path:
/path/to/covers/
├── covers.zip              # Архив обложек (новый вариант)
│   ├── 1.jpg
│   ├── 2.jpg
│   └── ...
├── covers.7z               # Альтернативный архив
├── 1.jpg                   # Отдельные файлы (старый вариант)
├── 2.jpg
└── subdir/
    ├── 123.jpg
    └── 456.jpg
```

---

## 4. План реализации

### Этап 1: Создание `catalogDbCoverService.ts`

**Файл:** `src/services/catalogDbCoverService.ts`

```typescript
import { access } from 'fs/promises';
import { join } from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const TAG = '[catalogDbCover]';

/**
 * Reads a cover image from CatalogDB covers archive or directory.
 *
 * Priority:
 * 1. ZIP archive: {coversPath}/covers.zip → entry "{catalogId}.jpg"
 * 2. 7z archive: {coversPath}/covers.7z → entry "{catalogId}.jpg"
 * 3. Direct file: {coversPath}/{coverPath} (from metadata)
 * 4. Direct file by ID: {coversPath}/{catalogId}.{ext}
 *
 * @param coversPath - Base path for covers (from config)
 * @param catalogId - Book ID in CatalogDB
 * @param coverPath - Optional path from book.coverPath metadata
 * @returns Raw image buffer (JPEG/PNG), or null if not found
 */
export async function readCover(
  coversPath: string,
  catalogId: number,
  coverPath?: string,
): Promise<Buffer | null> {
  // 1. Try ZIP archive
  const zipPath = join(coversPath, 'covers.zip');
  if (await pathExists(zipPath)) {
    const result = await readFromZip(zipPath, `${catalogId}`);
    if (result) {
      console.log(`${TAG} found in ZIP: ${catalogId}`);
      return result;
    }
  }

  // 2. Try 7z archive
  const sevenZPath = join(coversPath, 'covers.7z');
  if (await pathExists(sevenZPath)) {
    const result = await readFrom7z(sevenZPath, `${catalogId}.jpg`);
    if (result) {
      console.log(`${TAG} found in 7z: ${catalogId}`);
      return result;
    }
  }

  // 3. Try direct coverPath from metadata (may include subdirs)
  if (coverPath) {
    const fullPath = join(coversPath, coverPath);
    if (await pathExists(fullPath)) {
      console.log(`${TAG} found by coverPath: ${coverPath}`);
      const { readFile } = await import('fs/promises');
      return await readFile(fullPath);
    }
  }

  // 4. Try direct file by ID: {catalogId}.{ext}
  for (const ext of ['jpg', 'jpeg', 'png', 'webp']) {
    const directPath = join(coversPath, `${catalogId}.${ext}`);
    if (await pathExists(directPath)) {
      console.log(`${TAG} found direct: ${catalogId}.${ext}`);
      const { readFile } = await import('fs/promises');
      return await readFile(directPath);
    }
  }

  console.log(`${TAG} not found: catalogId=${catalogId}, coverPath=${coverPath}`);
  return null;
}

// ─── Internal readers ─────────────────────────────────────────────────────────

async function readFromZip(zipPath: string, entryName: string): Promise<Buffer | null> {
  try {
    const { ZipReader, BlobReader, Uint8ArrayWriter } = await import('@zip.js/zip.js');
    const { readFile } = await import('fs/promises');

    const zipData = await readFile(zipPath);
    const blob = new Blob([zipData]);
    const reader = new ZipReader(new BlobReader(blob));
    const entries = await reader.getEntries();

    // Try with and without extension
    for (const name of [`${entryName}.jpg`, `${entryName}.jpeg`, `${entryName}.png`, entryName]) {
      const entry = entries.find(e => e.filename === name && !e.directory);
      if (entry && 'getData' in entry) {
        const writer = new Uint8ArrayWriter();
        const data = await (entry as any).getData(writer);
        await reader.close();
        return Buffer.from(data);
      }
    }

    await reader.close();
  } catch (err) {
    console.warn(`${TAG} ZIP read error:`, err);
  }
  return null;
}

async function readFrom7z(archivePath: string, entryName: string): Promise<Buffer | null> {
  try {
    const { path7za } = await import('7zip-bin');
    const { stdout } = await execFileAsync(path7za, ['e', archivePath, entryName, '-so'], {
      maxBuffer: 32 * 1024 * 1024,
      encoding: 'buffer',
    });
    return stdout as unknown as Buffer;
  } catch (err) {
    console.warn(`${TAG} 7z read error:`, err);
    return null;
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function pathExists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}
```

---

### Этап 2: Обновление `CatalogDbImporter.getCover()`

**Файл:** `src/services/importers/catalogDbImporter.ts`

**Изменения:**

```typescript
import { readCover } from '@/services/catalogDbCoverService';
import { cacheGet, cacheSet, withDedup } from '@/libs/coverCache';

// ...

async getCover(config: SourceConfig, book: ImportedBook): Promise<Buffer | null> {
  const c = config as CatalogDbSourceConfig;
  if (!c.covers_path) return null;

  const catalogId = book.sourceMetadata?.catalogId;
  if (!catalogId) return null;

  // Memory cache key
  const cacheKey = `catalog_${catalogId}`;

  // Check memory cache
  const cached = cacheGet(cacheKey);
  if (cached) {
    console.log('[CatalogDbCover] cache hit:', cacheKey);
    return cached;
  }

  // Read from archive/directory with deduplication
  const coverBuffer = await withDedup(cacheKey, async () => {
    return readCover(c.covers_path!, catalogId, book.coverPath);
  });

  // Store in cache
  if (coverBuffer) {
    cacheSet(cacheKey, coverBuffer);
  }

  return coverBuffer;
}
```

---

### Этап 3: Обновление API `/api/covers/[hash]/route.ts`

**Файл:** `src/app/api/covers/[hash]/route.ts`

**Добавить поддержку CatalogDB:**

```typescript
// После существующей логики INPX:

// 2.5. Try CatalogDB cover
const catalogMeta = getCatalogDbMeta(bookId);
if (catalogMeta) {
  const { catalogId, config } = catalogMeta;
  const coversPath = config.covers_path ?? join(process.cwd(), 'data', 'catalog-covers');
  console.log(`${TAG} [${hash}] CatalogDB lookup: coversPath="${coversPath}" catalogId="${catalogId}" — ${ms()}`);

  const coverBuffer = await withDedup(hash, () =>
    readCover(coversPath, catalogId)
  );

  if (coverBuffer) {
    cacheSet(hash, coverBuffer);
    console.log(`${TAG} [${hash}] CatalogDB cover loaded (${coverBuffer.length} bytes) — ${ms()}`);
    return serveJxl(request, coverBuffer, hash, ms);
  }
}

// ─── DB lookup for CatalogDB ────────────────────────────────────────────────

interface CatalogDbMeta {
  catalogId: number;
  config: CatalogDbSourceConfig;
}

function getCatalogDbMeta(bookId: number): CatalogDbMeta | null {
  try {
    const db = getDb();
    const row = db.prepare(
      `SELECT bsc.catalog_id, s.config
       FROM book_source_catalog bsc
       JOIN sources s ON s.id = bsc.source_id
       WHERE bsc.book_id = ?
       LIMIT 1`
    ).get(bookId) as { catalog_id: number; config: string } | undefined;

    if (!row) {
      console.log(`${TAG} getCatalogDbMeta(${bookId}): no row in book_source_catalog`);
      return null;
    }

    const config = JSON.parse(row.config) as CatalogDbSourceConfig;
    return { catalogId: row.catalog_id, config };
  } catch (err) {
    console.error(`${TAG} getCatalogDbMeta(${bookId}) error:`, err);
    return null;
  }
}
```

---

### Этап 4: Обновление типов

**Файл:** `src/types/library.ts`

**Добавить поле в `CatalogDbSourceConfig`:**

```typescript
export interface CatalogDbSourceConfig {
  db_path: string;
  books_path: string;
  covers_path?: string;           // Путь к директории/архиву обложек
  covers_archive?: string;        // Устарело, использовать covers_path
}
```

---

### Этап 5: Тестирование

#### 5.1. Сценарии тестирования

**Сценарий A: Обложки в ZIP-архиве**
```bash
# Подготовка
mkdir -p /tmp/catalog-test/covers
cd /tmp/catalog-test/covers
zip covers.zip 1.jpg 2.jpg 3.jpg

# Конфиг источника
{
  "db_path": "/path/to/catalog.db",
  "books_path": "/path/to/books",
  "covers_path": "/tmp/catalog-test/covers"
}

# Проверка
curl http://localhost:3000/api/covers/catalog_1
# Ожидаемый результат: JPEG изображение
```

**Сценарий B: Обложки отдельными файлами**
```bash
# Подготовка
mkdir -p /tmp/catalog-test/covers
cp /path/to/covers/1.jpg /tmp/catalog-test/covers/
cp /path/to/covers/2.jpg /tmp/catalog-test/covers/

# Проверка
curl http://localhost:3000/api/covers/catalog_1
```

**Сценарий C: Обложки с coverPath из БД**
```sql
-- В catalog.db:
UPDATE books SET cover = 'subdir/12345.jpg' WHERE id = 1;
```

**Сценарий D: Кэширование**
```bash
# Первый запрос (медленно, чтение из архива)
time curl http://localhost:3000/api/covers/catalog_1 > /dev/null

# Второй запрос (быстро, из кэша)
time curl http://localhost:3000/api/covers/catalog_1 > /dev/null
```

#### 5.2. Юнит-тесты

**Файл:** `src/services/__tests__/catalogDbCoverService.test.ts`

```typescript
import { describe, it, expect } from '@jest/globals';
import { readCover } from '../catalogDbCoverService';

describe('catalogDbCoverService', () => {
  it('should read cover from ZIP archive', async () => {
    const buffer = await readCover('/path/to/covers', 1);
    expect(buffer).not.toBeNull();
    expect(buffer!.length).toBeGreaterThan(0);
  });

  it('should read cover from direct file', async () => {
    const buffer = await readCover('/path/to/covers', 1, 'subdir/1.jpg');
    expect(buffer).not.toBeNull();
  });

  it('should return null if not found', async () => {
    const buffer = await readCover('/path/to/empty', 999);
    expect(buffer).toBeNull();
  });
});
```

---

## 6. Миграция существующих данных

### 6.1. Скрипт создания архива

**Файл:** `scripts/create-catalog-covers-archive.ts`

```typescript
#!/usr/bin/env ts-node
/**
 * Creates covers.zip from individual cover files for CatalogDB.
 *
 * Usage:
 *   pnpm ts-node scripts/create-catalog-covers-archive.ts \
 *     --input /path/to/covers \
 *     --output /path/to/covers.zip
 */

import { readdirSync, createWriteStream } from 'fs';
import { join } from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { createWriteStream: createZipWriteStream } = require('archiver');

async function main() {
  const args = process.argv.slice(2);
  const inputIdx = args.indexOf('--input');
  const outputIdx = args.indexOf('--output');

  if (inputIdx === -1 || outputIdx === -1) {
    console.error('Usage: create-catalog-covers-archive.ts --input <dir> --output <zip>');
    process.exit(1);
  }

  const inputDir = args[inputIdx + 1];
  const outputPath = args[outputIdx + 1];

  console.log(`Creating archive from ${inputDir} → ${outputPath}`);

  const output = createWriteStream(outputPath);
  const archive = createZipWriteStream('zip');
  archive.pipe(output);

  const files = readdirSync(inputDir);
  let count = 0;

  for (const file of files) {
    if (!/\.(jpg|jpeg|png|webp)$/i.test(file)) continue;

    const numericId = file.replace(/\.(jpg|jpeg|png|webp)$/i, '');
    if (!/^\d+$/.test(numericId)) continue;

    const filePath = join(inputDir, file);
    archive.file(filePath, { name: `${numericId}.jpg` });
    count++;
    console.log(`Added: ${file} → ${numericId}.jpg`);
  }

  await archive.finalize();
  console.log(`Done: ${count} covers archived to ${outputPath}`);
}

main().catch(console.error);
```

### 6.2. Инструкция по миграции

```bash
# 1. Создать архив из существующих файлов
pnpm ts-node scripts/create-catalog-covers-archive.ts \
  --input /path/to/old-covers \
  --output /path/to/covers.zip

# 2. Обновить конфигурацию источника
#    В UI или через API установить:
#    "covers_path": "/path/to/covers"  # директория с covers.zip

# 3. Проверить работу
curl http://localhost:3000/api/covers/catalog_1

# 4. (Опционально) Удалить старые файлы
#    rm -rf /path/to/old-covers/*.jpg
```

---

## 7. Оценка сложности

| Этап | Сложность | Время | Зависимости |
|------|-----------|-------|-------------|
| 1. catalogDbCoverService.ts | Низкая | 2-3 часа | @zip.js/zip.js, 7zip-bin |
| 2. Обновление CatalogDbImporter | Низкая | 1-2 часа | coverCache.ts |
| 3. Обновление API route | Средняя | 3-4 часа | Существующая логика INPX |
| 4. Обновление типов | Низкая | 30 мин | - |
| 5. Тестирование | Средняя | 4-6 часов | - |
| 6. Скрипт миграции | Низкая | 2-3 часа | archiver (dev dependency) |

**Итого:** 12-18 часов (~2 рабочих дня)

---

## 8. Риски

| Риск | Вероятность | Влияние | Митигация |
|------|-------------|---------|-----------|
| Конфликты с INPX логикой | Низкая | Среднее | Четкое разделение по типам источников |
| Проблемы с кодировкой имен в ZIP | Средняя | Низкое | Тестирование на кириллических именах |
| Переполнение памяти при кэше | Низкая | Среднее | LRU eviction, лимит 100MB |
| 7z не установлен | Средняя | Низкое | Fallback на ZIP/файлы |

---

## 9. Чеклист готовности

- [ ] `catalogDbCoverService.ts` создан
- [ ] `CatalogDbImporter.getCover()` обновлён
- [ ] `/api/covers/[hash]/route.ts` поддерживает CatalogDB
- [ ] Типы обновлены
- [ ] Юнит-тесты написаны
- [ ] Интеграционные тесты пройдены
- [ ] Скрипт миграции готов
- [ ] Документация обновлена

---

## Приложения

### A. Сравнение подходов источников

| Источник | Хранение обложек | Путь | Кэш | API |
|----------|------------------|------|-----|-----|
| **FileSystem** | Отдельные файлы | `covers_path/{name}.{ext}` | Нет | Нет |
| **INPX** | Архив `covers.zip` | `covers_path/{folder}.zip` → `{filename}` | Да (JXL) | Да |
| **Flibusta** | Отдельные файлы | `covers_path/{flibId}.{ext}` | Нет | Нет |
| **LibGen** | Отдельные файлы | `covers_path/{md5}.{ext}` | Нет | Нет |
| **CatalogDB** (новый) | Архив + файлы | `covers_path/covers.zip` → `{catalogId}.jpg` | Да | Да |

### B. Примеры конфигурации

**Вариант 1: Архив (рекомендуется)**
```json
{
  "type": "catalog_db",
  "name": "CatalogDB Main",
  "config": {
    "db_path": "/data/catalog.db",
    "books_path": "/data/books",
    "covers_path": "/data/covers"
  }
}
```
Структура `/data/covers/`:
```
covers/
├── covers.zip    # Основной архив
└── covers.7z     # Резервный
```

**Вариант 2: Отдельные файлы (legacy)**
```json
{
  "type": "catalog_db",
  "name": "CatalogDB Legacy",
  "config": {
    "db_path": "/data/catalog.db",
    "books_path": "/data/books",
    "covers_path": "/data/covers-flat"
  }
}
```
Структура `/data/covers-flat/`:
```
covers-flat/
├── 1.jpg
├── 2.jpg
├── subdir/
│   ├── 123.jpg
│   └── 456.jpg
```

---

**Конец документа**
