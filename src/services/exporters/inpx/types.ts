export interface ExportOptions {
  outputDir: string;
  libraryId?: number;
  /** `database` creates a temporary consistent SQLite copy; needs disk space ≈ catalog DB. */
  snapshotMode?: 'watermark' | 'database';
  batchSize?: number;
  sourceLib?: string;
  includeFiles?: boolean;
  includeCovers?: boolean;
  includeAnnotations?: boolean;
  onProgress?: (done: number, total: number, stage: string, event?: ExportProgressEvent) => void;
  shouldCancel?: () => boolean;
}

export interface ExportProgressEvent {
  phase: 'snapshot' | 'scan' | 'stage-file' | 'pack-files' | 'pack-covers' | 'write-annotations' | 'pack-annotations' | 'pack-inpx' | 'cleanup';
  group?: string;
  currentFile?: string;
  groupDone?: number;
  groupTotal?: number;
  percent?: number;
}

export interface ExportResult {
  totalBooks: number;
  totalFiles: number;
  totalCovers: number;
  totalAnnotations: number;
  skippedFiles: number;
  outputDir: string;
  durationMs: number;
}

export interface InpxExportBookRow {
  id: number;
  title: string;
  year: number | null;
  rating: number | null;
  description: string | null;
  cover_path: string | null;
  language: string | null;
  authors_raw: string | null;
  genre_codes: string | null;
  keywords: string | null;
  series_name: string | null;
  series_index: number | null;
  format: string | null;
  file_path: string | null;
  file_size: number | null;
  source_id: number | null;
  source_type: string | null;
  source_config: string | null;
}

export interface InpxCoverEntry {
  libId: string;
  path: string;
}

export interface InpxAnnotationEntry {
  libId: string;
  format: string;
  description: string;
}

export interface InpxFileEntry {
  src: string;
  name: string;
  temp: boolean;
}
