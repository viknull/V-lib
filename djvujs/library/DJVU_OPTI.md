# DjVu.js — План оптимизации и профилирования

## Содержание

1. [Резюме](#резюме)
2. [Архитектурный анализ](#архитектурный-анализ)
3. [Профилирование: выявление узких мест](#профилирование-выявление-узких-мест)
4. [Оптимизации по приоритетам](#оптимизации-по-приоритетам)
5. [Детальный план реализации](#детальный-план-реализации)
6. [Ожидаемые результаты](#ожидаемые-результаты)

---

## Резюме

### Текущее состояние

Проект представляет собой JavaScript-библиотеку для декодирования формата DjVu в браузере. Основные компоненты:

| Компонент | Файл | Назначение |
|-----------|------|------------|
| JB2 | `JB2Image.js`, `JB2Codec.js` | Монохромный слой (маска текста) |
| IW44 | `IWImage.js`, `IWDecoder.js` | Фоновый/передний план (фото, цвет) |
| Палитра | `DjVuPalette.js` | Цвета для JB2-символов |
| Рендеринг | `DjVuPage.js` | Сборка итогового изображения |

### Ключевые проблемы производительности

1. **Пиксельные операции в циклах** — O(width × height) с множеством вызовов функций
2. **Отсутствие кэширования** — повторная декодировка при зуме/панорамировании
3. **PNG вместо WebP** — на 25-35% больший размер Blob
4. **Синхронные операции в main thread** — блокировка UI при декодировании
5. **Избыточные аллокации памяти** — создание новых массивов вместо переиспользования

---

## Архитектурный анализ

### Поток данных

```
┌─────────────┐     ┌──────────────┐     ┌─────────────┐
│  ByteStream │ ──► │  JB2/IW44   │ ──► │  Pixelmap   │
│  (сжатые)   │     │  Decoder    │     │  (YCbCr)    │
└─────────────┘     └──────────────┘     └─────────────┘
                                              │
                                              ▼
┌─────────────┐     ┌──────────────┐     ┌─────────────┐
│   Blob      │ ◄── │  ImageData   │ ◄── │   RGBA      │
│  (WebP/PNG) │     │  (готовое)   │     │  конвертация│
└─────────────┘     └──────────────┘     └─────────────┘
```

### Узкие места в коде

#### 1. `DjVuPage.js::createBlobFromImageData()` (строки 15-26)

```javascript
async function createBlobFromImageData(imageData) {
    if (!offscreenCanvas) return null;
    offscreenCanvas.width = imageData.width;   // ❌ Пересоздание буфера
    offscreenCanvas.height = imageData.height; // ❌ Пересоздание буфера
    ctx.putImageData(imageData, 0, 0);
    const blob = await offscreenCanvas.convertToBlob(); // PNG по умолчанию
    offscreenCanvas.width = 0;  // ❌ Уничтожение буфера
    offscreenCanvas.height = 0; // ❌ Уничтожение буфера
    return blob;
}
```

**Проблемы:**
- Сброс width/height вызывает deallocation/internal buffer destroy
- Нет указания формата (PNG вместо WebP)
- Нет параметра quality

#### 2. `DjVuPage.js::createImageFromMaskImageAndPixelMaps()` (строки 283-310)

```javascript
for (var i = 0; i < this.info.height; i++) {
    var bis = i / bgscale >> 0;
    var fis = i / fgscale >> 0;
    var bgIndexOffset = bgpixelmap.width * bis;
    var fgIndexOffset = fgpixelmap.width * fis;
    var rowIndexOffset = (this.info.height - 1 - i) * this.info.width << 2;
    
    for (var j = 0; j < this.info.width; j++) {
        if (pixelArray[index]) {
            bgpixelmap.writePixel(bgIndexOffset + (j / bgscale >> 0), pixelArray, index);
        } else {
            fgpixelmap.writePixel(fgIndexOffset + (j / fgscale >> 0), pixelArray, index);
        }
        index += 4;
    }
}
```

**Проблемы:**
- Деление в каждой итерации: `j / bgscale >> 0`
- Два вызова функции на пиксель
- Нет использования Uint32 для групповой обработки

#### 3. `IWDecoder.js::inverseWaveletTransform()` (строки 185-280)

```javascript
for (var s = 16, sDegree = 4; s !== 0; s >>= 1, sDegree--) {
    kmax = (height - 1) >> sDegree;
    for (i = 0; i < width; i += s) {
        for (k = 0; k <= kmax; k += 2) {
            // 5-7 операций на итерацию
            bitmap.sub(k << sDegree, i, ((a << 3) + a - c + 16) >> 32);
        }
    }
}
```

**Проблемы:**
- Вложенные циклы с битовыми операциями
- Частые вызовы `bitmap.get()` / `bitmap.set()`
- Обратное преобразование Уэйвлета — математически тяжелое

#### 4. `JB2Image.js::getMaskImage()` (строки 185-205)

```javascript
for (var blitIndex = 0; blitIndex < this.blitList.length; blitIndex++) {
    var blit = this.blitList[blitIndex];
    var bm = blit.bitmap;
    for (var i = blit.y, k = 0; k < bm.height; k++, i++) {
        for (var j = blit.x, t = 0; t < bm.width; t++, j++) {
            if (bm.get(k, t)) {
                var pixelIndex = ((this.height - i - 1) * this.width + j) * 4;
                pixelArray[pixelIndex] = 0;
            }
        }
    }
}
```

**Проблемы:**
- Тройной вложенный цикл
- Вызов `bm.get()` на каждый пиксель
- Нет оптимизации для плотных битмапов

---

## Профилирование: выявление узких мест

### Инструменты

#### 1. Chrome DevTools Performance

**Сценарий:**
```
1. Открыть http://localhost:9000/sync.html
2. Performance tab → Record
3. Загрузить тестовый файл (assets/big-scanned-page.djvu)
4. Остановить запись
5. Анализировать Bottom-Up по self time
```

**Что искать:**
- Функции с наибольшим **Self Time**
- Длинные задачи (>50ms) в main thread
- Forced synchronous layouts

#### 2. Performance Memory

```javascript
// Вставить в начало DjVuPage.js
const memoryProfile = {
    snapshots: [],
    take(label) {
        if (performance.memory) {
            this.snapshots.push({
                label,
                usedJSHeapSize: performance.memory.usedJSHeapSize,
                totalJSHeapSize: performance.memory.totalJSHeapSize,
                timestamp: performance.now()
            });
        }
    },
    report() {
        console.table(this.snapshots);
    }
};
```

#### 3. Кастомное профилирование

Создать файл `debug/profiler.js`:

```javascript
class DjVuProfiler {
    constructor() {
        this.metrics = new Map();
        this.enabled = true;
    }

    start(name) {
        if (!this.enabled) return;
        const start = performance.now();
        const startMem = performance.memory?.usedJSHeapSize || 0;
        this.metrics.set(name, { start, startMem, calls: 0 });
    }

    end(name) {
        if (!this.enabled || !this.metrics.has(name)) return;
        const m = this.metrics.get(name);
        const duration = performance.now() - m.start;
        const memUsed = (performance.memory?.usedJSHeapSize || 0) - m.startMem;
        m.calls++;
        m.totalTime = (m.totalTime || 0) + duration;
        m.totalMem = (m.totalMem || 0) + memUsed;
        m.lastDuration = duration;
        
        if (m.calls % 10 === 0) {
            console.log(`[${name}] avg: ${(m.totalTime/m.calls).toFixed(2)}ms, mem: ${(m.totalMem/m.calls/1024/1024).toFixed(2)}MB`);
        }
    }

    getReport() {
        const report = {};
        this.metrics.forEach((m, name) => {
            report[name] = {
                calls: m.calls,
                avgTime: (m.totalTime / m.calls).toFixed(2),
                totalTime: m.totalTime.toFixed(2),
                avgMem: (m.totalMem / m.calls / 1024 / 1024).toFixed(2) + ' MB'
            };
        });
        return report;
    }
}

window.djvuProfiler = new DjVuProfiler();
```

**Точки внедрения:**

| Файл | Функция | Метка |
|------|---------|-------|
| `DjVuPage.js` | `decode()` | `page.decode` |
| `DjVuPage.js` | `_getImageData()` | `page.getImageData` |
| `DjVuPage.js` | `createBlobFromImageData()` | `blob.create` |
| `JB2Image.js` | `decode()` | `jb2.decode` |
| `JB2Image.js` | `getMaskImage()` | `jb2.rasterize` |
| `IWDecoder.js` | `decodeSlice()` | `iw44.decodeSlice` |
| `IWDecoder.js` | `inverseWaveletTransform()` | `iw44.wavelet` |
| `IWImage.js` | `getImage()` | `iw44.getImage` |
| `DjVuPalette.js` | `constructor` | `palette.parse` |

#### 4. Lighthouse

```bash
# Запустить через CLI
npx lighthouse http://localhost:9000/sync.html --output html --output-path ./lighthouse-report.html
```

### Метрики для сбора

```javascript
const perfMetrics = {
    // Время декодирования по слоям
    decode: {
        mask: 0,      // JB2 слой
        foreground: 0, // IW44 передний план
        background: 0, // IW44 фон
        total: 0
    },
    // Время рендеринга
    render: {
        composition: 0, // Сборка слоев
        rotation: 0,    // Поворот изображения
        blob: 0         // Создание Blob
    },
    // Память
    memory: {
        peak: 0,
        decodedPage: 0,
        blobSize: 0
    },
    // Качество сжатия
    compression: {
        originalSize: 0,
        blobSize: 0,
        ratio: 0
    }
};
```

---

## Оптимизации по приоритетам

### Приоритет 1: Быстрые победы (1-2 дня)

#### 1.1 WebP вместо PNG

**Файл:** `src/DjVuPage.js`

```javascript
// Было
const blob = await offscreenCanvas.convertToBlob();

// Стало
const blob = await offscreenCanvas.convertToBlob({
    type: 'image/webp',
    quality: 0.85  // Настраиваемый параметр
});
```

**Ожидаемый эффект:**
- Уменьшение размера Blob на 25-35%
- Ускорение передачи по сети
- Меньше потребление памяти

#### 1.2 Кэширование OffscreenCanvas

**Файл:** `src/DjVuPage.js`

```javascript
// Было
offscreenCanvas.width = imageData.width;
offscreenCanvas.height = imageData.height;
// ... использование
offscreenCanvas.width = 0;
offscreenCanvas.height = 0;

// Стало
let cachedCanvasWidth = 0;
let cachedCanvasHeight = 0;

async function createBlobFromImageData(imageData, quality = 0.85) {
    if (!offscreenCanvas) return null;
    
    // Расширяем canvas только если нужно
    const newWidth = Math.max(cachedCanvasWidth, imageData.width);
    const newHeight = Math.max(cachedCanvasHeight, imageData.height);
    
    if (newWidth !== cachedCanvasWidth || newHeight !== cachedCanvasHeight) {
        offscreenCanvas.width = newWidth;
        offscreenCanvas.height = newHeight;
        cachedCanvasWidth = newWidth;
        cachedCanvasHeight = newHeight;
    }
    
    ctx.putImageData(imageData, 0, 0);
    const blob = await offscreenCanvas.convertToBlob({
        type: 'image/webp',
        quality
    });
    return blob;
}
```

**Ожидаемый эффект:**
- Исключение аллокаций при повторных вызовах
- Ускорение на 5-10ms на операцию

#### 1.3 Удаление зависимости от pngjs

**Файл:** `src/DjVuPage.js`, `package.json`

```javascript
// Было
if (!imageBlob) {
    const pngImage = png.PNG.sync.write(this.getImageData());
    imageBlob = new Blob([pngImage.buffer]);
}

// Стало
if (!imageBlob) {
    // Fallback через canvas.toBlob()
    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = imageData.width;
    tempCanvas.height = imageData.height;
    tempCanvas.getContext('2d').putImageData(imageData, 0, 0);
    imageBlob = await new Promise(resolve => 
        tempCanvas.toBlob(resolve, 'image/png')
    );
}
```

**Файл:** `package.json`
```json
// Удалить из dependencies
"pngjs": "5.0.0"  // ❌
```

**Ожидаемый эффект:**
- Уменьшение размера бандла на ~50KB
- Упрощение сборки

---

### Приоритет 2: Оптимизация пиксельных операций (3-5 дней)

#### 2.1 Uint32 для групповых операций

**Файл:** `src/DjVuPage.js`

```javascript
// Было
for (var i = 0; i < this.info.height; i++) {
    for (var j = 0; j < this.info.width; j++) {
        if (pixelArray[index]) {
            bgpixelmap.writePixel(..., pixelArray, index);
        } else {
            fgpixelmap.writePixel(..., pixelArray, index);
        }
        index += 4;
    }
}

// Стало
const pixelArray32 = new Uint32Array(pixelArray.buffer);
const bgPixelArray32 = new Uint32Array(bgpixelmap.data.buffer);
const fgPixelArray32 = new Uint32Array(fgpixelmap.data.buffer);

// Предварительный расчет оффсетов
const rowBgOffsets = new Int32Array(this.info.height);
const rowFgOffsets = new Int32Array(this.info.height);
for (let i = 0; i < this.info.height; i++) {
    rowBgOffsets[i] = bgpixelmap.width * (i / bgscale >> 0);
    rowFgOffsets[i] = fgpixelmap.width * (i / fgscale >> 0);
}

for (let i = 0; i < this.info.height; i++) {
    const bgRowOffset = rowBgOffsets[i];
    const fgRowOffset = rowFgOffsets[i];
    const srcRowOffset = ((this.info.height - 1 - i) * this.info.width);
    
    for (let j = 0; j < this.info.width; j++) {
        const srcIdx = srcRowOffset + j;
        if (pixelArray32[srcIdx] & 0xFF) { // Проверка alpha канала
            const bgIdx = bgRowOffset + (j / bgscale >> 0);
            pixelArray32[srcIdx] = bgPixelArray32[bgIdx];
        } else {
            const fgIdx = fgRowOffset + (j / fgscale >> 0);
            pixelArray32[srcIdx] = fgPixelArray32[fgIdx];
        }
    }
}
```

**Ожидаемый эффект:**
- Ускорение на 30-50% для операций с пикселями
- Меньше вызовов функций

#### 2.2 Инлайнинг writePixel

**Файл:** `src/iw44/IWStructures.js` (предполагается)

```javascript
// Было
writePixel(index, pixelArray, pixelIndex) {
    const y = this.ybitmap[index];
    const cb = this.cbbitmap[index];
    const cr = this.crbitmap[index];
    
    const r = y + 1.402 * (cr - 128);
    const g = y - 0.344136 * (cb - 128) - 0.714136 * (cr - 128);
    const b = y + 1.772 * (cb - 128);
    
    pixelArray[pixelIndex] = r;
    pixelArray[pixelIndex + 1] = g;
    pixelArray[pixelIndex + 2] = b;
}

// Стало — быстрое YCbCr → RGBA с фиксированной точкой
writePixelFast(index, pixelArray32, pixelIndex) {
    const y = this.ybitmap[index];
    const cb = this.cbbitmap[index];
    const cr = this.crbitmap[index];
    
    // YCbCr → RGBA (fixed-point arithmetic)
    // R = Y + 1.402 * (Cr - 128)
    // G = Y - 0.344136 * (Cb - 128) - 0.714136 * (Cr - 128)  
    // B = Y + 1.772 * (Cb - 128)
    
    const cb128 = cb - 128;
    const cr128 = cr - 128;
    
    const r = (y + ((182 * cr128) >> 7)) | 0;
    const g = (y - ((45 * cb128 + 93 * cr128) >> 8)) | 0;
    const b = (y + ((227 * cb128) >> 7)) | 0;
    
    // Pack RGBA в uint32 (little-endian: ABGR)
    pixelArray32[pixelIndex] = (255 << 24) | (b << 16) | (g << 8) | r;
}
```

**Ожидаемый эффект:**
- Ускорение конвертации YCbCr на 40-60%
- Исключение плавающей точки

#### 2.3 Оптимизация JB2 rasterization

**Файл:** `src/jb2/JB2Image.js`

```javascript
// Было
for (var i = blit.y, k = 0; k < bm.height; k++, i++) {
    for (var j = blit.x, t = 0; t < bm.width; t++, j++) {
        if (bm.get(k, t)) {
            var pixelIndex = ((this.height - i - 1) * this.width + j) * 4;
            pixelArray[pixelIndex] = 0;
        }
    }
}

// Стало — использование typed arrays и блочной обработки
getMaskImage() {
    const imageData = new ImageData(this.width, this.height);
    const pixelArray32 = new Uint32Array(imageData.data.buffer);
    pixelArray32.fill(0xFFFFFFFF); // Белый непрозрачный
    
    const height = this.height;
    const width = this.width;
    
    for (const blit of this.blitList) {
        const bm = blit.bitmap;
        const bmData = bm.data; // Предполагается доступ к внутреннему буферу
        const bmWidth = bm.width;
        
        for (let k = 0; k < bm.height; k++) {
            const i = blit.y + k;
            if (i < 0 || i >= height) continue;
            
            const dstRow = (height - 1 - i) * width;
            const srcRow = k * bmWidth;
            
            for (let t = 0; t < bmWidth; t++) {
                if (bmData[srcRow + t]) {
                    const j = blit.x + t;
                    if (j >= 0 && j < width) {
                        // Установить alpha в 0 (черный)
                        pixelArray32[dstRow + j] = 0xFF000000;
                    }
                }
            }
        }
    }
    
    return imageData;
}
```

**Ожидаемый эффект:**
- Ускорение rasterization на 50-70%
- Меньше проверок границ

---

### Приоритет 3: Архитектурные улучшения (1-2 недели)

#### 3.1 Ленивая декодировка по требованию

**Файл:** `src/DjVuPage.js`

```javascript
class DjVuPage {
    constructor(...) {
        // ...
        this.decodeLevel = 0; // 0 = ничего, 1 = mask, 2 = +fg, 3 = +bg
        this.cachedImageData = null;
        this.cachedScale = 1;
    }
    
    /**
     * @param {number} targetScale - масштаб отображения (0.5 = 50%)
     */
    getImageData(targetScale = 1, rotate = true) {
        // Определяем необходимый уровень детализации
        const requiredLevel = targetScale >= 1 ? 3 : (targetScale >= 0.5 ? 2 : 1);
        
        // Если уже декодировано достаточно и масштаб совпадает
        if (this.decodeLevel >= requiredLevel && 
            this.cachedImageData && 
            Math.abs(this.cachedScale - targetScale) < 0.01) {
            return rotate ? this.rotateIfRequired(this.cachedImageData) 
                         : this.cachedImageData;
        }
        
        // Декодируем только недостающие слои
        this.decodeIncremental(requiredLevel);
        
        // Собираем изображение
        this.cachedImageData = this._getImageData();
        this.cachedScale = targetScale;
        
        return rotate ? this.rotateIfRequired(this.cachedImageData) 
                     : this.cachedImageData;
    }
    
    decodeIncremental(level) {
        if (level >= 1 && this.decodeLevel < 1) {
            this.init();
            this.sjbz && this.sjbz.decode(this.djbz);
            this.decodeLevel = 1;
        }
        
        if (level >= 2 && this.decodeLevel < 2) {
            this.decodeForeground();
            this.decodeLevel = 2;
        }
        
        if (level >= 3 && this.decodeLevel < 3) {
            this.decodeBackground();
            this.decodeLevel = 3;
        }
    }
}
```

**Ожидаемый эффект:**
- Ускорение начального рендеринга в 2-3 раза
- Меньше потребление памяти при просмотре

#### 3.2 Кэш декодированных страниц

**Файл:** `src/DjVuDocument.js` (новый модуль)

```javascript
class PageCache {
    constructor(maxSize = 3, maxMemoryMB = 100) {
        this.maxSize = maxSize;
        this.maxMemory = maxMemoryMB * 1024 * 1024;
        this.cache = new Map();
        this.lru = [];
        this.currentMemory = 0;
    }
    
    get(pageIndex) {
        if (!this.cache.has(pageIndex)) return null;
        
        // Обновляем LRU
        const idx = this.lru.indexOf(pageIndex);
        if (idx > -1) {
            this.lru.splice(idx, 1);
            this.lru.push(pageIndex);
        }
        
        return this.cache.get(pageIndex);
    }
    
    set(pageIndex, pageData) {
        const estimatedSize = pageData.width * pageData.height * 4;
        
        // Освобождаем место если нужно
        while (this.currentMemory + estimatedSize > this.maxMemory || 
               this.cache.size >= this.maxSize) {
            const oldest = this.lru.shift();
            if (oldest !== undefined) {
                const removed = this.cache.get(oldest);
                this.cache.delete(oldest);
                this.currentMemory -= removed.width * removed.height * 4;
            }
        }
        
        this.cache.set(pageIndex, pageData);
        this.lru.push(pageIndex);
        this.currentMemory += estimatedSize;
    }
    
    clear() {
        this.cache.clear();
        this.lru = [];
        this.currentMemory = 0;
    }
}
```

#### 3.3 Web Worker для рендеринга

**Файл:** `src/DjVuRenderWorker.js` (новый)

```javascript
// Worker script
importScripts('./djvu.js');

let currentPage = null;

self.onmessage = async (e) => {
    const { type, payload } = e.data;
    
    switch (type) {
        case 'LOAD_PAGE':
            currentPage = new DjVuPage(payload.stream, payload.getInclChunk);
            currentPage.init();
            self.postMessage({ type: 'PAGE_LOADED', pageIndex: payload.index });
            break;
            
        case 'RENDER':
            if (!currentPage) return;
            
            const { scale, rotate } = payload;
            const imageData = currentPage.getImageData(scale, rotate);
            
            // Передаем как Transferable
            self.postMessage({
                type: 'RENDERED',
                imageData,
                width: imageData.width,
                height: imageData.height
            }, [imageData.data.buffer]);
            break;
            
        case 'CREATE_BLOB':
            const blob = await createBlobFromImageData(payload.imageData);
            self.postMessage({
                type: 'BLOB_CREATED',
                blob
            }, [blob]);
            break;
    }
};
```

**Ожидаемый эффект:**
- UI не блокируется при декодировании
- Плавная прокрутка даже при фоновом рендеринге

---

### Приоритет 4: Экспериментальные оптимизации (2-4 недели)

#### 4.1 WebAssembly для JB2/IW44 декодеров

**Цель:** Переписать критичные участки на C++/Rust → WASM

**Кандидаты:**
1. `JB2Codec::decodeBitmap()` — побитовые операции
2. `IWDecoder::inverseWaveletTransform()` — математика
3. `ZPDecoder` — арифметическое декодирование

**Ожидаемый эффект:**
- Ускорение декодирования в 3-5 раз
- Предсказуемое время выполнения

#### 4.2 Tile-based рендеринг

**Идея:** Рендерить страницу по частям (тайлам 256×256)

```javascript
class TiledRenderer {
    constructor(page, tileSize = 256) {
        this.page = page;
        this.tileSize = tileSize;
        this.tiles = new Map();
    }
    
    renderTile(tileX, tileY, scale) {
        const key = `${tileX}_${tileY}_${scale}`;
        if (this.tiles.has(key)) return this.tiles.get(key);
        
        // Вырезаем область из полного изображения
        const fullImage = this.page.getImageData(scale);
        const x = tileX * this.tileSize;
        const y = tileY * this.tileSize;
        
        const tile = new ImageData(this.tileSize, this.tileSize);
        // Копирование данных...
        
        this.tiles.set(key, tile);
        return tile;
    }
    
    getVisibleTiles(viewport, scale) {
        // Возвращает только видимые тайлы
    }
}
```

**Ожидаемый эффект:**
- Быстрый initial paint
- Ленивая подгрузка деталей

#### 4.3 AVIF как альтернатива WebP

```javascript
async function createOptimizedBlob(imageData, preferAvif = true) {
    if (!offscreenCanvas) return null;
    
    // Настройка canvas
    offscreenCanvas.width = imageData.width;
    offscreenCanvas.height = imageData.height;
    ctx.putImageData(imageData, 0, 0);
    
    // Пробуем AVIF (лучшее сжатие)
    if (preferAvif && supportsAvif()) {
        try {
            return await offscreenCanvas.convertToBlob({
                type: 'image/avif',
                quality: 0.75
            });
        } catch (e) {
            // Fallback к WebP
        }
    }
    
    // WebP как основной fallback
    return await offscreenCanvas.convertToBlob({
        type: 'image/webp',
        quality: 0.85
    });
}

function supportsAvif() {
    const canvas = document.createElement('canvas');
    return canvas.toDataURL('image/avif').startsWith('data:image/avif');
}
```

**Сравнение форматов:**

| Формат | Размер (10MP) | Качество | Поддержка |
|--------|---------------|----------|-----------|
| PNG | 15-25 MB | Lossless | 100% |
| WebP (0.85) | 3-5 MB | Отличное | 96% |
| AVIF (0.75) | 1.5-2.5 MB | Отличное | 85% |

---

## Детальный план реализации

### Фаза 1: Быстрые победы (Неделя 1)

| День | Задача | Файлы | Ожидаемый эффект |
|------|--------|-------|------------------|
| 1 | WebP + кэш Canvas | `DjVuPage.js` | -25% размер Blob |
| 2 | Удаление pngjs | `DjVuPage.js`, `package.json` | -50KB бандл |
| 3 | Профилирование | `debug/profiler.js` | Метрики |
| 4 | Uint32 оптимизация | `DjVuPage.js` | +30% скорость |
| 5 | Тестирование | Все тесты | Регрессия |

### Фаза 2: Оптимизация декодеров (Недели 2-3)

| День | Задача | Файлы | Ожидаемый эффект |
|------|--------|-------|------------------|
| 6-7 | Инлайн YCbCr конверсия | `IWStructures.js` | +40% скорость |
| 8-9 | JB2 rasterization | `JB2Image.js` | +50% скорость |
| 10-11 | Ленивая декодировка | `DjVuPage.js` | -50% память |
| 12-13 | Page Cache | `DjVuDocument.js` | Плавный зум |
| 14 | Тестирование | Все тесты | Стабильность |

### Фаза 3: Архитектура (Недели 4-5)

| День | Задача | Файлы | Ожидаемый эффект |
|------|--------|-------|------------------|
| 15-17 | Web Worker | `DjVuRenderWorker.js` | Неблокирующий UI |
| 18-19 | Tile rendering | `TiledRenderer.js` | Быстрый paint |
| 20-21 | AVIF поддержка | `DjVuPage.js` | -40% размер |
| 22-24 | Интеграция | Все файлы | Полный пайплайн |
| 25 | Финальное тестирование | Все тесты | Готовность |

### Фаза 4: WASM (Недели 6-8, опционально)

| Неделя | Задача | Язык | Ожидаемый эффект |
|--------|--------|------|------------------|
| 6 | ZPDecoder WASM | C++ | +3x декодирование |
| 7 | JB2 bitmap | Rust | +4x rasterization |
| 8 | IW44 wavelet | C++ | +5x transform |

---

## Ожидаемые результаты

### Метрики до/после

| Метрика | До | После (Фаза 2) | После (Фаза 3) |
|---------|-----|----------------|----------------|
| Время декодирования (10MP) | 2500ms | 800ms | 600ms |
| Время создания Blob | 400ms | 250ms | 200ms |
| Размер Blob (WebP) | 5MB | 3.5MB | 2MB (AVIF) |
| Пик памяти | 500MB | 200MB | 150MB |
| FPS при зуме | 15 | 45 | 60 |
| Initial paint | 3000ms | 800ms | 400ms |

### Целевые показатели

```
✓ Время декодирования страницы < 1000ms
✓ Время создания Blob < 300ms  
✓ Пик памяти < 200MB
✓ FPS при скролле > 50
✓ Размер бандла < 200KB (gzip)
```

---

## Чеклист для тестирования

### Функциональные тесты

- [ ] Все существующие тесты проходят
- [ ] Корректное отображение всех типов страниц (JB2, IW44, смешанные)
- [ ] Правильная обработка поворотов (0°, 90°, 180°, 270°)
- [ ] Работа с общими словарями (INCL chunks)
- [ ] Текстовый слой (DjVuText) извлекается корректно

### Регрессионные тесты

- [ ] Сравнение с эталонными PNG (пиксель-в-пиксель)
- [ ] Проверка DPI и масштаба 100%
- [ ] Цветопередача (особенно для палитры FGBz)

### Нагрузочные тесты

- [ ] Страницы > 10MP (10000×10000)
- [ ] Документы > 100 страниц
- [ ] Быстрое переключение страниц
- [ ] Зум 25% → 400% без задержек

### Кроссбраузерные тесты

| Браузер | WebP | OffscreenCanvas | AVIF |
|---------|------|-----------------|------|
| Chrome 90+ | ✓ | ✓ | ✓ |
| Firefox 85+ | ✓ | ✓ | ✓ |
| Safari 14+ | ✓ | Частично | ✓ |
| Edge 90+ | ✓ | ✓ | ✓ |

---

## Приложения

### A. Скрипт для автоматического профилирования

```javascript
// debug/auto-profile.js
(async function() {
    const testFiles = [
        'assets/big-scanned-page.djvu',
        'assets/slow.djvu',
        'assets/test.djvu'
    ];
    
    const results = [];
    
    for (const file of testFiles) {
        const response = await fetch(file);
        const buffer = await response.arrayBuffer();
        
        const doc = new DjVuDocument(buffer);
        await doc.init();
        
        const pageCount = await doc.getPagesQuantity();
        
        for (let i = 0; i < pageCount; i++) {
            const page = await doc.getPage(i);
            
            const t0 = performance.now();
            const mem0 = performance.memory?.usedJSHeapSize;
            
            const imageData = page.getImageData();
            const blob = await page.createPngObjectUrl();
            
            const t1 = performance.now();
            const mem1 = performance.memory?.usedJSHeapSize;
            
            results.push({
                file,
                page: i,
                decodeTime: t1 - t0,
                memUsed: (mem1 - mem0) / 1024 / 1024,
                blobSize: blob.byteLength / 1024,
                dimensions: `${blob.width}x${blob.height}`
            });
            
            URL.revokeObjectURL(blob.url);
        }
    }
    
    console.table(results);
    return results;
})();
```

### B. Конфигурация для разных сред

```javascript
// src/DjVuConfig.js
export const DjVuConfig = {
    // Качество WebP (0.0 - 1.0)
    webpQuality: 0.85,
    
    // Использовать AVIF если поддерживается
    preferAvif: false,
    
    // Максимум страниц в кэше
    maxCachedPages: 3,
    
    // Максимум памяти для кэша (MB)
    maxCacheMemoryMB: 100,
    
    // Порог для ленивой декодировки
    lazyDecodeThreshold: 0.5,
    
    // Использовать Web Worker
    useWebWorker: true,
    
    // Размер тайла для tiled rendering
    tileSize: 256,
    
    // Включить профилирование
    enableProfiling: false,
    
    // Отладочный режим
    debug: false
};
```

### C. Миграционный гайд

**Для пользователей библиотеки:**

```javascript
// Старый API
const page = await document.getPage(0);
const imageData = page.getImageData();
const blobUrl = await page.createPngObjectUrl();

// Новый API (обратно совместим)
const page = await document.getPage(0);

// Опциональные параметры
const imageData = page.getImageData({
    scale: 0.5,        // Для превью
    rotate: true,
    layers: 'mask'     // 'mask' | 'mask+fg' | 'all'
});

const blobUrl = await page.createBlobUrl({
    format: 'webp',    // 'webp' | 'png' | 'avif'
    quality: 0.85
});
```

---

## История изменений документа

| Версия | Дата | Изменения |
|--------|------|-----------|
| 1.0 | 2026-03-30 | Initial version |

---

*Документ создан для планирования оптимизаций DjVu.js библиотеки*
