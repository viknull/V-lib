import { createHash } from 'crypto';
import { readFile } from 'fs/promises';
import { parentPort } from 'worker_threads';
import { extractMetadata } from '@/services/extractors';
import type {
  FilesystemExtractedMetadata,
  FilesystemMetadataWorkerRequest,
  FilesystemMetadataWorkerResponse,
} from './filesystemMetadataWorkerTypes';

if (!parentPort) throw new Error('Filesystem metadata worker requires a parent port');
// The tsx runtime may unref its loader port after module evaluation. Keep the
// application port referenced so one worker can process the whole task queue.
parentPort.ref();

function serializableMetadata(metadata: Awaited<ReturnType<typeof extractMetadata>>): FilesystemExtractedMetadata {
  return {
    title: metadata.title || undefined,
    authors: metadata.authors || [],
    subjects: metadata.subjects || [],
    date: metadata.date || undefined,
    isbn: metadata.isbn || undefined,
    language: metadata.language || undefined,
    description: metadata.description || undefined,
    publisher: metadata.publisher || undefined,
    pageCount: metadata.pageCount || undefined,
    series: metadata.series || undefined,
    coverSavedPath: metadata.coverSavedPath || undefined,
  };
}

parentPort.on('message', async (task: FilesystemMetadataWorkerRequest) => {
  const response: FilesystemMetadataWorkerResponse = { id: task.id };
  try {
    const buffer = await readFile(task.filePath);
    const md5 = createHash('md5').update(buffer).digest('hex');
    try {
      const file = new File([new Blob([buffer])], task.fileName, { type: task.mimeType });
      const extracted = await extractMetadata(file, {
        filePath: task.filePath,
        coversPath: task.coversPath,
        buffer,
        profile: 'import-fast',
        skipCover: task.skipCover,
      });
      response.result = { md5, metadata: serializableMetadata(extracted) };
    } catch (error) {
      response.result = {
        md5,
        extractionError: error instanceof Error ? error.message : String(error),
      };
    }
  } catch (error) {
    response.error = error instanceof Error ? error.message : String(error);
  }
  parentPort!.postMessage(response);
});
