import { normalizeIsbn } from '@/services/metadata/metadataNormalizer';

/**
 * Accept an identifier only when it carries a valid ISBN checksum. Metadata
 * containers often expose UUIDs, internal asset ids and arbitrary numbers in
 * the same fields, so a non-empty `identifier` is not bibliographic evidence.
 */
export function extractVerifiedIsbn(values: Array<string | null | undefined>): string | undefined {
  for (const raw of values) {
    if (!raw) continue;
    const direct = normalizeIsbn(raw);
    if (direct) return direct;

    // Search ISBN-13 before ISBN-10. A permissive generic number pattern can
    // otherwise start inside a UUID or a preceding catalogue number and hide
    // the actual `978…` sequence later in the identifier.
    const candidates = [
      ...(raw.match(/\b97[89](?:[\s-]*\d){10}\b/g) || []),
      ...(raw.match(/\b\d(?:[\s-]*\d){8}[\s-]*[\dX]\b/gi) || []),
    ];
    for (const candidate of candidates) {
      const isbn = normalizeIsbn(candidate);
      if (isbn) return isbn;
    }
  }
  return undefined;
}
