/**
 * Verifies direct book files are served as streamable paths, not buffers, and
 * cannot escape configured storage roots.
 */

import { createReadStream, existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { execFileSync } from 'child_process';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Book } from '@/types';

function assertSmoke(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`[book-file-stream-smoke] ${message}`);
}

async function countStreamBytes(filePath: string): Promise<number> {
  return countReadableBytes(createReadStream(filePath, { highWaterMark: 64 * 1024 }));
}

async function countReadableBytes(stream: NodeJS.ReadableStream): Promise<number> {
  return new Promise((resolve, reject) => {
    let total = 0;
    stream.on('data', (chunk: Buffer | string) => {
      total += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length;
    });
    stream.on('end', () => resolve(total));
    stream.on('error', reject);
  });
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'book-lib-file-stream-'));
  const dataDir = join(root, 'data');
  const dbPath = join(dataDir, 'library.db');
  process.env.DATA_DIR = dataDir;
  process.env.DATABASE_PATH = dbPath;

  try {
    await import('./create-db');
    const { closeDb } = await import('../src/libs/database');
    const { bookFileService, BookFileServiceError } = await import('../src/services/bookFileService');
    const { sourceService } = await import('../src/services/sourceService');
    const booksDir = join(dataDir, 'library-files');
    const bookPath = join(booksDir, 'streamed.fb2');
    const outsidePath = join(root, 'outside.fb2');
    const size = 2 * 1024 * 1024 + 17;

    try {
      mkdirSync(booksDir, { recursive: true });
      writeFileSync(bookPath, Buffer.alloc(size, 0x61));
      writeFileSync(outsidePath, 'private');

      const directBook = {
        id: 1,
        title: 'Потоковая книга',
        primaryFilePath: bookPath,
        primaryFormat: 'FB2',
      } as Book;
      const payload = await bookFileService.getBookFilePayload(directBook);
      assertSmoke(payload.kind === 'file', 'direct file was buffered instead of streamed');
      assertSmoke(payload.size === size, `expected size ${size}, got ${payload.size}`);
      assertSmoke(existsSync(payload.filePath), 'stream path does not exist');
      assertSmoke(await countStreamBytes(payload.filePath) === size, 'streamed byte count differs');

      const filesystemSource = sourceService.create('filesystem', 'stream smoke', { root_path: booksDir }).source;
      assertSmoke(filesystemSource, 'filesystem source was not created');
      const virtualFilesystemBook = {
        ...directBook,
        primaryFilePath: `fs://${filesystemSource.id}/streamed.fb2`,
      };
      const virtualPayload = await bookFileService.getBookFilePayload(virtualFilesystemBook);
      assertSmoke(virtualPayload.kind === 'stream', 'virtual filesystem file was buffered instead of streamed');
      assertSmoke(virtualPayload.size === size, 'virtual filesystem stream size differs');
      assertSmoke(await countReadableBytes(virtualPayload.stream) === size, 'virtual filesystem byte count differs');

      const archivesDir = join(root, 'archives');
      const inpxFile = join(root, 'sample.inpx');
      const epubContent = Buffer.alloc(512 * 1024 + 31, 0x62);
      const fb2Content = Buffer.from('<?xml version="1.0"?><FictionBook><body><section><p>Smoke</p></section></body></FictionBook>');
      const imageContent = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x04, 0x00, 0x00]);
      const fb2WithImageContent = Buffer.from(
        '<?xml version="1.0"?><FictionBook xmlns:l="http://www.w3.org/1999/xlink"><body><section><image l:href="#image1.jpg"/></section></body></FictionBook>',
      );
      mkdirSync(archivesDir, { recursive: true });
      writeFileSync(inpxFile, 'placeholder');
      const { ZipWriter, BlobWriter, Uint8ArrayReader } = await import('@zip.js/zip.js');
      const zipWriter = new ZipWriter(new BlobWriter('application/zip'));
      await zipWriter.add('book.epub', new Uint8ArrayReader(epubContent));
      await zipWriter.add('book.fb2', new Uint8ArrayReader(fb2Content));
      await zipWriter.add('book-images.fb2', new Uint8ArrayReader(fb2WithImageContent));
      const zipBlob = await zipWriter.close();
      writeFileSync(join(archivesDir, 'part.zip'), Buffer.from(await zipBlob.arrayBuffer()));

      const imagesDir = join(archivesDir, 'images');
      mkdirSync(imagesDir, { recursive: true });
      const imagesWriter = new ZipWriter(new BlobWriter('application/zip'));
      await imagesWriter.add('book-images/image1', new Uint8ArrayReader(imageContent));
      const imagesBlob = await imagesWriter.close();
      writeFileSync(join(imagesDir, 'part.zip'), Buffer.from(await imagesBlob.arrayBuffer()));

      const coverContent = imageContent;
      const coverArchive = join(archivesDir, 'covers.zip');
      const coverWriter = new ZipWriter(new BlobWriter('application/zip'));
      await coverWriter.add('cover-smoke.jpg', new Uint8ArrayReader(coverContent));
      const coverBlob = await coverWriter.close();
      writeFileSync(coverArchive, Buffer.from(await coverBlob.arrayBuffer()));

      const coversDir = join(archivesDir, 'covers');
      mkdirSync(coversDir, { recursive: true });
      const folderCoverWriter = new ZipWriter(new BlobWriter('application/zip'));
      await folderCoverWriter.add('book.fb2', new Uint8ArrayReader(coverContent));
      const folderCoverBlob = await folderCoverWriter.close();
      writeFileSync(join(coversDir, 'part.zip'), Buffer.from(await folderCoverBlob.arrayBuffer()));

      const inpxSource = sourceService.create('inpx', 'INPX stream smoke', {
        inpx_file: inpxFile,
        archives_path: archivesDir,
        covers_archive: coverArchive,
      }).source;
      assertSmoke(inpxSource, 'INPX source was not created');
      const { InpxImporter } = await import('../src/services/importers/inpxImporter');
      const cover = await new InpxImporter().getCover(inpxSource.config, {
        title: 'Cover smoke',
        authors: [],
        format: 'fb2',
        filePath: 'inpx://0/part/book.fb2',
        sourceMetadata: { libId: 'cover-smoke' },
      });
      assertSmoke(cover?.equals(coverContent), 'INPX cover ZIP content differs');
      const { readCoverFromArchive } = await import('../src/services/inpxCoverService');
      const folderCover = await readCoverFromArchive(coversDir, 'part', 'book.fb2');
      assertSmoke(folderCover?.equals(coverContent), 'INPX per-folder cover ZIP content differs');
      const inpxBook = {
        ...directBook,
        primaryFilePath: `inpx://${inpxSource.id}/part/book.epub`,
        primaryFormat: 'EPUB' as Book['primaryFormat'],
      };
      const inpxPayload = await bookFileService.getBookFilePayload(inpxBook);
      assertSmoke(inpxPayload.kind === 'stream', 'INPX EPUB was buffered instead of streamed');
      assertSmoke(inpxPayload.size === epubContent.length, 'INPX ZIP stream size differs');
      assertSmoke(await countReadableBytes(inpxPayload.stream) === epubContent.length, 'INPX ZIP byte count differs');

      const zipFb2Book = {
        ...directBook,
        primaryFilePath: `inpx://${inpxSource.id}/part/book.fb2`,
        primaryFormat: 'FB2' as Book['primaryFormat'],
      };
      const zipFb2Payload = await bookFileService.getBookFilePayload(zipFb2Book);
      assertSmoke(zipFb2Payload.kind === 'buffer', 'INPX FB2 ZIP fallback was not buffered');
      assertSmoke(zipFb2Payload.content.equals(fb2Content), 'INPX FB2 ZIP content differs');

      const imageFb2Book = {
        ...directBook,
        primaryFilePath: `inpx://${inpxSource.id}/part/book-images.fb2`,
        primaryFormat: 'FB2' as Book['primaryFormat'],
      };
      const imageFb2Payload = await bookFileService.getBookFilePayload(imageFb2Book);
      assertSmoke(imageFb2Payload.kind === 'buffer', 'INPX FB2 image fallback was not buffered');
      const restoredFb2 = imageFb2Payload.content.toString('utf-8');
      assertSmoke(restoredFb2.includes('binary id="image1.jpg" content-type="image/jpeg"'), 'INPX illustration was not embedded');
      assertSmoke(restoredFb2.includes(imageContent.toString('base64')), 'INPX illustration bytes differ');

      const sevenZInputDir = join(root, 'seven-z-input');
      const pdfContent = Buffer.alloc(256 * 1024 + 19, 0x63);
      mkdirSync(sevenZInputDir, { recursive: true });
      writeFileSync(join(sevenZInputDir, 'book.pdf'), pdfContent);
      writeFileSync(join(sevenZInputDir, 'book.fb2'), fb2Content);
      const { path7za } = await import('7zip-bin');
      execFileSync(path7za, ['a', '-t7z', join(archivesDir, 'seven.7z'), 'book.pdf', 'book.fb2'], {
        cwd: sevenZInputDir,
        windowsHide: true,
      });
      const sevenZBook = {
        ...directBook,
        primaryFilePath: `inpx://${inpxSource.id}/seven/book.pdf`,
        primaryFormat: 'PDF' as Book['primaryFormat'],
      };
      const sevenZPayload = await bookFileService.getBookFilePayload(sevenZBook);
      assertSmoke(sevenZPayload.kind === 'stream', 'INPX PDF from 7z was buffered instead of streamed');
      assertSmoke(sevenZPayload.size === undefined, '7z stream unexpectedly reported an unverified size');
      assertSmoke(await countReadableBytes(sevenZPayload.stream) === pdfContent.length, 'INPX 7z byte count differs');

      const sevenZFb2Book = {
        ...directBook,
        primaryFilePath: `inpx://${inpxSource.id}/seven/book.fb2`,
        primaryFormat: 'FB2' as Book['primaryFormat'],
      };
      const sevenZFb2Payload = await bookFileService.getBookFilePayload(sevenZFb2Book);
      assertSmoke(sevenZFb2Payload.kind === 'buffer', 'INPX FB2 7z fallback was not buffered');
      assertSmoke(sevenZFb2Payload.content.equals(fb2Content), 'INPX FB2 7z content differs');

      const outsideBook = { ...directBook, primaryFilePath: outsidePath };
      try {
        await bookFileService.getBookFilePayload(outsideBook);
        throw new Error('outside path was accepted');
      } catch (error) {
        assertSmoke(error instanceof BookFileServiceError && error.status === 400, 'outside path was not rejected');
      }

      console.log(`[book-file-stream-smoke] ok: local, filesystem, INPX ZIP and INPX 7z files streamed; FB2 and cover fallbacks verified`);
    } finally {
      const { closeInpxCoverArchives } = await import('../src/services/inpxCoverService');
      await closeInpxCoverArchives();
      closeDb();
    }
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
