export interface InpxRecord {
  authors: InpxAuthor[];
  genres: string[];
  title: string;
  series: string;
  seriesNumber: number;
  fileName: string;
  size: number;
  libId: string;
  isDeleted: boolean;
  extension: string;
  date: string;
  language: string;
  rate: number | null;
  keywords: string[];
  year: number | null;
  sourceLib: string;
  insideNo: number;
  folder: string;
}

export interface InpxAuthor {
  lastName: string;
  firstName: string;
  middleName: string;
}

export interface InpxInpEntry {
  filename: string;
  entryPath?: string;
  content: string;
  contentHash: string;
  crc32?: number;
  compressedSize?: number;
  uncompressedSize?: number;
}

export interface InpxManifestEntry {
  /** Exact path stored in the INPX ZIP central directory. */
  entryPath: string;
  /** Logical archive/folder name with the .inp suffix removed. */
  filename: string;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
}

export interface InpxMeta {
  collectionInfo: string | null;
  versionInfo: string | null;
  structureInfo: string | null;
}

export type InpxFieldLayoutSource = 'structure' | 'legacy' | 'inferred-standard';

export interface InpxFieldLayout {
  source: InpxFieldLayoutSource;
  fields: string[];
  indexes: Record<string, number>;
  fingerprint: string;
}

export interface InpxCatalog {
  manifest: InpxManifestEntry[];
  meta: InpxMeta;
}
