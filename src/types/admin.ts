export type AdminJobKind = 'inpx_export' | 'filesystem_scan';

export type AdminJobStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'cancelling';

export interface AdminJob<TPayload = unknown, TResult = unknown> {
  id: number;
  kind: AdminJobKind;
  status: AdminJobStatus;
  payload: TPayload | null;
  result: TResult | null;
  totalItems: number;
  processedItems: number;
  errorLog: string | null;
  currentStage?: string | null;
  startedAt: number | null;
  completedAt: number | null;
  createdAt: number;
}

export interface InpxExportJobPayload {
  outputDir: string;
  libraryId?: number;
  batchSize: number;
  sourceLib: string;
  includeFiles: boolean;
  includeCovers: boolean;
  includeAnnotations: boolean;
}

export interface InpxExportJobResult {
  totalBooks: number;
  totalFiles: number;
  totalCovers: number;
  totalAnnotations: number;
  skippedFiles: number;
  outputDir: string;
  durationMs: number;
}

export interface FilesystemScanJobPayload {
  libraryId: number;
}

export interface FilesystemScanJobResult {
  added: number;
  updated: number;
  moved: number;
  removed: number;
  errors: number;
  errorLog?: string[];
}
