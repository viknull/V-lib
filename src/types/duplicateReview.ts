export type DuplicateReviewStatus =
  | 'auto_ready'
  | 'review'
  | 'blocked'
  | 'rejected'
  | 'applied'
  | 'stale';

export type DuplicateReviewKind =
  | 'filesystem_work_conflict'
  | 'exact_identity_conflict'
  | 'mixed_identity_conflict'
  /** Same normalized title + author, intentionally kept for a human decision. */
  | 'bibliographic_match';

export interface DuplicateReviewIdentity {
  type: 'physical_file' | 'md5' | 'isbn' | 'title_author';
  value: string;
}

export interface DuplicateReviewFile {
  sourceId: number;
  sourceName: string | null;
  format: string;
  path: string;
}

export interface DuplicateReviewObservation {
  extractor: string;
  path: string;
  title: string | null;
  authors: string | null;
  year: number | null;
  technicalDate: string | null;
  isbn: string | null;
  language: string | null;
  publisher: string | null;
  observedAt: number;
}

export interface DuplicateReviewBook {
  id: number;
  title: string;
  author: string | null;
  isbn: string | null;
  year: number | null;
  languageId: number | null;
  language: string | null;
  dataQuality: number | null;
  primaryFormat: string | null;
  updatedAt: number | null;
  files: DuplicateReviewFile[];
  observations: DuplicateReviewObservation[];
}

export interface DuplicateReviewEvidence {
  groups: Array<{ sourceId: number; sourceName: string | null; workKey: string }>;
  /** Strong, source-independent identity signals which connected this cluster. */
  identities: DuplicateReviewIdentity[];
  titleMismatch: boolean;
  authorMismatch: boolean;
  automaticReason: 'same_physical_file' | 'same_content_hash' | 'same_isbn' | 'same_title_author' | null;
}

export interface DuplicateReviewCandidate {
  id: number;
  key: string;
  kind: DuplicateReviewKind;
  status: DuplicateReviewStatus;
  recommendedKeepId: number;
  bookIds: number[];
  sourceIds: number[];
  workKeys: string[];
  inputHash: string;
  evidence: DuplicateReviewEvidence;
  blockers: string[];
  confidence: number;
  decisionNote: string | null;
  reviewedAt: number | null;
  createdAt: number;
  updatedAt: number;
  lastSeenAt: number;
  books: DuplicateReviewBook[];
}

export interface DuplicateReviewStats {
  autoReady: number;
  review: number;
  blocked: number;
  rejected: number;
  applied: number;
  stale: number;
}

export interface DuplicateReviewListResult {
  candidates: DuplicateReviewCandidate[];
  total: number;
  stats: DuplicateReviewStats;
}
