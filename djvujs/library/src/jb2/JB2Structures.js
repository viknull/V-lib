export class Bitmap {
    constructor(width, height) {
        var length = Math.ceil(width * height / 8); // число байт необходимых для кодировки черно-белого изображения
        this.height = height;
        this.width = width;
        this.innerArray = new Uint8Array(length);
    }

    getBits(i, j, bitNumber) {
        if (!this.hasRow(i) || j >= this.width) {
            return 0;
        }
        if (j < 0) {
            bitNumber += j;
            j = 0;
        }
        var tmp = i * this.width + j;
        var index = tmp >> 3;
        var bitIndex = tmp & 7;
        var mask = 32768 >>> bitIndex;
        var twoBytes = ((this.innerArray[index] << 8) | (this.innerArray[index + 1] || 0));
        var existingBits = this.width - j;
        var border = bitNumber < existingBits ? bitNumber : existingBits;
        for (var k = 1; k < border; k++) {
            mask |= 32768 >>> (bitIndex + k)
        }
        return (twoBytes & mask) >>> (16 - bitIndex - bitNumber);
    }

    get(i, j) {
        if (!this.hasRow(i) || j < 0 || j >= this.width) {
            return 0;
        }
        var tmp = i * this.width + j;
        var index = tmp >> 3;
        var bitIndex = tmp & 7;
        var mask = 128 >> bitIndex;
        return (this.innerArray[index] & mask) ? 1 : 0;
    }

    // Bounds-free version for hot loops where i/j are guaranteed in range
    getUnsafe(i, j) {
        var tmp = i * this.width + j;
        return (this.innerArray[tmp >> 3] & (128 >> (tmp & 7))) ? 1 : 0;
    }

    set(i, j) { // сделать "пиксель" черным
        var tmp = i * this.width + j;
        var index = tmp >> 3;
        var bitIndex = tmp & 7;
        var mask = 128 >> bitIndex;
        this.innerArray[index] |= mask;
        return;
    }

    hasRow(r) {
        return r >= 0 && r < this.height;
    }

    removeEmptyEdges() {
        // Single-pass: find min/max row and col with set bits
        var minRow = this.height, maxRow = -1;
        var minCol = this.width, maxCol = -1;

        for (var i = 0; i < this.height; i++) {
            for (var j = 0; j < this.width; j++) {
                if (this.getUnsafe(i, j)) {
                    if (i < minRow) minRow = i;
                    if (i > maxRow) maxRow = i;
                    if (j < minCol) minCol = j;
                    if (j > maxCol) maxCol = j;
                }
            }
        }

        if (maxRow < 0) return this; // empty bitmap

        var newWidth = maxCol - minCol + 1;
        var newHeight = maxRow - minRow + 1;

        if (newWidth === this.width && newHeight === this.height) return this;

        var newBitMap = new Bitmap(newWidth, newHeight);
        for (var i = 0; i < newHeight; i++) {
            for (var j = 0; j < newWidth; j++) {
                if (this.getUnsafe(minRow + i, minCol + j)) {
                    newBitMap.set(i, j);
                }
            }
        }
        return newBitMap;
    }
}

export class NumContext {
    constructor() {
        this.ctx = [0];
        this._left = null;
        this._right = null;
    }

    get left() {
        if (!this._left) {
            this._left = new NumContext();
        }
        return this._left;
    }

    get right() {
        if (!this._right) {
            this._right = new NumContext();
        }
        return this._right;
    }
}

// структура для вычисления позиции символов на картинке
export class Baseline {
    constructor() {
        this.arr = new Array(3);
        this.fill(0); // на всякий случай заполняем нулями, хотя вообще это не должно быть нужно
        this.index = -1;
    }

    add(val) {
        if (++this.index === 3) {
            this.index = 0;
        }
        this.arr[this.index] = val;
    }

    getVal() { // возвращает медианное значение
        if (this.arr[0] >= this.arr[1] && this.arr[0] <= this.arr[2]
            || this.arr[0] <= this.arr[1] && this.arr[0] >= this.arr[2]) {
            return this.arr[0];
        }
        else if (this.arr[1] >= this.arr[0] && this.arr[1] <= this.arr[2]
            || this.arr[1] <= this.arr[0] && this.arr[1] >= this.arr[2]) {
            return this.arr[1];
        } else {
            return this.arr[2];
        }
    }

    fill(val) { // инициализируем все 3 значения положением 1 символа на строке (и пока не будет добавлено еще 2, это значение и будет медианным)
        this.arr[0] = this.arr[1] = this.arr[2] = val;
    }
}