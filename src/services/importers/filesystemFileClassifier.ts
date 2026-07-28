import { extname, basename } from 'path';

export type FilesystemCandidateKind = 'book' | 'material';

export interface FilesystemCandidateClassification {
  kind: FilesystemCandidateKind;
  reason?: 'technical_tree' | 'auxiliary_filename';
}

const TECHNICAL_PATH_SEGMENTS = new Set([
  '.git', '.svn', '.hg', 'node_modules', 'src', 'source', 'sources',
  'dist', 'build', 'bin', 'obj', '.idea', '.vscode', '__pycache__',
]);
const AUXILIARY_BASENAME_RE = /^(?:readme|read-me|license|copying|changelog|change-log|manifest|index|contents|toc|cover)(?:[._ -]|$)/i;

/**
 * Classify before expensive hashing/extraction. This is intentionally
 * conservative: only unmistakable project/support artefacts become material;
 * ordinary DOC/PDF/TXT files remain books for human review.
 */
export function classifyFilesystemCandidate(relativePath: string): FilesystemCandidateClassification {
  const normalized = relativePath.replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  const fileName = basename(normalized);
  const stem = fileName.slice(0, Math.max(0, fileName.length - extname(fileName).length));
  if (parts.slice(0, -1).some(part => TECHNICAL_PATH_SEGMENTS.has(part.toLowerCase()))) {
    return { kind: 'material', reason: 'technical_tree' };
  }
  if (AUXILIARY_BASENAME_RE.test(stem)) {
    return { kind: 'material', reason: 'auxiliary_filename' };
  }
  return { kind: 'book' };
}
