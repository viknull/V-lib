import type { InpxInpCheckpoint, SourceConfig } from '@/types/library';
import type { Readable } from 'stream';

/**
 * Imported book — intermediate representation from any source
 * before being saved to the books table
 */
export interface ImportedBook {
  // Core metadata
  title: string;
  authors: string[];         // Full author names
  year?: number;
  description?: string;
  isbn?: string;
  language?: string;         // Language code (ru, en, de...)
  publisher?: string;
  series?: string;
  seriesIndex?: number;
  pages?: number;
  rating?: number;
  ratingCount?: number;

  // Classification
  genres?: string[];         // Genre display names
  genreGroups?: string[];    // Genre group names
  genreFb2Codes?: string[];  // Original FB2 genre codes (parallel to genres[], INPX only)
  keywords?: string[];       // Keywords from source (merged into tags during import)
  subjects?: string[];

  // File info
  format: string;            // fb2, epub, pdf...
  filePath: string;          // Real or virtual path
  fileSize?: number;
  md5?: string;              // MD5 hash of file content

  // Cover
  coverData?: Buffer;        // Cover image data (will be saved to disk)
  coverPath?: string;        // If cover is already on disk

  // Source-specific metadata (stored in book_source_* tables)
  sourceMetadata?: Record<string, any>;
}

/**
 * Validation result for source configuration
 */
export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  stats?: {
    totalBooks?: number;
    totalFiles?: number;
    totalSize?: number;
  };
}

/**
 * Scan options for import
 */
export interface ScanOptions {
  /** Skip books that are already imported (by content hash check) */
  incremental?: boolean;
  /** Maximum number of books to import (0 = unlimited) */
  limit?: number;
  /** Filter by language */
  languages?: string[];
  /** Filter by format */
  formats?: string[];
  /** Callback for progress updates */
  onProgress?: (processed: number, total: number) => void;
  /** Callback for human-readable stage description (shown in UI) */
  onStage?: (message: string) => void;
  /** Persist a source checkpoint after the consumer has committed pending books. */
  onCheckpoint?: (checkpoint: ImportCheckpoint) => Promise<void>;
}

export interface ImportScanPlan {
  sourceType: string;
  mode: 'delta' | 'bulk';
  isEmpty: boolean;
  totalItems?: number;
  summary?: string;
  /**
   * Checkpoints proven safe during a read-only preflight. The runner persists
   * them before deciding whether the bulk writer is needed at all.
   */
  preflightCheckpoints?: ImportCheckpoint[];
}

export interface InpxEntryCheckpoint extends Omit<InpxInpCheckpoint, 'lastJobId'> {
  type: 'inpx-entry';
}

export type ImportCheckpoint = InpxEntryCheckpoint;

/**
 * Options for getFileContent
 */
export interface FileContentOptions {
  /**
   * Include cover image in the output (e.g. embed in FB2).
   * Default: false — omit cover for faster inline reading.
   * Set to true when the user is downloading the file.
   */
  includeCover?: boolean;
}

/**
 * A lazily readable book file. `size` is omitted when the source cannot
 * determine it without extracting the entry first (for example, 7z).
 */
export interface FileContentStream {
  stream: Readable;
  size?: number;
}

/**
 * Base interface for all importers
 */
export interface BookImporter {
  /** Source type this importer handles */
  readonly type: string;

  /** Validate source configuration */
  validate(config: SourceConfig): Promise<ValidationResult>;

  /** Cheap source-specific preflight performed before bulk writer setup. */
  prepareScan?(sourceId: number, config: SourceConfig, options?: ScanOptions): Promise<ImportScanPlan>;

  /**
   * Scan source and yield imported books one by one.
   * Generator pattern allows processing large collections without loading all into memory.
   */
  scan(
    sourceId: number,
    config: SourceConfig,
    options?: ScanOptions,
    plan?: ImportScanPlan,
  ): AsyncGenerator<ImportedBook, void, undefined>;

  /**
   * Get file content stream for reading.
   * Used for lazy extraction (e.g., extracting from ZIP archive on demand).
   */
  getFileContent(config: SourceConfig, filePath: string, options?: FileContentOptions): Promise<Buffer>;

  /**
   * Open a book file without materializing it in memory.
   *
   * Importers may return null when the requested format needs a whole-file
   * transformation first, such as restoring FB2 binary images.
   */
  getFileStream?(config: SourceConfig, filePath: string, options?: FileContentOptions): Promise<FileContentStream | null>;

  /**
   * Get cover image for a book.
   * Returns null if no cover available.
   */
  getCover(config: SourceConfig, book: ImportedBook): Promise<Buffer | null>;
}
