import { BlobReader, ZipReader, BlobWriter } from '@zip.js/zip.js';
import { readFile } from 'fs/promises';
import { existsSync } from 'fs';

/**
 * Service for extracting individual book files from ZIP archives (INPX library archives).
 */
export const archiveService = {
  /**
   * Find the archive file on disk. Tries .zip first, then .7z.
   * Returns the full path or null if not found.
   */
  findArchivePath(archivesPath: string, folder: string): string | null {
    const zipPath = `${archivesPath}/${folder}.zip`;
    if (existsSync(zipPath)) return zipPath;

    // 7z support can be added later
    // const szPath = `${archivesPath}/${folder}.7z`;
    // if (existsSync(szPath)) return szPath;

    return null;
  },

  /**
   * Extract a single file from a ZIP archive and return its contents as a Buffer.
   */
  async extractFile(
    archivesPath: string,
    folder: string,
    fileName: string,
    extension: string
  ): Promise<Buffer> {
    const archivePath = this.findArchivePath(archivesPath, folder);
    if (!archivePath) {
      throw new Error(`Archive not found: ${folder} in ${archivesPath}`);
    }

    if (archivePath.endsWith('.zip')) {
      return this.extractFromZip(archivePath, fileName, extension);
    }

    throw new Error(`Unsupported archive format: ${archivePath}`);
  },

  /**
   * Extract a specific file from a ZIP archive.
   */
  async extractFromZip(zipPath: string, fileName: string, extension: string): Promise<Buffer> {
    const data = await readFile(zipPath);
    const blob = new Blob([data]);
    const reader = new ZipReader(new BlobReader(blob));

    try {
      const entries = await reader.getEntries();
      const targetName = `${fileName}.${extension}`;

      // Try exact match first
      let entry = entries.find((e) => e.filename === targetName);

      // If not found, try case-insensitive
      if (!entry) {
        const lower = targetName.toLowerCase();
        entry = entries.find((e) => e.filename.toLowerCase() === lower);
      }

      // Also try matching just by fileName (without extension) in case extension differs
      if (!entry) {
        entry = entries.find((e) => {
          const nameWithoutExt = e.filename.replace(/\.[^.]+$/, '');
          return nameWithoutExt === fileName;
        });
      }

      if (!entry || entry.directory) {
        throw new Error(`File "${targetName}" not found in archive ${zipPath}`);
      }

      const writer = new BlobWriter();
      const resultBlob = await (entry as any).getData(writer);
      const arrayBuffer = await resultBlob.arrayBuffer();
      return Buffer.from(arrayBuffer);
    } finally {
      await reader.close();
    }
  },

  /**
   * Check if a file exists in the archive.
   */
  async fileExists(
    archivesPath: string,
    folder: string,
    fileName: string,
    extension: string
  ): Promise<boolean> {
    const archivePath = this.findArchivePath(archivesPath, folder);
    if (!archivePath) return false;

    try {
      const data = await readFile(archivePath);
      const blob = new Blob([data]);
      const reader = new ZipReader(new BlobReader(blob));

      try {
        const entries = await reader.getEntries();
        const targetName = `${fileName}.${extension}`;
        return entries.some(
          (e) => e.filename === targetName || e.filename.toLowerCase() === targetName.toLowerCase()
        );
      } finally {
        await reader.close();
      }
    } catch {
      return false;
    }
  },
};
