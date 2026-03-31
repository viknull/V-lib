import IWDecoder from './IWDecoder';
import { LazyPixelmap, Pixelmap } from './IWStructures';
import DjVu from '../DjVu';

export default class IWImage {
    constructor() {
        this.info = null;
        this.pixelmap = null;
        this.resetCodecs();
    }

    resetCodecs() {
        this.ycodec = new IWDecoder();
        this.crcodec = this.crcodec ? new IWDecoder() : null;
        this.cbcodec = this.cbcodec ? new IWDecoder() : null;
        this.cslice = 0; // current slice
    }

    decodeChunk(zp, header) {
        if (!this.info) {
            this.info = header;
            if (!header.grayscale) {
                this.crcodec = new IWDecoder();
                this.cbcodec = new IWDecoder();
            }
        } else {
            this.info.slices = header.slices;
        }

        for (var i = 0; i < this.info.slices; i++) {
            this.cslice++;
            this.ycodec.decodeSlice(zp, header);
            if (this.crcodec && this.cbcodec && this.cslice > this.info.delayInit) {
                this.cbcodec.decodeSlice(zp, header);
                this.crcodec.decodeSlice(zp, header);
            }
        }
    }

    createPixelmap() {
        var time = performance.now();

        var ybitmap = this.ycodec.getBytemap();
        var cbbitmap = this.cbcodec ? this.cbcodec.getBytemap() : null;
        var crbitmap = this.crcodec ? this.crcodec.getBytemap() : null;

        var pixelMapTime = performance.now();

        this.pixelmap = new LazyPixelmap(ybitmap, cbbitmap, crbitmap);

        DjVu.IS_DEBUG && console.log('Pixelmap constructor time = ', performance.now() - pixelMapTime);
        DjVu.IS_DEBUG && console.log('IWImage.createPixelmap time = ', performance.now() - time);

        // do it just to release RAM retained by IWBlocks
        // In practice, this function is never called twice without full reset of the page.
        // So technically we could just remove codecs (without create new objects)
        this.resetCodecs();
    }

    /**
     * @returns {ImageData}
     */
    getImage() {
        const time = performance.now();
        if (!this.pixelmap) this.createPixelmap();

        const width = this.info.width;
        const height = this.info.height;
        const image = new ImageData(width, height);

        // Оптимизация: используем Uint32Array для групповой обработки пикселей
        const pixelArray32 = new Uint32Array(image.data.buffer);
        const pixelmap = this.pixelmap;
        const pixelmapWidth = pixelmap.width;

        const processRow = (i) => {
            const rowOffset = i * pixelmapWidth;
            let pixelIndex = ((height - i - 1) * width);
            
            // Используем writePixelFast если доступен
            if (pixelmap.writePixelFast) {
                for (let j = 0; j < width; j++) {
                    pixelmap.writePixelFast(rowOffset + j, pixelArray32, pixelIndex + j);
                }
            } else {
                // Fallback на обычный метод
                for (let j = 0; j < width; j++) {
                    pixelmap.writePixel(rowOffset + j, image.data, (pixelIndex + j) << 2);
                    image.data[((pixelIndex + j) << 2) | 3] = 255;
                }
            }
        }

        for (let i = 0; i < height; i++) {
            processRow(i);
        }

        DjVu.IS_DEBUG && console.log('IWImage.getImage time = ', performance.now() - time);
        return image;
    }
}