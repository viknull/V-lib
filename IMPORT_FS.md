# Оптимизация импорта FilesystemImporter

## Текущие узкие места

### 1. Двойное чтение файла — `md5File()` + экстрактор
`filesystemImporter.ts:95` — `md5File()` читает весь файл через `readFileSync` ради хэша.  
`filesystemImporter.ts:100` — тот же файл читается повторно для экстрактора.  
Итог: 2× IO + 2× RAM на каждый файл. Для 50 MB PDF — 100 MB RAM.

**Fix**: вычислять MD5 из буфера, который уже прочитан для экстрактора:
```ts
const fileBuffer = readFileSync(absFilePath);
const md5 = createHash('md5').update(fileBuffer).digest('hex');
// передать fileBuffer напрямую в экстрактор
```

### 2. FB2: загрузка всего файла ради первых ~5 KB метаданных
`Fb2Extractor.ts:91` — `file.arrayBuffer()` загружает весь FB2 (может быть 10–30 MB).  
Блок `<description>` всегда завершается до `<body>`, обычно в первых 20–64 KB.

**Fix**: читать чанками по 64 KB до `</description>`, парсить только заголовок:
```ts
async function readFb2Header(filePath: string): Promise<string> {
  const CHUNK = 64 * 1024;
  const fd = openSync(filePath, 'r');
  let buf = Buffer.alloc(CHUNK), content = '';
  let n: number;
  do {
    n = readSync(fd, buf, 0, CHUNK);
    content += buf.toString('utf8', 0, n);
    if (content.includes('</description>')) break;
  } while (n === CHUNK);
  closeSync(fd);
  return content + '</FictionBook>';
}
```
Экономия: ~98% IO на типичный FB2.  
**Компромисс**: обложка в FB2 хранится в конце файла (`<binary>`). Нужно либо отдельный проход, либо ленивое извлечение обложки.

### 3. Последовательная обработка — нет параллелизма
`filesystemImporter.ts:84` — файлы обрабатываются строго один за другим.

**Fix**: семафор на N=4 параллельных файла. Ожидаемый прирост: 4–6×.
```ts
// Простой семафор без доп. зависимостей
class Semaphore {
  private queue: (() => void)[] = [];
  constructor(private slots: number) {}
  async acquire() {
    if (this.slots > 0) { this.slots--; return; }
    await new Promise<void>(r => this.queue.push(r));
  }
  release() {
    const next = this.queue.shift();
    if (next) next(); else this.slots++;
  }
}
```

Или использовать `p-limit` (уже может быть транзитивной зависимостью).  
Генератор (`yield`) нужно адаптировать: собирать батч → обрабатывать параллельно → yield по одному.

### 4. PDF: парсинг текста первых страниц даже когда Title уже есть
`PdfExtractor.ts:40` — `extractFirstPageText(pdf, 2)` вызывается всегда, хотя нужен лишь как fallback для Title.

**Fix**: условный вызов:
```ts
const info = (await pdf.getMetadata()).info as Record<string, string>;
const firstPageText = info.Title ? '' : await this.extractFirstPageText(pdf, 2);
```
Убирает рендеринг 2 страниц для большинства PDF с корректными метаданными.

### 5. `statSync` дважды на один файл
`collectFiles` вызывает `statSync` (строка 24), затем `scan` снова вызывает его (строка 184).

**Fix**: `collectFiles` возвращает `{path, stat}[]`, `scan` переиспользует stat.

### 6. Динамический `import()` внутри цикла
`filesystemImporter.ts:104, 107` — `await import('@/services/extractors')` и `await import('@/services/inpx/genreMap')` вызываются на каждую итерацию.

**Fix**: вынести за пределы `for`:
```ts
const { extractMetadata } = await import('@/services/extractors');
const { mapGenres, getGenreGroup } = await import('@/services/inpx/genreMap');
for (const absFilePath of files) { ... }
```

---

## Приоритеты

| # | Оптимизация | Форматы | Выигрыш |
|---|---|---|---|
| 1 | Параллелизм (semaphore, N=4) | все | 4–6× сквозной |
| 2 | Единое чтение файла (MD5 из буфера) | все | 2× IO+RAM |
| 3 | FB2 partial read (только `<description>`) | FB2 | 10–50× на файл |
| 4 | PDF: skip `extractFirstPageText` если есть Title | PDF | 2–3× на файл |
| 5 | `statSync` кэш из `collectFiles` | все | незначительно |
| 6 | `import()` за пределы цикла | все | незначительно |

---

## Реализовано

### Все пункты плана выполнены (2026-04-08)

#### ✅ Единое чтение файла + MD5 из буфера
`scan()`: убраны `md5File()` и второй `readFileSync`. Один `readFileSync` → буфер передаётся и в `createHash().update()`, и в `new Blob()`.

#### ✅ `import()` за пределы цикла
`extractMetadata` и `mapGenres/getGenreGroup` вызываются один раз до `for`.

#### ✅ `statSync` кэш из `collectFiles`
`collectFiles` возвращает `FileEntry[]` (`{path, stat}`). В `scan` повторный `statSync` убран.

#### ✅ PDF: пропуск `extractFirstPageText` когда есть Title
`PdfExtractor.ts`: `const firstPageText = info.Title ? '' : await this.extractFirstPageText(pdf, 2)`

#### ✅ FB2 partial read
`Fb2Extractor.ts`:
- `readAsTextPartial()`: читает 64KB-чанками до `</description>`, закрывает XML — экономия ~98% IO для файлов > 256KB
- `detectFb2Encoding()`: вынесен общий метод определения кодировки
- `extractCoverOnly(file)`: публичный метод — полное чтение только для обложки

#### ✅ Параллелизм (concurrency = 4)
`Semaphore` (без зависимостей) + `Promise.all` по батчам 16 файлов. Yield в исходном порядке.

---

## Ранее реализовано

### PDF cover extraction + FB2 lazy cover в `getCover()` (2026-04-08)

`getCover()` в `filesystemImporter.ts` расширен: если PDF и обложка не найдена в `covers_path`, извлекает обложку из первой страницы без canvas:

1. `getOperatorList()` для страницы 1 — наполняет `page.objs`
2. Находит `paintImageXObject` операции, берёт наибольшее изображение
3. Конвертирует RGBA/RGB → JPEG через `sharp`
4. Сохраняет в `covers_path/{name}.jpg` (если настроен) или `data/covers/{md5}.jpg`

Ограничение: работает только если первая страница содержит embedded raster image. Vector/text обложки — `null`.

Порядок поиска обложки теперь:
```
book.coverData → covers_path/{name}.ext → data/covers/{md5}.jpg → PDF extract+save
```
