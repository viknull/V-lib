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
  rate: number;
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
  content: string;
  contentHash: string;
}

export interface InpxMeta {
  collectionInfo: string | null;
  versionInfo: string | null;
}
