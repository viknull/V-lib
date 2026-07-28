export interface FilesystemMetadataTask {
  filePath: string;
  fileName: string;
  mimeType: string;
  coversPath?: string;
  skipCover: boolean;
}

export interface FilesystemExtractedMetadata {
  title?: string;
  authors?: string[];
  subjects?: string[];
  date?: string;
  isbn?: string;
  language?: string;
  description?: string;
  publisher?: string;
  pageCount?: number;
  series?: string;
  coverSavedPath?: string;
}

export interface FilesystemMetadataResult {
  md5: string;
  metadata?: FilesystemExtractedMetadata;
  extractionError?: string;
}

export interface FilesystemMetadataWorkerRequest extends FilesystemMetadataTask {
  id: number;
}

export interface FilesystemMetadataWorkerResponse {
  id: number;
  result?: FilesystemMetadataResult;
  error?: string;
}
