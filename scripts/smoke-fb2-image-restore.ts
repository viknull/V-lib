import assert from 'node:assert/strict';
import { embedFb2Images } from '@/services/inpxImageRestoreService';

const ascii = (value: string): Buffer => Buffer.from(value, 'ascii');
const image = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9]);
const encodedImage = image.toString('base64');

function testWindows1251Preserved(): void {
  // "Привет, мир" in Windows-1251. Keeping this fixture byte-based makes the
  // regression independent from iconv packages.
  const russianText = Buffer.from([
    0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, 0x2c, 0x20, 0xec, 0xe8, 0xf0,
  ]);
  const source = Buffer.concat([
    ascii('<?xml version="1.0" encoding="windows-1251"?>\n<FictionBook><body><section><p>'),
    russianText,
    ascii('</p><image l:href="#image1.jpg"/></section></body><binary id="image1.jpg"></binary></FictionBook>'),
  ]);

  const result = embedFb2Images(source, new Map([['image1', image]]));
  assert.notStrictEqual(result, source, 'matching image must produce a new payload');
  assert.notEqual(result.indexOf(russianText), -1, 'Windows-1251 text bytes must remain unchanged');
  assert.equal(result.indexOf(Buffer.from([0xef, 0xbf, 0xbd])), -1, 'UTF-8 replacement bytes must not appear');
  assert.match(result.subarray(0, 100).toString('ascii'), /encoding="windows-1251"/i);
  assert.ok(result.includes(ascii(encodedImage)), 'image must be embedded as base64');

  const decoded = new TextDecoder('windows-1251', { fatal: true }).decode(result);
  assert.ok(decoded.includes('Привет, мир'));
  assert.ok(!decoded.includes('пїЅ'));
}

function testUtf8MissingBinaryIsAppended(): void {
  const source = Buffer.from(
    '<?xml version="1.0" encoding="utf-8"?>\n'
      + '<FictionBook><body><section><p>Русский текст</p>'
      + '<image l:href="#cover.jpeg"/></section></body></FictionBook>',
    'utf8',
  );

  const result = embedFb2Images(source, new Map([['cover', image]]));
  const text = result.toString('utf8');
  assert.ok(text.includes('Русский текст'));
  assert.ok(text.includes(`<binary id="cover.jpeg" content-type="image/jpeg">${encodedImage}</binary>`));
  assert.ok(text.indexOf('<binary') < text.indexOf('</FictionBook>'));
}

function testUnchangedPayloadAvoidsCopy(): void {
  const source = Buffer.from(
    '<?xml version="1.0" encoding="utf-8"?><FictionBook>'
      + '<binary id="image1.jpg" content-type="image/jpeg">already-filled</binary>'
      + '</FictionBook>',
    'utf8',
  );

  const result = embedFb2Images(source, new Map([['image1', image]]));
  assert.strictEqual(result, source, 'an already complete FB2 must not be copied');
}

function testUtf16FallbackNormalizesDeclaration(): void {
  const xml = '<?xml version="1.0" encoding="utf-16"?>'
    + '<FictionBook><body><p>Текст UTF-16</p><image l:href="#cover.jpg"/></body>'
    + '<binary id="cover.jpg"></binary></FictionBook>';
  const source = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]);

  const result = embedFb2Images(source, new Map([['cover', image]]));
  const text = result.toString('utf8');
  assert.match(text, /encoding="utf-8"/i);
  assert.ok(text.includes('Текст UTF-16'));
  assert.ok(text.includes(encodedImage));
}

function benchmarkBytePath(): number {
  const source = Buffer.concat([
    ascii('<?xml version="1.0" encoding="windows-1251"?><FictionBook><body>'),
    Buffer.alloc(2 * 1024 * 1024, 0x20),
    ascii('<image l:href="#cover.jpg"/></body></FictionBook>'),
  ]);
  const startedAt = performance.now();
  const result = embedFb2Images(source, new Map([['cover', image]]));
  const durationMs = performance.now() - startedAt;
  assert.ok(result.length > source.length);
  return durationMs;
}

testWindows1251Preserved();
testUtf8MissingBinaryIsAppended();
testUnchangedPayloadAvoidsCopy();
testUtf16FallbackNormalizesDeclaration();
const durationMs = benchmarkBytePath();

console.log(`FB2 image restore smoke tests passed (2 MiB byte path: ${durationMs.toFixed(1)}ms)`);
