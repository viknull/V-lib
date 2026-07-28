// ─── Source types ─────────────────────────────────────────────────────────────

export type SourceType = 'filesystem' | 'inpx' | 'flib' | 'libgen' | 'catalog_db' | 'upload';

export interface FilesystemSourceConfig {
  root_path: string;
  covers_path?: string;
  recursive?: boolean;
}

export interface InpxSourceConfig {
  inpx_file: string;
  archives_path: string;
  /** Legacy owner for /api/libraries/{slug}/inpx-sources compatibility. */
  library_id?: number;
  covers_archive?: string;
  /** Directory containing per-folder cover archives ({folder}.zip/.7z with {filename} entries in JXL format). Defaults to {archives_path}/covers */
  covers_path?: string;
  /** Directory containing per-folder image archives ({folder}.zip with {bookId}/{imageName} entries, no extension). Defaults to {archives_path}/images */
  images_path?: string;
  /** Optional metadata locations. When omitted they are auto-detected next to INPX or in `etc`. */
  annotations_path?: string;
  reviews_path?: string;
  compilations_path?: string;
  authors_path?: string;
  author_pictures_path?: string;
  /** Full review text can be disabled while aggregate ratings remain enabled. */
  import_reviews?: boolean;
  import_author_pictures?: boolean;
}

export interface MysqlSourceConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  books_path: string;
  covers_path?: string;
  covers_archive?: string;
}

export interface CatalogDbSourceConfig {
  db_path: string;
  books_path: string;
  covers_path?: string;
  covers_archive?: string;
}

export interface UploadSourceConfig {
  internal?: true;
}

export type SourceConfig =
  | FilesystemSourceConfig
  | InpxSourceConfig
  | MysqlSourceConfig
  | CatalogDbSourceConfig
  | UploadSourceConfig;

export type SourceStatus = 'active' | 'syncing' | 'error' | 'disabled';

export interface Source {
  id: number;
  type: SourceType;
  name: string;
  config: SourceConfig;
  status: SourceStatus;
  totalBooks: number;
  lastSyncAt: number | null;
  lastError: string | null;
  createdAt: number;
}

// ─── Book files ──────────────────────────────────────────────────────────────

export interface BookFile {
  id: number;
  bookId: number;
  sourceId: number;
  format: string;           // fb2, epub, pdf...
  filePath: string;          // real path or virtual (inpx://...)
  fileSize: number | null;
  md5: string | null;        // MD5 hash of file content
  fileMtime: number | null;
  isPrimary: boolean;
  createdAt: number;
}

// ─── Source-specific link tables ─────────────────────────────────────────────

export interface BookSourceInpx {
  bookId: number;
  sourceId: number;
  libId: string;
  folder: string;
  filename: string;
  insideNo: number | null;
  rate: number | null;
}

export interface BookSourceFlib {
  bookId: number;
  sourceId: number;
  flibId: number;
  avgRate: number | null;
  rateCount: number | null;
  hasAnnotation: boolean;
}

export interface BookSourceLibgen {
  bookId: number;
  sourceId: number;
  libgenId: number;
  libgenMd5: string | null;
  topicId: number | null;
  dpi: number | null;
  color: boolean | null;
  searchable: boolean | null;
}

export interface BookSourceCatalog {
  bookId: number;
  sourceId: number;
  catalogId: number;
  matchScore: number | null;
  matchMethod: string | null;
}

// ─── Libraries & categories ─────────────────────────────────────────────────

export interface Library {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  icon: string | null;
  sortOrder: number;
  createdAt: number;
}

export interface Category {
  id: number;
  libraryId: number;
  parentId: number | null;
  name: string;
  slug: string;
  description: string | null;
  sortOrder: number;
  autoRule: string | null;   // JSON rule for auto-categorization
  children?: Category[];
}

export interface FolderItem {
  type: 'folder' | 'virtual_folder';
  id: number | null;
  name: string;
  slug: string;
  parentId: number | null;
  bookCount: number;
  directBookCount: number;
  childCount: number;
}

// ─── INPX cache (kept for incremental import) ──────────────────────────────

export interface InpxInpCache {
  id: number;
  sourceId: number;
  inpFilename: string;
  contentHash: string;
  bookCount: number;
  entryPath: string | null;
  entryCrc32: number | null;
  compressedSize: number | null;
  uncompressedSize: number | null;
  pipelineVersion: number;
  structureHash: string | null;
  status: 'completed' | 'completed_with_errors';
  errorCount: number;
  lastJobId: number | null;
  lastImportedAt: string | null;
}

export interface InpxInpCheckpoint {
  inpFilename: string;
  entryPath: string;
  contentHash: string;
  bookCount: number;
  entryCrc32: number;
  compressedSize: number;
  uncompressedSize: number;
  pipelineVersion: number;
  structureHash: string;
  errorCount: number;
  lastJobId: number;
}

// ─── Import job ──────────────────────────────────────────────────────────────

export interface ImportJob {
  id: number;
  sourceId: number;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled' | 'cancelling';
  totalItems: number;
  processedItems: number;
  /** Cards created during the scan, before source-specific cleanup. */
  added: number;
  /** Cards removed by source-specific cleanup after the scan. */
  removed: number;
  updated: number;
  duplicates: number;
  errors: number;
  errorLog: string | null;
  currentStage?: string | null;
  startedAt: number | null;
  completedAt: number | null;
  createdAt: number;
}
