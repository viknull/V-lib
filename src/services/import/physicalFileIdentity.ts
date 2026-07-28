import type { SourceConfig, SourceType } from '@/types/library';

/**
 * A physical local file can be exposed by more than one import source.  For
 * example, a filesystem source and catalog.db can both point to D:\\books.
 * Source ids are therefore not part of this identity.
 */
export interface PhysicalFileIdentity {
  storageKey: string;
  relativePathKey: string;
}

interface SourceIdentityInput {
  id: number;
  type: SourceType | string;
  config: SourceConfig | Record<string, unknown>;
}

function localRootFor(type: string, config: SourceConfig | Record<string, unknown>): string | null {
  const raw = config as Record<string, unknown>;
  if (type === 'filesystem') {
    return typeof raw.root_path === 'string' ? raw.root_path : null;
  }
  if (type === 'catalog_db') {
    return typeof raw.books_path === 'string' ? raw.books_path : null;
  }
  return null;
}

function isCaseInsensitiveRoot(root: string): boolean {
  // A configured Windows or UNC root remains case-insensitive even when a
  // database is inspected from another host.  POSIX roots keep their case.
  return process.platform === 'win32' || /^[a-z]:[\\/]/i.test(root) || /^\\\\/.test(root);
}

function normalizeRoot(root: string, lowerCase: boolean): string | null {
  const parts = root.normalize('NFC').trim().replace(/\\/g, '/').split('/');
  const normalized: string[] = [];
  for (const rawPart of parts) {
    if (!rawPart || rawPart === '.') continue;
    if (rawPart === '..') return null;
    normalized.push(rawPart);
  }
  if (normalized.length === 0) return null;
  const value = normalized.join('/').replace(/\/+$/, '');
  return lowerCase ? value.toLowerCase() : value;
}

/** Return a safe, source-root-relative key which includes the extension. */
export function normalizePhysicalRelativePath(relativePath: string, lowerCase: boolean): string | null {
  const parts = relativePath.normalize('NFC').trim().replace(/\\/g, '/').split('/');
  const normalized: string[] = [];
  for (const rawPart of parts) {
    if (!rawPart || rawPart === '.') continue;
    if (rawPart === '..') return null;
    normalized.push(rawPart);
  }
  if (normalized.length === 0) return null;
  const value = normalized.join('/');
  return lowerCase ? value.toLowerCase() : value;
}

export function makePhysicalFileIdentity(
  type: SourceType | string,
  config: SourceConfig | Record<string, unknown>,
  relativePath: string | undefined | null,
): PhysicalFileIdentity | null {
  if (!relativePath) return null;
  const root = localRootFor(type, config);
  if (!root) return null;
  const lowerCase = isCaseInsensitiveRoot(root);
  const normalizedRoot = normalizeRoot(root, lowerCase);
  const relativePathKey = normalizePhysicalRelativePath(relativePath, lowerCase);
  if (!normalizedRoot || !relativePathKey) return null;
  return { storageKey: `local:${normalizedRoot}`, relativePathKey };
}

/**
 * Decode only the local virtual paths whose source configuration identifies a
 * physical root.  Other sources (INPX, MySQL, uploads) have their own stable
 * identities and must not be guessed from a filename.
 */
export function physicalFileIdentityFromVirtualPath(
  source: SourceIdentityInput,
  filePath: string | undefined | null,
): PhysicalFileIdentity | null {
  if (!filePath) return null;
  const match = /^(fs|catalog_db):\/\/(\d+)\/(.+)$/i.exec(filePath);
  if (!match || Number(match[2]) !== source.id) return null;
  if ((match[1].toLowerCase() === 'fs') !== (source.type === 'filesystem')) return null;
  if ((match[1].toLowerCase() === 'catalog_db') !== (source.type === 'catalog_db')) return null;
  return makePhysicalFileIdentity(source.type, source.config, match[3]);
}

export function physicalIdentityKey(identity: PhysicalFileIdentity | undefined | null): string | null {
  if (!identity?.storageKey || !identity.relativePathKey) return null;
  return `${identity.storageKey}\0${identity.relativePathKey}`;
}
