import { existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { InpxSourceConfig } from '@/types/library';

export type InpxSidecarKind = 'annotations' | 'reviews' | 'compilations' | 'authors';

export interface InpxSidecarPaths {
  annotations?: string;
  reviews?: string;
  compilations?: string;
  authors?: string;
  authorPictures?: string;
}

function firstExisting(candidates: Array<string | undefined>, directory: boolean): string | undefined {
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate) continue;
    const path = resolve(candidate);
    if (seen.has(path) || !existsSync(path)) continue;
    seen.add(path);
    try {
      const stats = statSync(path);
      if (directory ? stats.isDirectory() : stats.isFile()) return path;
    } catch { /* optional source disappeared during discovery */ }
  }
  return undefined;
}

/**
 * Find optional Flibusta metadata without imposing a specific deployment
 * layout. Explicit paths win; otherwise both the INPX directory and the book
 * archive directory are checked directly and through an `etc` child.
 */
export function discoverInpxSidecars(config: InpxSourceConfig): InpxSidecarPaths {
  const roots = [dirname(config.inpx_file), config.archives_path].filter(Boolean);
  const files = (name: string) => roots.flatMap((root) => [join(root, name), join(root, 'etc', name)]);
  const dirs = (name: string) => roots.flatMap((root) => [join(root, name), join(root, 'etc', name)]);
  const authors = firstExisting([config.authors_path, ...dirs('authors')], true);

  return {
    annotations: firstExisting([config.annotations_path, ...files('annotations.7z')], false),
    reviews: firstExisting([config.reviews_path, ...dirs('reviews')], true),
    compilations: firstExisting([config.compilations_path, ...files('compilations.7z')], false),
    authors,
    authorPictures: firstExisting([
      config.author_pictures_path,
      authors ? join(authors, 'pictures') : undefined,
      ...dirs('authors/pictures'),
    ], true),
  };
}
