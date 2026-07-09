**Анализ типичного `PdfExtractor.ts` (на базе `pdfjs-dist`)**

Поскольку конкретный код модуля не прикреплён, я опишу **стандартную реализацию**, которую обычно используют в Node.js + TypeScript для извлечения метаданных и обложек. Почти все такие модули построены одинаково:

```ts
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.js'; // или 'pdfjs-dist'
import { CanvasFactory } from 'pdfjs-dist/legacy/build/pdf.js'; // часто
import { createCanvas } from 'canvas'; // < вот здесь Canvas

pdfjsLib.GlobalWorkerOptions.workerSrc = '.../pdf.worker.min.mjs';

export class PdfExtractor {
  async getMetadata(pdfBuffer: Uint8Array) {
    const doc = await pdfjsLib.getDocument({ data: pdfBuffer }).promise;
    return await doc.getMetadata(); // title, author, keywords, creationDate и т.д.
  }

  async getCover(pageNumber = 1, scale = 2) { // < здесь проблема
    const doc = await pdfjsLib.getDocument({ data: pdfBuffer }).promise;
    const page = await doc.getPage(pageNumber);
    const viewport = page.getViewport({ scale });

    const canvas = createCanvas(viewport.width, viewport.height);
    const context = canvas.getContext('2d');

    await page.render({
      canvasContext: context,
      viewport,
      // ...
    }).promise;

    return canvas.toBuffer('image/jpeg'); // или PNG
  }
}
```

**Что ломается именно у тебя:**
- При рендере страницы с JPEG2000 (`JPXDecode`) pdf.js (начиная с v4+) пытается использовать **WASM-версию OpenJPEG** (`openjpeg.wasm`).
- В Node.js WASM либо не находит файл (`wasmUrl` не настроен), либо падает в worker-е (`CompileError`, `JpxError: OpenJPEG failed to initialize` и т.п.).
- `useWasm` по умолчанию в Node = `false`, но в новых сборках/legacy-build или при явном `useWasm: true` он включается и ломается.

**Требование «без Canvas»** — абсолютно правильное. `node-canvas` — тяжёлая зависимость (нужен `cairo`, `pango` и т.д.), плохо работает в Docker/serverless, и мы можем обойтись полностью без него.

### Рекомендуемое решение (только pdfjs + sharp)

1. **Метаданные** — оставляем как есть (pdf.js здесь идеален и не требует Canvas/WASM).
2. **Обложки** — извлекаем **embedded-изображения** напрямую через `getOperatorList()` + `page.objs.get()`.  
   Это работает для большинства обложек (они почти всегда — один большой `paintImageXObject` или `paintJpegXObject` на первой странице).

```ts
// PdfExtractor.ts (улучшенная версия)
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.js';
import sharp from 'sharp';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Настраиваем worker один раз
pdfjsLib.GlobalWorkerOptions.workerSrc = path.join(
  __dirname,
  'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'
);

export class PdfExtractor {
  /**
   * Метаданные — без изменений
   */
  async getMetadata(pdfBuffer: Buffer | Uint8Array) {
    const loadingTask = pdfjsLib.getDocument({
      data: pdfBuffer,
      useSystemFonts: false,
      useWasm: false,           // < отключаем WASM навсегда
      disableFontFace: true,
    });
    const doc = await loadingTask.promise;
    const metadata = await doc.getMetadata();
    const info = await doc.getInfo(); // дополнительно
    await loadingTask.destroy();
    return { ...metadata, ...info };
  }

  /**
   * Извлечение обложки БЕЗ Canvas и без WASM
   * Возвращает Buffer (JPEG/PNG) или null, если на странице нет изображений
   */
  async getCover(
    pdfBuffer: Buffer | Uint8Array,
    pageNumber = 1,
    options: { format?: 'jpeg' | 'png'; quality?: number; width?: number } = {}
  ): Promise<Buffer | null> {
    const loadingTask = pdfjsLib.getDocument({
      data: pdfBuffer,
      useWasm: false,                    // < главное для JPEG2000
      isImageDecoderSupported: false,    // дополнительная защита
      cMapUrl: path.join(__dirname, 'node_modules/pdfjs-dist/cmaps/'),
      cMapPacked: true,
    });

    const doc = await loadingTask.promise;
    const page = await doc.getPage(pageNumber);

    // Получаем список операторов страницы
    const opList = await page.getOperatorList();

    // Ищем все paintImageXObject / paintJpegXObject
    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      if (
        fn === pdfjsLib.OPS.paintImageXObject ||
        fn === pdfjsLib.OPS.paintJpegXObject
      ) {
        const imgName = opList.argsArray[i][0] as string;

        // Получаем уже декодированное изображение (pdf.js сам разбирает JPX > RGBA)
        const img = await page.objs.get(imgName) as any;

        if (!img || !img.width || !img.height || !img.data) continue;

        const { width, height, data, kind } = img;

        // kind обычно 0 = RGBA, 1 = RGB, 2 = Grayscale и т.д.
        let channels = 4;
        if (kind === 1) channels = 3;           // RGB
        else if (kind === 2) channels = 1;      // Gray

        // Sharp умеет принимать raw RGBA/RGB/Gray
        let image = sharp(Buffer.from(data), {
          raw: { width, height, channels },
        });

        if (options.width) {
          image = image.resize(options.width, null, { fit: 'inside' });
        }

        const buffer =
          options.format === 'png'
            ? await image.png().toBuffer()
            : await image
                .jpeg({ quality: options.quality ?? 85 })
                .toBuffer();

        await loadingTask.destroy();
        return buffer;
      }
    }

    await loadingTask.destroy();
    return null; // на странице нет изображений (или очень сложная обложка)
  }
}
```

### Почему это решает все проблемы

- `useWasm: false` + `isImageDecoderSupported: false` > pdf.js использует чистый JS-декодер JPEG2000 (был ещё до WASM). Ошибка исчезает.
- Нет `node-canvas` вообще.
- Для большинства обложек (особенно в книгах/ePub > PDF) первая страница — это одно большое изображение. Получаем его 1-в-1.
- `sharp` — лёгкий, быстрый, без системных зависимостей (работает в Docker Alpine).

### Если обложка — не single image (текст + вектор + несколько картинок)

Тогда полноценный рендер без Canvas невозможен в чистом pdf.js. Варианты:

1. **Рекомендую** — использовать `pdf-poppler` / `node-poppler` / `pdftoppm` (через `child_process`). Поплер отлично понимает JPX и выдаёт идеальные PNG/JPEG за миллисекунды.
2. `unpdf` (от unjs) — более «serverless-friendly» обёртка над pdf.js, иногда лучше работает с WASM в Node.
3. Оставить Canvas, но правильно настроить WASM (скопировать `wasm/` папку и указать `wasmUrl` как file-URL).

Хочешь — кидай свой текущий `PdfExtractor.ts`, и я сделаю точечный рефакторинг под него.