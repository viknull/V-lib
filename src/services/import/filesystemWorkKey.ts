/**
 * Stable identity for sibling representations of the same filesystem work.
 *
 * The key is deliberately narrower than a fuzzy metadata key: it is scoped to
 * one source and consists of the relative directory plus the filename stem.
 * Consequently `Author/Book.epub` and `Author/Book.pdf` form one candidate,
 * while two unrelated `Book.pdf` files in different directories do not.
 */

function normalizePathPart(value: string): string {
  // Windows filesystems are normally case-insensitive. NFC avoids treating
  // visually identical names from different tools as separate works. Do not
  // remove punctuation or words such as "copy": those are editorial signals,
  // not safe canonicalisation rules.
  return value.normalize('NFC').trim().toLowerCase();
}

function stripLastExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

/**
 * Return a source-relative work key or null when the input is not a safe file
 * path. The caller stores source_id separately, so the key itself must never
 * be used across sources.
 */
export function makeFilesystemWorkKey(relativePath: string | undefined | null): string | null {
  if (!relativePath) return null;

  const parts = relativePath
    .replace(/\\/g, '/')
    .split('/')
    .filter((part) => part.length > 0 && part !== '.')
    .map(normalizePathPart);

  if (parts.length === 0 || parts.some((part) => part === '..' || !part)) return null;

  const stem = normalizePathPart(stripLastExtension(parts.pop()!));
  if (!stem || stem === '.' || stem === '..') return null;
  return [...parts, stem].join('/');
}

/**
 * Decode the virtual path used by the filesystem importer, while protecting
 * against a record whose embedded source id does not match the source row.
 */
export function filesystemWorkKeyFromVirtualPath(
  filePath: string | undefined | null,
  sourceId: number,
): string | null {
  if (!filePath) return null;
  const match = /^fs:\/\/(\d+)\/(.+)$/i.exec(filePath);
  if (!match || Number(match[1]) !== sourceId) return null;
  return makeFilesystemWorkKey(match[2]);
}
