import { INCLChunk, ColorChunk, CIDaChunk, IFFChunk, INFOChunk, CompositeChunk, ErrorChunk } from './chunks/IFFChunks';
import JB2Dict from './jb2/JB2Dict';
import JB2Image from './jb2/JB2Image';
import DjVuPalette from './chunks/DjVuPalette';
import IWImage from './iw44/IWImage';
import DjVuText from './chunks/DjVuText';
import { ZPDecoder } from './ZPCodec';
import DjVu from './DjVu';
import { CorruptedFileDjVuError } from './DjVuErrors';

// OffscreenCanvas для конвертации ImageData → Blob
const offscreenCanvas = self.OffscreenCanvas ? new OffscreenCanvas(0, 0) : null;
const ctx = offscreenCanvas ? offscreenCanvas.getContext('2d') : null;

// Кэширование размеров Canvas для избежания пересоздания буферов
let cachedCanvasWidth = 0;
let cachedCanvasHeight = 0;

/**
 * Конвертирует ImageData в Blob с использованием WebP
 * @param {ImageData} imageData 
 * @param {number} quality - качество сжатия (0.0 - 1.0), по умолчанию 0.85
 * @returns {Promise<Blob|null>}
 */
async function createBlobFromImageData(imageData, quality = 0.85) {
    if (!offscreenCanvas) {
        return null;
    }
    
    // Расширяем canvas только если текущих размеров недостаточно
    const newWidth = Math.max(cachedCanvasWidth, imageData.width);
    const newHeight = Math.max(cachedCanvasHeight, imageData.height);
    
    if (newWidth !== cachedCanvasWidth || newHeight !== cachedCanvasHeight) {
        offscreenCanvas.width = newWidth;
        offscreenCanvas.height = newHeight;
        cachedCanvasWidth = newWidth;
        cachedCanvasHeight = newHeight;
    }
    
    ctx.putImageData(imageData, 0, 0);
    
    // Используем WebP для лучшего сжатия
    const blob = await offscreenCanvas.convertToBlob({
        type: 'image/webp',
        quality: quality
    });
    
    return blob;
}

/**
 * Проверка поддержки формата WebP через convertToBlob
 * @returns {Promise<boolean>}
 */
async function checkWebPSupport() {
    if (!offscreenCanvas) return false;
    try {
        // Создаем временный canvas для проверки чтобы не ломать основной
        const testCanvas = new OffscreenCanvas(1, 1);
        const testCtx = testCanvas.getContext('2d');
        testCtx.fillStyle = 'red';
        testCtx.fillRect(0, 0, 1, 1);
        const blob = await testCanvas.convertToBlob({ type: 'image/webp' });
        // Проверяем что blob действительно WebP, а не fallback на PNG
        return blob.type === 'image/webp' && blob.size > 50;
    } catch (e) {
        return false;
    }
}

/**
 * Проверка поддержки формата AVIF через convertToBlob
 * @returns {Promise<boolean>}
 */
async function checkAvifSupport() {
    if (!offscreenCanvas) return false;
    
    // Сначала проверяем OffscreenCanvas
    try {
        const testCanvas = new OffscreenCanvas(1, 1);
        const testCtx = testCanvas.getContext('2d');
        testCtx.fillStyle = 'red';
        testCtx.fillRect(0, 0, 1, 1);
        const blob = await testCanvas.convertToBlob({ type: 'image/avif' });
        // ВАЖНО: Chrome может вернуть PNG вместо AVIF без ошибки
        if (blob.type === 'image/avif' && blob.size > 50) {
            return true;
        }
        console.log('[checkAvifSupport] OffscreenCanvas вернул', blob.type, 'вместо image/avif, пробуем обычный canvas');
    } catch (e) {
        console.log('[checkAvifSupport] OffscreenCanvas ошибка:', e.message);
    }
    
    // Fallback: проверяем обычный canvas через toBlob (не toDataURL!)
    try {
        return await new Promise(resolve => {
            const testCanvas = document.createElement('canvas');
            testCanvas.width = 1;
            testCanvas.height = 1;
            const testCtx = testCanvas.getContext('2d');
            testCtx.fillStyle = 'red';
            testCtx.fillRect(0, 0, 1, 1);
            testCanvas.toBlob(blob => {
                const supported = blob !== null && blob.type === 'image/avif' && blob.size > 50;
                if (supported) {
                    console.log('[checkAvifSupport] Обычный canvas поддерживает AVIF через toBlob');
                } else if (blob) {
                    console.log('[checkAvifSupport] Обычный canvas вернул', blob.type, 'вместо image/avif');
                }
                resolve(supported);
            }, 'image/avif', 0.8);
        });
    } catch (e2) {
        console.log('[checkAvifSupport] Обычный canvas ошибка:', e2.message);
        return false;
    }
}

// Кэш поддержки форматов
let webPSupported = null;
let avifSupported = null;

/**
 * Получить поддержку WebP (с кэшированием)
 */
async function getWebPSupport() {
    if (webPSupported !== null) return webPSupported;
    webPSupported = await checkWebPSupport();
    return webPSupported;
}

/**
 * Получить поддержку AVIF (с кэшированием)
 */
async function getAvifSupport() {
    if (avifSupported !== null) return avifSupported;
    avifSupported = await checkAvifSupport();
    return avifSupported;
}

/**
 * Создает Blob с автоматическим выбором формата
 * @param {ImageData} imageData
 * @param {object} options
 * @param {string} options.format - предпочтительный формат ('auto' | 'webp' | 'avif' | 'png')
 * @param {number} options.quality - качество сжатия
 * @returns {Promise<Blob|null>}
 */
async function createOptimizedBlob(imageData, options = {}) {
    const {
        format = 'png',  // PNG по умолчанию для максимальной совместимости
        quality = 0.85,
        maxWidth = null,  // Если задано — масштабировать до этой ширины перед кодированием
    } = options;

    if (!offscreenCanvas) {
        return null;
    }

    const t0 = performance.now();

    // Выбор формата с реальной проверкой поддержки
    let mimeType = 'image/webp';
    let useOffscreenCanvas = true;
    let supportCheckTime = 0;

    if (format === 'auto') {
        // Приоритет: AVIF → WebP → PNG
        const t1 = performance.now();
        const avif = await getAvifSupport();
        if (avif) {
            mimeType = 'image/avif';
            // Проверяем поддерживает ли OffscreenCanvas AVIF
            try {
                const testCanvas = new OffscreenCanvas(1, 1);
                const blob = await testCanvas.convertToBlob({ type: 'image/avif' });
                if (blob.type !== 'image/avif') {
                    useOffscreenCanvas = false;
                    DjVu.IS_DEBUG && console.log('[createOptimizedBlob] OffscreenCanvas не поддерживает AVIF (вернул ' + blob.type + '), используем обычный canvas');
                }
            } catch (e) {
                useOffscreenCanvas = false;
                DjVu.IS_DEBUG && console.log('[createOptimizedBlob] OffscreenCanvas ошибка для AVIF:', e.message);
            }
        } else {
            const webp = await getWebPSupport();
            if (!webp) {
                mimeType = 'image/png';
            }
        }
        supportCheckTime = performance.now() - t1;
        DjVu.IS_DEBUG && console.log(`[createOptimizedBlob] Проверка поддержки: ${supportCheckTime.toFixed(2)}ms, выбран формат: ${mimeType}`);
    } else if (format === 'avif') {
        const t1 = performance.now();
        const avif = await getAvifSupport();
        if (!avif) {
            const webp = await getWebPSupport();
            mimeType = webp ? 'image/webp' : 'image/png';
        } else {
            // Проверяем OffscreenCanvas
            try {
                const testCanvas = new OffscreenCanvas(1, 1);
                const blob = await testCanvas.convertToBlob({ type: 'image/avif' });
                if (blob.type !== 'image/avif') {
                    useOffscreenCanvas = false;
                }
            } catch (e) {
                useOffscreenCanvas = false;
            }
        }
        supportCheckTime = performance.now() - t1;
        DjVu.IS_DEBUG && console.log(`[createOptimizedBlob] Проверка поддержки: ${supportCheckTime.toFixed(2)}ms, выбран формат: ${mimeType}`);
    } else if (format === 'webp') {
        const t1 = performance.now();
        const webp = await getWebPSupport();
        if (!webp) {
            mimeType = 'image/png';
        }
        supportCheckTime = performance.now() - t1;
        DjVu.IS_DEBUG && console.log(`[createOptimizedBlob] Проверка поддержки: ${supportCheckTime.toFixed(2)}ms, выбран формат: ${mimeType}`);
    } else if (format === 'png') {
        mimeType = 'image/png';
    }

    // Используем обычный canvas если OffscreenCanvas не работает (например AVIF без поддержки)
    if (!useOffscreenCanvas) {
        const t2 = performance.now();
        const tempCanvas = document.createElement('canvas');
        tempCanvas.width = imageData.width;
        tempCanvas.height = imageData.height;
        tempCanvas.getContext('2d').putImageData(imageData, 0, 0);
        
        const blob = await new Promise(resolve => {
            tempCanvas.toBlob(resolve, mimeType, mimeType === 'image/png' ? undefined : quality);
        });
        
        const createTime = performance.now() - t2;
        const totalTime = performance.now() - t0;
        DjVu.IS_DEBUG && console.log(`[createOptimizedBlob] Обычный canvas: ${createTime.toFixed(2)}ms, всего: ${totalTime.toFixed(2)}ms, размер: ${blob.size} байт, тип: ${blob.type}`);
        
        return blob;
    }

    // Настройка OffscreenCanvas — записываем полноразмерный ImageData
    const t3 = performance.now();
    offscreenCanvas.width = imageData.width;
    offscreenCanvas.height = imageData.height;
    cachedCanvasWidth = imageData.width;
    cachedCanvasHeight = imageData.height;
    ctx.putImageData(imageData, 0, 0);
    const setupTime = performance.now() - t3;

    // Масштабирование: если maxWidth задан и изображение шире — рисуем в меньший canvas.
    // GPU-ускоренное масштабирование через drawImage.
    // Ограничение: не масштабировать ниже 50% (scale < 0.5) — иначе 1-2px штрихи JB2 текста
    // при 600dpi усредняются с белым фоном и пропадают. При 50% (300dpi) текст сохраняется.
    let encodeCanvas = offscreenCanvas;
    if (maxWidth && imageData.width > maxWidth) {
        const tScale = performance.now();
        const safeMaxWidth = Math.ceil(imageData.width / 2); // минимальный масштаб 50%
        const effectiveMaxWidth = Math.max(maxWidth, safeMaxWidth);
        const scaleRatio = effectiveMaxWidth / imageData.width;
        const scaledW = effectiveMaxWidth;
        const scaledH = Math.round(imageData.height * scaleRatio);
        const scaledCanvas = new OffscreenCanvas(scaledW, scaledH);
        const scaledCtx = scaledCanvas.getContext('2d');
        scaledCtx.imageSmoothingEnabled = true;
        scaledCtx.imageSmoothingQuality = 'high';
        scaledCtx.drawImage(offscreenCanvas, 0, 0, scaledW, scaledH);
        encodeCanvas = scaledCanvas;
        DjVu.IS_DEBUG && console.log(`[createOptimizedBlob] Scale: ${imageData.width}x${imageData.height} → ${scaledW}x${scaledH} in ${(performance.now() - tScale).toFixed(2)}ms`);
    }

    // OffscreenCanvas.convertToBlob поддерживает PNG, WebP
    const t4 = performance.now();
    try {
        const blob = await encodeCanvas.convertToBlob({
            type: mimeType,
            quality: mimeType === 'image/png' ? undefined : quality
        });
        const convertTime = performance.now() - t4;
        const totalTime = performance.now() - t0;
        DjVu.IS_DEBUG && console.log(`[createOptimizedBlob] OffscreenCanvas: setup=${setupTime.toFixed(2)}ms, convert=${convertTime.toFixed(2)}ms, всего: ${totalTime.toFixed(2)}ms, размер: ${blob.size} байт, тип: ${blob.type}`);
        return blob;
    } catch (e) {
        // Fallback на обычный canvas
        DjVu.IS_DEBUG && console.log(`[createOptimizedBlob] OffscreenCanvas ошибка: ${e.message}, fallback на обычный canvas`);
        const t5 = performance.now();
        const tempCanvas = document.createElement('canvas');
        tempCanvas.width = encodeCanvas.width;
        tempCanvas.height = encodeCanvas.height;
        tempCanvas.getContext('2d').drawImage(encodeCanvas, 0, 0);
        const blob = await new Promise(resolve => {
            tempCanvas.toBlob(resolve, mimeType, mimeType === 'image/png' ? undefined : quality);
        });
        const fallbackTime = performance.now() - t5;
        const totalTime = performance.now() - t0;
        DjVu.IS_DEBUG && console.log(`[createOptimizedBlob] Fallback: ${fallbackTime.toFixed(2)}ms, всего: ${totalTime.toFixed(2)}ms, размер: ${blob.size} байт, тип: ${blob.type}`);
        return blob;
    }
}

/**
 * Страница документа
 */
export default class DjVuPage extends CompositeChunk {

    /**
     * @param {import('./ByteStream').ByteStream} bs
     * @param {Function} getINCLChunkCallback
     */
    constructor(bs, getINCLChunkCallback) {
        super(bs);
        this.getINCLChunkCallback = getINCLChunkCallback; // метод для получения глобальной порции данных (словарь обычно) от документа по id
        this.reset();
    }

    reset() {
        this.bs.setOffset(12); // skip id, length and secondary id
        this.djbz = null;
        this.bg44arr = new Array();
        this.fg44 = null;

        /**
         * @type {?IWImage}
         */
        this.bgimage = null;
        /**
         * @type {?IWImage}
         */
        this.fgimage = null;
        /**
         * @type {?JB2Image}
         */
        this.sjbz = null;
        /**
         * @type {?DjVuPalette}
         */
        this.fgbz = null;

        /** @type {?DjVuText} */
        this.text = null;

        this.decoded = false;
        this.isBackgroundCompletelyDecoded = false;
        this.isFirstBgChunkDecoded = false;
        this.info = null;


        // список всех порций данных - для toString
        this.iffchunks = [];
        // id разделяемых данных (в частности словарей)
        this.dependencies = null;
        //this.init();
    }

    /**
     * Свойство необходимое для корректного отображения страницы - влияет на 100% масштаб.
     */
    getDpi() {
        if (this.info) {
            return this.info.dpi;
        } else {
            return this.init().info.dpi;
        }
    }

    getHeight() {
        return this.info ? this.info.height : this.init().info.height;
    }

    getWidth() {
        return this.info ? this.info.width : this.init().info.width;
    }

    /**
     * Создает ObjectURL для изображения страницы
     * @param {object} options - опции
     * @param {string} options.format - формат ('png' | 'webp' | 'avif' | 'auto')
     * @param {number} options.quality - качество сжатия (0.0-1.0)
     * @param {boolean} options.rotate - применять поворот
     * @returns {Promise<object>}
     */
    async createPngObjectUrl(options = {}) {
        const {
            format = 'png',  // PNG по умолчанию
            quality = 0.85,
            rotate = true,
            maxWidth = null,  // Масштабировать до этой ширины перед кодированием
        } = options;

        const time = performance.now();
        const imageData = this.getImageData(rotate);

        // Используем оптимизированное создание Blob
        let imageBlob = await createOptimizedBlob(imageData, { format, quality, maxWidth });
        
        // Fallback через canvas.toBlob() если не сработало
        if (!imageBlob) {
            const tempCanvas = document.createElement('canvas');
            tempCanvas.width = imageData.width;
            tempCanvas.height = imageData.height;
            tempCanvas.getContext('2d').putImageData(imageData, 0, 0);
            imageBlob = await new Promise(resolve => 
                tempCanvas.toBlob(resolve, format === 'png' ? 'image/png' : 'image/webp', quality)
            );
        }
        
        DjVu.IS_DEBUG && console.log("Blob creation time = ", performance.now() - time);
        
        const url = URL.createObjectURL(imageBlob);
        return {
            url: url,
            byteLength: imageBlob.size,
            width: this.getWidth(),
            height: this.getHeight(),
            dpi: this.getDpi(),
            format: imageBlob.type
        };
    }

    /**
     * Создает Blob для изображения страницы (без создания URL)
     * @param {object} options - опции
     * @param {string} options.format - формат ('png' | 'webp' | 'avif' | 'auto')
     * @param {number} options.quality - качество сжатия (0.0-1.0)
     * @param {boolean} options.rotate - применять поворот
     * @returns {Promise<Blob>}
     */
    async createBlob(options = {}) {
        const {
            format = 'png',  // PNG по умолчанию
            quality = 0.85,
            rotate = true
        } = options;
        
        const imageData = this.getImageData(rotate);
        return await createOptimizedBlob(imageData, { format, quality });
    }

    // метод поиска зависимостей, то есть INCLChunk
    // возвращает массив id
    /** @returns {Array<string>} */
    getDependencies() {
        //чтобы не вызывалось более 1 раза
        if (this.info || this.dependencies) {
            return this.dependencies;
        }
        this.dependencies = [];
        var bs = this.bs.fork();
        while (!bs.isEmpty()) {
            var chunk;
            var id = bs.readStr4();
            var length = bs.getInt32();
            bs.jump(-8);
            // вернулись назад
            var chunkBs = bs.fork(length + 8);
            bs.jump(8 + length + (length & 1 ? 1 : 0));
            // перепрыгнули к следующей порции
            if (id === "INCL") {
                chunk = new INCLChunk(chunkBs);
                this.dependencies.push(chunk.ref);
            }
        }
        return this.dependencies;
    }

    /**
     * Метод предварительного разбора страницы.
     * Вызывается вручную или автоматически
     * @returns {DjVuPage}
     */
    init() {
        //чтобы не вызывалось более 1 раза
        if (this.info) {
            return this;
        }
        this.dependencies = [];

        var id = this.bs.readStr4();
        if (id !== 'INFO') {
            throw new CorruptedFileDjVuError("The very first chunk must be INFO chunk, but we got " + id + '!')
        }
        var length = this.bs.getInt32();
        this.bs.jump(-8);
        this.info = new INFOChunk(this.bs.fork(length + 8));
        this.bs.jump(8 + length + (this.info.length & 1));
        this.iffchunks.push(this.info);

        while (!this.bs.isEmpty()) {
            var chunk;
            var id = this.bs.readStr4();
            var length = this.bs.getInt32();

            this.bs.jump(-8); // вернулись назад
            var chunkBs = this.bs.fork(length + 8); // создали поток включающий только 1 порцию
            this.bs.jump(8 + length + (length & 1)); // перепрыгнули к следующей порции

            if (!length) { // empty chunk
                chunk = new IFFChunk(chunkBs); // save it for metadata
            } else if (id == "FG44") {
                chunk = this.fg44 = new ColorChunk(chunkBs);
            } else if (id == "BG44") {
                this.bg44arr.push(chunk = new ColorChunk(chunkBs));
            } else if (id == 'Sjbz') {
                chunk = this.sjbz = new JB2Image(chunkBs);
            } else if (id === "INCL") {
                chunk = this.incl = new INCLChunk(chunkBs);
                var inclChunk = this.getINCLChunkCallback(this.incl.ref);
                if (inclChunk) { // it takes place in case of polish_indirect, where shared_anno.iff is empty
                    inclChunk.id === "Djbz" ? this.djbz = inclChunk : this.iffchunks.push(inclChunk);
                }
                this.dependencies.push(chunk.ref);
            } else if (id === "CIDa") {
                try {
                    chunk = new CIDaChunk(chunkBs);
                } catch (e) {
                    chunk = new ErrorChunk('CIDa', e);
                }
            } else if (id === 'Djbz') {
                chunk = this.djbz = new JB2Dict(chunkBs);
            } else if (id === 'FGbz') {
                chunk = this.fgbz = new DjVuPalette(chunkBs);
            } else if (id === 'TXTa' || id === 'TXTz') {
                chunk = this.text = new DjVuText(chunkBs);
            } else {
                chunk = new IFFChunk(chunkBs);
            }
            //тут все порции в том порядке, в каком встретились при разборе 
            this.iffchunks.push(chunk);
        }
        return this;
    }

    getRotation() {
        switch (this.info.flags) {
            case 5: return 90;
            case 2: return 180;
            case 6: return 270;
            default: return 0;
        }
    }

    rotateIfRequired(imageData) {
        if (this.info.flags === 5 || this.info.flags === 6) {
            var newImageData = new ImageData(this.info.height, this.info.width);
            var newPixelArray = new Uint32Array(newImageData.data.buffer);
            var oldPixelArray = new Uint32Array(imageData.data.buffer);
            var height = this.info.height;
            var width = this.info.width;

            if (this.info.flags === 6) { // 270
                for (var i = 0; i < width; i++) {
                    var rowOffset = (width - i - 1) * height;
                    var to = height + rowOffset;
                    for (var newIndex = rowOffset, oldIndex = i; newIndex < to; newIndex++, oldIndex += width) {
                        newPixelArray[newIndex] = oldPixelArray[oldIndex];
                    }
                }
            } else { // 90
                for (var i = 0; i < width; i++) {
                    var rowOffset = i * height;
                    var from = height + rowOffset - 1;
                    for (var newIndex = from, oldIndex = i; newIndex >= rowOffset; newIndex--, oldIndex += width) {
                        newPixelArray[newIndex] = oldPixelArray[oldIndex];
                    }
                }
            }

            return newImageData;
        }

        if (this.info.flags === 2) { // 180
            new Uint32Array(imageData.data.buffer).reverse();
            return imageData;
        }

        return imageData;
    }

    getImageData(rotate = true) {
        const image = this._getImageData();
        const rotatedImage = rotate ? this.rotateIfRequired(image) : image;

        // In the decoding phase, each pixel is stored in 6 bytes in YCbCr 
        // and converted to 4 bytes RGBA ImageData, that means that in this moment about
        // (4 + 6) * width * height bytes of RAM are used.
        // 10 000 000 pixels corresponds to about 95 MB of RAM. If more we should
        // reset the page to free all the memory retained by YCbCr pixels.
        // (however this very measure doesn't help reduce the peak memory usage)
        if (image.width * image.height > 10000000) {
            this.reset();
        }

        return rotatedImage;
    }

    /**
     * Метод генерации изображения для общего случая (все 3 слоя) без разворота
     * @returns {ImageData}
     */
    _getImageData() {
        this.decode();
        var time = performance.now();
        //достаем маску
        if (!this.sjbz) {
            //если только фоновый слой
            if (this.bgimage) {
                return this.bgimage.getImage();
            }//это вряд ли может быть но на всякий случай   
            else if (this.fgimage) {
                return this.fgimage.getImage();
            } else {
                var emptyImage = new ImageData(this.info.width, this.info.height);
                emptyImage.data.fill(255);
                return emptyImage;
            }
        }
        if (!this.bgimage && !this.fgimage) {
            return this.sjbz.getImage(this.fgbz);
        }

        var fgscale, bgscale, fgpixelmap, bgpixelmap;

        function fakePixelMap(r, g, b) { // ??? нужно ли это вообще ??? Пока что не встречал таких примеров
            return {
                writePixel(index, pixelArray, pixelIndex) {
                    pixelArray[pixelIndex] = r;
                    pixelArray[pixelIndex | 1] = g;
                    pixelArray[pixelIndex | 2] = b;
                }
            }
        }

        if (this.bgimage) {
            //масштабы на случай если закодированы в более меньшем разрешении
            bgscale = Math.round(this.info.width / this.bgimage.info.width);
            bgpixelmap = this.bgimage.pixelmap;
        } else {
            bgscale = 1;
            bgpixelmap = fakePixelMap(255, 255, 255);
        }

        if (this.fgimage) {
            //масштабы на случай если закодированы в более меньшем разрешении
            fgscale = Math.round(this.info.width / this.fgimage.info.width);
            fgpixelmap = this.fgimage.pixelmap;
        } else {
            fgscale = 1;
            fgpixelmap = fakePixelMap(0, 0, 0);
        }


        var image;
        if (!this.fgbz) { // если нет палитры
            image = this.createImageFromMaskImageAndPixelMaps(
                this.sjbz.getMaskImage(),
                fgpixelmap,
                bgpixelmap,
                fgscale,
                bgscale
            );
        } else { // тут уже предполагается, что переднего плана нет, а только палитра (in DjVu_Tech_Primer it is so)
            image = this.createImageFromMaskImageAndBackgroundPixelMap(
                this.sjbz.getImage(this.fgbz, true),
                bgpixelmap,
                bgscale
            );
        }

        DjVu.IS_DEBUG && console.log("DataImage creating time = ", performance.now() - time);
        return image;
    }

    /**
     * Сборка изображения из маски и двух pixelmap (передний и задний план)
     * Оптимизированная версия с Uint32 и предварительным расчетом оффсетов
     */
    createImageFromMaskImageAndPixelMaps(maskImage, fgpixelmap, bgpixelmap, fgscale, bgscale) {
        const image = maskImage;
        const pixelArray = image.data;
        const pixelArray32 = new Uint32Array(pixelArray.buffer);
        
        const height = this.info.height;
        const width = this.info.width;
        const bgWidth = bgpixelmap.width;
        const fgWidth = fgpixelmap.width;
        
        // Предварительный расчет оффсетов для строк
        const bgRowOffsets = new Int32Array(height);
        const fgRowOffsets = new Int32Array(height);
        const bgScaleInv = 1 / bgscale;
        const fgScaleInv = 1 / fgscale;
        
        for (let i = 0; i < height; i++) {
            bgRowOffsets[i] = bgWidth * (i * bgScaleInv >> 0);
            fgRowOffsets[i] = fgWidth * (i * fgScaleInv >> 0);
        }
        
        // Предварительное вычисление цветов pixelmap в Uint32Array (ABGR).
        // Заменяет YCbCr→RGB-конвертацию на каждый из 22.8M пикселей простым чтением массива.
        // bgpixelmap обычно 1/6 разрешения (~633K px) → экономим ~22M повторных конвертаций.
        const tPre = performance.now();
        const bgUint32 = bgpixelmap.toUint32Array ? bgpixelmap.toUint32Array() : null;
        const fgUint32 = fgpixelmap.toUint32Array ? fgpixelmap.toUint32Array() : null;
        DjVu.IS_DEBUG && (bgUint32 || fgUint32) && console.log(`[composition] precompute Uint32: ${(performance.now() - tPre).toFixed(2)}ms`);

        // Проверяем есть ли writePixelFast для ускоренной записи
        const useFastWrite = !!(bgpixelmap.writePixelFast && fgpixelmap.writePixelFast);

        if (bgUint32 && fgUint32) {
            // Оптимальный режим: оба pixelmap предварительно вычислены — прямое чтение Uint32
            for (let i = 0; i < height; i++) {
                const bgRowOffset = bgRowOffsets[i];
                const fgRowOffset = fgRowOffsets[i];
                const dstRow = (height - 1 - i) * width;
                for (let j = 0; j < width; j++) {
                    const srcIdx = dstRow + j;
                    // R-канал: белый=255(bg), чёрный=0(fg/текст)
                    pixelArray32[srcIdx] = pixelArray32[srcIdx] & 0xFF
                        ? bgUint32[bgRowOffset + ((j * bgScaleInv) | 0)]
                        : fgUint32[fgRowOffset + ((j * fgScaleInv) | 0)];
                }
            }
        } else if (bgUint32 && useFastWrite) {
            // bg предварительно вычислен, fg использует writePixelFast (sparse — экономия меньше)
            for (let i = 0; i < height; i++) {
                const bgRowOffset = bgRowOffsets[i];
                const fgRowOffset = fgRowOffsets[i];
                const dstRow = (height - 1 - i) * width;
                for (let j = 0; j < width; j++) {
                    const srcIdx = dstRow + j;
                    if (pixelArray32[srcIdx] & 0xFF) {
                        pixelArray32[srcIdx] = bgUint32[bgRowOffset + ((j * bgScaleInv) | 0)];
                    } else {
                        fgpixelmap.writePixelFast(fgRowOffset + ((j * fgScaleInv) | 0), pixelArray32, srcIdx);
                    }
                }
            }
        } else if (useFastWrite) {
            // Быстрый режим с Uint32 (fallback без предварительного вычисления)
            for (let i = 0; i < height; i++) {
                const bgRowOffset = bgRowOffsets[i];
                const fgRowOffset = fgRowOffsets[i];
                const dstRow = (height - 1 - i) * width;
                for (let j = 0; j < width; j++) {
                    const srcIdx = dstRow + j;
                    if (pixelArray32[srcIdx] & 0xFF) {
                        bgpixelmap.writePixelFast(bgRowOffset + ((j * bgScaleInv) | 0), pixelArray32, srcIdx);
                    } else {
                        fgpixelmap.writePixelFast(fgRowOffset + ((j * fgScaleInv) | 0), pixelArray32, srcIdx);
                    }
                }
            }
        } else {
            // Стандартный режим
            for (let i = 0; i < height; i++) {
                const bgRowOffset = bgRowOffsets[i];
                const fgRowOffset = fgRowOffsets[i];
                let index = ((height - 1 - i) * width) << 2;

                for (let j = 0; j < width; j++) {
                    if (pixelArray[index]) {
                        bgpixelmap.writePixel(bgRowOffset + ((j * bgScaleInv) | 0), pixelArray, index);
                    } else {
                        fgpixelmap.writePixel(fgRowOffset + ((j * fgScaleInv) | 0), pixelArray, index);
                    }
                    index += 4;
                }
            }
        }

        return image;
    }

    /**
     * Сборка изображения из цветной маски и фона
     * Оптимизированная версия с Uint32
     */
    createImageFromMaskImageAndBackgroundPixelMap(coloredMaskImage, bgpixelmap, bgscale) {
        const pixelArray = coloredMaskImage.data;
        const pixelArray32 = new Uint32Array(pixelArray.buffer);
        
        const height = this.info.height;
        const width = this.info.width;
        const bgWidth = bgpixelmap.width;
        const bgScaleInv = 1 / bgscale;
        
        // Предварительный расчет оффсетов
        const bgRowOffsets = new Int32Array(height);
        for (let i = 0; i < height; i++) {
            bgRowOffsets[i] = bgWidth * (i * bgScaleInv >> 0);
        }
        
        const useFastWrite = !!bgpixelmap.writePixelFast;
        const whitePixel = 0xFFFFFFFF; // Белый непрозрачный
        
        if (useFastWrite) {
            for (let i = 0; i < height; i++) {
                const bgRowOffset = bgRowOffsets[i];
                const dstRow = (height - 1 - i) * width;

                for (let j = 0; j < width; j++) {
                    const idx = dstRow + j;
                    if (pixelArray32[idx] & 0xFF000000) {
                        bgpixelmap.writePixelFast(bgRowOffset + ((j * bgScaleInv) | 0), pixelArray32, idx);
                    } else {
                        pixelArray32[idx] = whitePixel;
                    }
                }
            }
        } else {
            for (let i = 0; i < height; i++) {
                const bgRowOffset = bgRowOffsets[i];
                let index = ((height - 1 - i) * width) << 2;

                for (let j = 0; j < width; j++) {
                    if (pixelArray[index | 3]) {
                        bgpixelmap.writePixel(bgRowOffset + ((j * bgScaleInv) | 0), pixelArray, index);
                    } else {
                        pixelArray[index | 3] = 255;
                    }
                    index += 4;
                }
            }
        }

        return coloredMaskImage;
    }

    decodeForeground() {
        if (this.fg44) {
            this.fgimage = new IWImage();
            var zp = new ZPDecoder(this.fg44.bs);
            this.fgimage.decodeChunk(zp, this.fg44.header);
            var pixelMapTime = performance.now();
            this.fgimage.createPixelmap();
            DjVu.IS_DEBUG && console.log("Foreground pixelmap creating time = ", performance.now() - pixelMapTime);
        }
    }

    /**
     * Decoding of the only first chunk was an experimental feature.
     * Now it's not used at all.
     */
    decodeBackground(isOnlyFirstChunk = false) {
        if (this.isBackgroundCompletelyDecoded || this.isFirstBgChunkDecoded && isOnlyFirstChunk) {
            return;
        }

        if (this.bg44arr.length) {
            this.bgimage = this.bgimage || new IWImage();
            var to = isOnlyFirstChunk ? 1 : this.bg44arr.length;
            var from = this.isFirstBgChunkDecoded ? 1 : 0;
            for (var i = from; i < to; i++) {
                var chunk = this.bg44arr[i];
                var zp = new ZPDecoder(chunk.bs);
                var time = performance.now();
                this.bgimage.decodeChunk(zp, chunk.header);
                DjVu.IS_DEBUG && console.log("Background chunk decoding time = ", performance.now() - time);
            }

            var pixelMapTime = performance.now();
            this.bgimage.createPixelmap();
            DjVu.IS_DEBUG && console.log("Background pixelmap creating time = ", performance.now() - pixelMapTime);

            if (isOnlyFirstChunk) {
                this.isFirstBgChunkDecoded = true;
            } else {
                this.isBackgroundCompletelyDecoded = true;
            }
        }
    }

    /**
     * Раскодирование всех 3 слоев изображения страницы, вызыват init()
     * @returns {DjVuPage}
     */
    decode() {
        if (this.decoded) {
            this.decodeBackground();
            return this;
        }
        this.init();

        var time = performance.now();
        this.sjbz ? this.sjbz.decode(this.djbz) : 0;
        DjVu.IS_DEBUG && console.log("Mask decoding time = ", performance.now() - time);

        time = performance.now();
        this.decodeForeground();
        DjVu.IS_DEBUG && console.log("Foreground decoding time = ", performance.now() - time);

        time = performance.now();
        this.decodeBackground();
        DjVu.IS_DEBUG && console.log("Background decoding time = ", performance.now() - time);

        this.decoded = true;
        return this;
    }

    /**
     * Фоновой слой
     * @returns {ImageData}
     */
    getBackgroundImageData() {
        this.decode();
        if (this.bg44arr.length) {
            this.bg44arr.forEach((chunk) => {
                var zp = new ZPDecoder(chunk.bs);
                this.bgimage.decodeChunk(zp, chunk.header);
            }
            );
            return this.bgimage.getImage();
        } else {
            return null;
        }
    }

    /**
     * @returns {ImageData}
     */
    getForegroundImageData() {
        this.decode();
        if (this.fg44) {
            this.fgimage = new IWImage();
            var zp = new ZPDecoder(this.fg44.bs);
            this.fgimage.decodeChunk(zp, this.fg44.header);
            return this.fgimage.getImage();
        } else {
            return null;
        }
    }

    /** @return {ImageData} */
    getMaskImageData() {
        this.decode();
        return this.sjbz && this.sjbz.getImage(this.fgbz);
    }

    getText() {
        this.init();
        return this.text ? this.text.getText() : "";
    }

    /** @returns {?import('./chunks/DjVuText').RawTextZone} */
    getPageTextZone() { // returns the top text zone of the whole page (which contains nested zones)
        this.init();
        return this.text ? this.text.getPageZone() : null;
    }

    /** @returns {?Array<import('./chunks/DjVuText').TextZoneF} */
    getNormalizedTextZones() { // returns a flat array of zones without nested zones
        this.init();
        return this.text ? this.text.getNormalizedZones() : null;
    }

    toString() {
        this.init();
        var str = this.iffchunks.reduce((str, chunk) => str + chunk.toString(), '');
        return super.toString(str);
    }
}
