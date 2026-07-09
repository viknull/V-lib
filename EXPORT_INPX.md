# INPX Export — план реализации

## Выходная структура

```
<outputDir>/
├── export.inpx                    # ZIP: .inp файлы (индекс для INPX-читалок)
├── v-000000-001000.7z             # книги, PPMd, per-file blocks
├── v-001000-002000.7z
├── ...
├── covers/
│   ├── v-000000-001000.zip        # JXL обложки, entry name = libId (без расширения)
│   ├── v-001000-002000.zip
│   └── ...
└── etc/
    └── annotations.7z             # 7z-архив; внутри файлы с именами v-000000-001000.7z
                                   # (расширение .7z — для совместимости с парсером,
                                   #  контент — XML)
```

---

## Новые файлы

```
scripts/export-inpx.ts                     # CLI-скрипт
src/services/exporters/inpxExporter.ts     # ядро экспорта
```

Новых зависимостей не нужно — используются `7zip-bin`, `@zip.js/zip.js`, `sharp`, `better-sqlite3` (все уже есть).

---

## Именование групп

Книги нумеруются последовательно в порядке `ORDER BY b.id`. Каждые `batchSize` (default 1000) книг образуют группу.

```typescript
function groupName(groupIndex: number, batchSize: number): string {
  const start = groupIndex * batchSize;
  const end   = start + batchSize;
  const pad   = (n: number) => String(n).padStart(6, '0');
  return `v-${pad(start)}-${pad(end)}`;   // "v-000000-001000"
}
```

Имя группы используется везде: для архива книг, ZIP обложек и XML аннотаций.

---

## LibId

- `String(books.id)`.

---

## Имена файлов в архивах книг

```
{libId}.{format}    // например: "125784.fb2", "312021.epub"
```

---

## Обложки

Физический файл: `data/covers/{books.id}.jpg` (существует, если `books.cover_path IS NOT NULL`).

Процесс:
1. Читаем `data/covers/{books.id}.jpg`
2. Конвертируем в JXL через `sharp`:
   ```typescript
   sharp(input)
     .resize({ width: 800, withoutEnlargement: true })
     .toFormat('jxl', { quality: 85, effort: 7 })
     .toBuffer()
   ```
3. Добавляем в ZIP `covers/v-XXXXXX-YYYYYY.zip` с именем записи = `libId` (без расширения).

ZIP создаётся через `@zip.js/zip.js` (уже используется в проекте).

---

## Аннотации

### Формат XML

Один XML-файл на группу. Структура совместима с парсером `parseAnnotationsXml` в `inpxImporter.ts`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<annotations>
<file name="125784.fb2">
  <p>Первый абзац описания.</p>
  <p>Второй абзац.</p>
</file>
<file name="312021.epub">
  <p>Описание книги.</p>
</file>
</annotations>
```

- `name` = `{libId}.{format}`
- Описание из `books.description` разбивается по `\n` на `<p>`-теги
- Спецсимволы XML экранируются: `&`, `<`, `>`, `"`, `'`

### Структура `annotations.7z`

```
annotations.7z
├── v-000000-001000.7z   # XML-контент (расширение .7z — так ожидает парсер)
├── v-001000-002000.7z
└── ...
```

Парсер в `inpxImporter.ts:64` делает `file.replace(/\.(7z|zip)$/i, '')` чтобы получить ключ папки, поэтому расширение `.7z` обязательно.

Создание через `7zip-bin`:
```bash
7za a -t7z -mx=9 -m0=PPMd -ms=1f annotations.7z etc/
```

---

## Архивы книг — формат 7z

**Метод сжатия:** PPMd  
**Уровень:** максимальный (9)  
**Блоки:** per-file (не solid — каждый файл в своём блоке, для произвольного доступа)

```typescript
execFileSync(path7za, [
  'a',
  '-t7z',
  '-m0=PPMd',      // метод PPMd
  '-mx=9',         // максимальный уровень
  '-ms=1f',        // solid block = 1 file (блок на файл)
  archivePath,
  ...filePaths,
]);
```

---

## Запрос к БД

```sql
SELECT
  b.id,
  b.title,
  b.year,
  b.description,
  b.cover_path,
  b.rating,
  el.code                                                     AS language,
  GROUP_CONCAT(ea.name || '@@' || ba.position, '||'
               ORDER BY ba.position)                         AS authors_raw,
  GROUP_CONCAT(DISTINCT eg.fb2_code)                         AS genre_codes,
  es.name                                                     AS series_name,
  bs.series_index,
  bf.format,
  bf.file_path,
  bf.file_size,
  bsi.lib_id,
  bsi.folder,
  bsi.filename,
  bsi.inside_no,
  bsi.rate
FROM books b
LEFT JOIN enum_languages el    ON b.language_id = el.id
LEFT JOIN book_authors   ba    ON b.id = ba.book_id
LEFT JOIN enum_authors   ea    ON ba.author_id = ea.id
LEFT JOIN book_genres    bg    ON b.id = bg.book_id
LEFT JOIN enum_genres    eg    ON bg.genre_id = eg.id
          AND eg.fb2_code IS NOT NULL
LEFT JOIN book_series    bs    ON b.id = bs.book_id AND bs.position = 1
LEFT JOIN enum_series    es    ON bs.series_id = es.id
LEFT JOIN book_files     bf    ON b.id = bf.book_id AND bf.is_primary = 1
LEFT JOIN book_source_inpx bsi ON b.id = bsi.book_id
WHERE b.deleted_at IS NULL
  -- AND b.library_id = ?    (опционально)
GROUP BY b.id
ORDER BY b.id
```

Запрос выполняется итерируемо через `db.prepare(...).iterate()` — не грузит все строки в память.

---

## Форматирование авторов

`enum_authors.name` хранит полное имя как одну строку, склеенную при импорте:
```typescript
// inpxImporter.ts:199-202
[a.lastName, a.firstName, a.middleName].filter(Boolean).join(' ')
```

Обратное разбиение при экспорте (эвристика по пробелам):
```typescript
function splitAuthorName(name: string): [string, string, string] {
  const parts = name.trim().split(/\s+/);
  return [
    parts[0] ?? '',               // lastName
    parts[1] ?? '',               // firstName
    parts.slice(2).join(' '),     // middleName (может быть пустым)
  ];
}

// В INP: "Иванов,Иван,Петрович:Петров,Сергей,"
function formatAuthorsInp(names: string[]): string {
  return names
    .map(n => splitAuthorName(n).join(','))
    .join(':');
}
```

---

## Строка INP

```typescript
const SEP = '\x04';  // ASCII 0x04 — разделитель полей

function formatInpLine(book: ExportRow, insideNo: number, sourceLib: string): string {
  const fields = [
    formatAuthorsInp(book.authors),                           // 0
    (book.genre_codes ?? '').replace(/,/g, ':'),             // 1  GROUP_CONCAT даёт ',', нужно ':'
    book.title,                                               // 2
    book.series_name ?? '',                                   // 3
    String(Math.round(book.series_index ?? 0)),              // 4
    book.filename ?? book.libId,                             // 5  fileName без расширения
    String(book.file_size ?? 0),                             // 6
    book.libId,                                              // 7
    '0',                                                     // 8  isDeleted
    (book.format ?? 'fb2').toLowerCase(),                    // 9
    new Date().toISOString().slice(0, 10),                   // 10 date YYYY-MM-DD
    book.language ?? 'ru',                                   // 11
    String(book.rate ?? 0),                                  // 12
    '',                                                      // 13 keywords (пусто)
    String(book.year ?? ''),                                 // 14
    sourceLib,                                               // 15
    String(insideNo),                                        // 16
  ];
  return fields.join(SEP) + '\r\n';
}
```

Важно: жанры в SQL возвращает `GROUP_CONCAT` через запятую — нужно заменить на `:` перед записью.

---

## Получение файла книги (любой источник)

Каждый источник реализует `getFileContent(config, filePath): Promise<Buffer>`.
Конфиги источников хранятся в таблице `sources`. Для экспорта:

```typescript
async function resolveBookFile(bf: BookFileRow): Promise<Buffer | null> {
  const source = sourceService.getSource(bf.source_id);
  if (!source) return null;
  const importer = importerFactory.get(source.type); // 'inpx' | 'filesystem' | ...
  try {
    return await importer.getFileContent(source.config, bf.file_path);
  } catch {
    return null;  // пропустить, если файл недоступен
  }
}
```

---

## Сборка `.inpx`

`.inpx` — обычный ZIP с `.inp` файлами внутри (без вложенных папок):

```
export.inpx (ZIP)
├── collection.info    # "book-lib export\n{date}"
├── version.info       # "2.0"
├── v-000000-001000.inp
├── v-001000-002000.inp
└── ...
```

Создаётся через `@zip.js/zip.js` (`ZipWriter`). Сжатие: deflate, level 6.

---

## Интерфейс экспортёра

```typescript
// src/services/exporters/inpxExporter.ts

export interface ExportOptions {
  outputDir: string;
  libraryId?: number;          // фильтр по библиотеке
  batchSize?: number;          // книг на группу/архив, default 1000
  sourceLib?: string;          // поле sourceLib в INP, default 'book-lib'
  includeFiles?: boolean;      // копировать файлы книг, default true
  includeCovers?: boolean;     // конвертировать обложки, default true
  includeAnnotations?: boolean;// сохранять описания, default true
  onProgress?: (done: number, total: number, stage: string) => void;
}

export interface ExportResult {
  totalBooks: number;
  totalFiles: number;
  totalCovers: number;
  totalAnnotations: number;
  skippedFiles: number;        // книги без доступного файла
  outputDir: string;
  durationMs: number;
}

export class InpxExporter {
  async export(options: ExportOptions): Promise<ExportResult>;
}
```

---

## Алгоритм экспорта (пошагово)

```
1. Создать outputDir, outputDir/covers, outputDir/etc
2. Запросить COUNT(*) книг для progress-bar
3. Открыть итератор БД (db.prepare(...).iterate())
4. Буферизовать книги группами по batchSize:

   Для каждой группы [groupStart, groupStart+batchSize):
     a. groupName = "v-000000-001000"
     b. Записать строки INP в tmpDir/{groupName}.inp
     c. Если includeFiles:
          - Для каждой книги: resolveBookFile() → tmpFile
          - Упаковать в {outputDir}/{groupName}.7z
            (7za a -t7z -m0=PPMd -mx=9 -ms=1f)
          - Удалить tmpFile
     d. Если includeCovers:
          - Конвертировать data/covers/{id}.jpg → JXL (sharp)
          - Упаковать в {outputDir}/covers/{groupName}.zip
            (@zip.js/zip.js, entry name = libId)
     e. Если includeAnnotations:
          - Сформировать XML из books с description != null
          - Записать в tmpDir/etc/{groupName}.7z (файл = XML)

5. Упаковать все .inp из tmpDir в {outputDir}/export.inpx
   (ZIP через @zip.js/zip.js, deflate-6)
6. Упаковать tmpDir/etc/*.7z в {outputDir}/etc/annotations.7z
   (7za a -t7z -mx=9 -m0=PPMd -ms=1f)
7. Удалить tmpDir
8. Вернуть ExportResult
```

---

## CLI скрипт

```typescript
// scripts/export-inpx.ts
// Usage: npx tsx scripts/export-inpx.ts [options]
//   --output <dir>       куда писать (default: ./export)
//   --library <id>       фильтр по library_id
//   --batch-size <n>     книг на архив (default: 1000)
//   --source-lib <name>  поле sourceLib в INP (default: book-lib)
//   --no-files           не копировать файлы книг
//   --no-covers          не конвертировать обложки
//   --no-annotations     не генерировать аннотации
```

Добавить в `package.json`:
```json
"export:inpx": "tsx scripts/export-inpx.ts"
```

---

## Заметки по реализации

### GROUP_CONCAT и жанры
`GROUP_CONCAT(DISTINCT COALESCE(eg.fb2_code, eg.name))` возвращает строку через запятую.
При записи в INP поле 1 нужно заменить `,` → `:`.
Жанры без `fb2_code` (добавленные вручную) используют `eg.name` как есть.

### Производительность
- БД читать через `.iterate()` — не грузить миллион строк в память.
- Конвертацию JXL (`sharp`) запускать параллельно через `Promise.all` пачками по 20-50.
- Файлы книг из INPX-источников — синхронная 7z-распаковка (`execFileSync`), что является узким местом. При `includeFiles=true` на 1M книг это займёт значительное время.

### Обложки: путь к физическому файлу
```typescript
// books.cover_path = '/api/covers/12345' или NULL
// Физический файл: data/covers/{books.id}.jpg
const coverFile = join(getDataDir(), 'covers', `${book.id}.jpg`);
```

### Экранирование XML
```typescript
function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
```

### Коллизии libId
Если в БД есть книги из разных источников с одинаковым `lib_id` — при экспорте использовать `String(books.id)` как tiebreaker (в таком случае предпочтительно всегда использовать `books.id`). Решить при реализации.

---

## Решённые вопросы

1. **LibId**: Всегда `String(books.id)`.
2. **Разбиение имени автора**: Простая эвристика — первое слово = фамилия.
3. **Ключевые слова (поле 13)**: `GROUP_CONCAT` из `book_tags`.
4. **Дата в поле 10**: Дата экспорта (`new Date().toISOString().slice(0,10)`).
5. **Жанры без fb2_code**: Используются напрямую (`eg.name`).
