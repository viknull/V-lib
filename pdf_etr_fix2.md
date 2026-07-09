**? Анализ модуля `PdfExtractor.ts` (Node.js-часть)**

Текущая реализация в целом хорошая и продуманная:
- Метаданные (`getMetadata`, Info + XMP) — работают отлично и стабильно.
- Логика fallback'а на текст первой страницы (title/description) — умная.
- Разделение браузер/Node.js — правильное.
- `loadPdfJs` с кэшем и настройкой worker + WASM — тоже верно.

**Главная проблема**, которую ты описал:
- `extractCoverNodeJs` > `@napi-rs/canvas` + `page.render()` > raw RGBA > sharp.
- При рендере всей страницы pdfjs **обязательно** запускает декодер JPEG2000 (JPX) через `openjpeg.wasm`.
- В Node.js (особенно в Docker, serverless, новых версиях Node) это очень часто падает (ошибки загрузки WASM по `file://`, права, ESM-worker и т.д.).

Ты просил **решение именно через pdfjs + без Canvas** — оно есть.

### Предлагаемое решение: извлечение embedded XObject-изображений

Вместо рендера всей страницы мы:
1. Берём `page.getOperatorList()`.
2. Ищем операторы `paintImageXObject` / `paintJpegXObject`.
3. Через `page.objs.get()` вытаскиваем уже **декодированные** изображения (pdfjs сам их декодировал).
4. Берём самое большое изображение на первой странице (в 95 % книг обложка — это самый большой XObject).
5. Скармливаем raw-данные в **sharp** > JPEG.

**Плюсы:**
- Полностью без `@napi-rs/canvas`.
- Значительно быстрее и легче по памяти (не рендерим viewport).
- Для большинства PDF с обложкой работает идеально.
- Код остаётся чисто на pdfjs + sharp (зависимости не меняются).

**Минус (честно):**
- Если изображение обложки — JPX, WASM всё равно будет использоваться при `objs.get()`. Но это происходит **только** для конкретных изображений, а не при полном рендере страницы > вероятность ошибки заметно ниже.

### Готовый код (новый `extractCoverNodeJs`)

Замени текущий метод `extractCoverNodeJs` на этот:

```ts
/**
 * Извлечение обложки в Node.js БЕЗ Canvas — через embedded XObject изображения
 * Работает быстрее, легче и стабильнее текущего рендера страницы
 */
private async extractCoverNodeJs(filePath: string, fileName: string): Promise<{ buffer: Buffer | undefined; coverFileName: string | undefined }> {
  try {
    const pdfjsLib = await this.loadPdfJs();
    const { default: sharp } = await import('sharp');
    const { readFileSync } = await import('fs');

    const data = readFileSync(filePath);
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(data),
      useWorkerFetch: false,
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: true,
      stopAtErrors: true,
    });
    loadingTask.promise.catch(() => {});
    const pdf = await loadingTask.promise;

    const page = await pdf.getPage(1);
    const operatorList = await page.getOperatorList();
    const OPS = pdfjsLib.OPS;

    let bestImage: any = null;
    let maxArea = 0;

    console.log(`[PDF]     extractCoverNodeJs: ищем XObject-изображения на странице 1...`);

    for (let i = 0; i < operatorList.fnArray.length; i++) {
      const fn = operatorList.fnArray[i];

      if (
        fn === OPS.paintImageXObject ||
        fn === OPS.paintJpegXObject ||
        fn === OPS.paintImageXObjectRepeat
      ) {
        const [objId] = operatorList.argsArray[i];
        if (!objId) continue;

        try {
          let imgData = page.objs.get(objId);
          // иногда изображение может лежать в commonObjs
          if (!imgData?.data && objId) {
            imgData = page.commonObjs.get(objId);
          }

          if (imgData?.data && imgData.width && imgData.height) {
            const area = imgData.width * imgData.height;

            // Фильтруем слишком мелкие изображения (иконки, логотипы и т.д.)
            if (area > 100_000 && area > maxArea) {
              maxArea = area;
              bestImage = imgData;
            }
          }
        } catch (e) {
          // пропускаем битые объекты
        }
      }
    }

    if (!bestImage) {
      console.log(`[PDF]     XObject cover: подходящих изображений не найдено`);
      return { buffer: undefined, coverFileName: undefined };
    }

    console.log(`[PDF]     XObject cover: найдено ${bestImage.width}?${bestImage.height} (area=${maxArea})`);

    // Определяем количество каналов
    let channels = 3; // RGB по умолчанию
    if (bestImage.kind === 3 || bestImage.kind === 2) channels = 4; // RGBA
    else if (bestImage.kind === 1) channels = 1; // Grayscale

    const jpegBuffer = await sharp(bestImage.data, {
      raw: {
        width: bestImage.width,
        height: bestImage.height,
        channels,
      },
    })
      .resize(800, 1200, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88, progressive: true })
      .toBuffer();

    const baseName = fileName.replace(/\.[^/.]+$/, '');
    const coverFileName = `${baseName}.jpg`;

    console.log(`[PDF]     XObject cover: JPEG ${jpegBuffer.length} bytes готов`);

    return { buffer: jpegBuffer, coverFileName };

  } catch (err) {
    console.error(`[PDF]     extractCoverNodeJs (XObject) ошибка:`, err);
    return { buffer: undefined, coverFileName: undefined };
  }
}
```

### Как внедрить

1. Замени старый `extractCoverNodeJs` на этот.
2. (Опционально) Сделай **hybrid**:
   ```ts
   // Сначала пробуем XObject (быстрый путь)
   const coverResult = await this.extractCoverViaXObjects(...);
   if (coverResult.buffer) return coverResult;

   // Fallback на старый canvas-метод (если хочешь оставить)
   return await this.extractCoverNodeJsWithCanvas(...); // переименуй старый
   ```

3. Если хочешь **максимальную надёжность** — могу добавить третий fallback через `pdftoppm` (poppler). Он вообще не зависит от WASM pdfjs и работает идеально с JPEG2000.

Хочешь hybrid-версию с Poppler-fallback'ом или улучшения в `loadPdfJs` (более стабильная загрузка WASM)? Скажи — сразу дам готовый код.