/** Signals that are strong enough to identify an existing book automatically. */
export const STRONG_DUPLICATE_REASONS = [
  'physical_file_identity',
  'periodical_issue',
  'md5',
  'isbn',
  'flib_id',
  'libgen_id',
  'inpx_lib_id',
  'filesystem_work_key',
  'title_author',
] as const;

export type StrongDuplicateReason = typeof STRONG_DUPLICATE_REASONS[number];

const STRONG_REASON_SET: ReadonlySet<string> = new Set(STRONG_DUPLICATE_REASONS);

export function isStrongDuplicateReason(reason: string): reason is StrongDuplicateReason {
  return STRONG_REASON_SET.has(reason);
}
