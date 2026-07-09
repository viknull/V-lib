import { appendFileSync, existsSync, readFileSync } from 'fs';
import { createHash } from 'crypto';
import { basename, isAbsolute, join } from 'path';
import type { Source } from '@/types/library';

function sourceCoversPath(source: Source): string | undefined {
  if (source.type !== 'filesystem' && source.type !== 'catalog_db') return undefined;
  return (source.config as { covers_path?: string }).covers_path;
}

export class CoverMd5Store {
  private readonly filePath: string;
  private readonly byName = new Map<string, string>();

  constructor(private readonly coversPath: string) {
    this.filePath = join(coversPath, 'covers.md5');
    this.load();
  }

  private load(): void {
    if (!existsSync(this.filePath)) return;
    try {
      const text = readFileSync(this.filePath, 'utf8');
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const tabIdx = trimmed.indexOf('\t');
        const spaceIdx = trimmed.indexOf(' ');
        const sepIdx = tabIdx >= 0 ? tabIdx : spaceIdx;
        if (sepIdx <= 0) continue;
        const hash = trimmed.slice(0, sepIdx).trim().toLowerCase();
        const filename = trimmed.slice(sepIdx + 1).trim();
        if (/^[a-f0-9]{32}$/i.test(hash) && filename) {
          this.byName.set(filename, hash);
        }
      }
    } catch {
      // Ignore a broken cache file; new entries will still be appended.
    }
  }

  getKnown(filename: string | undefined): string | undefined {
    if (!filename) return undefined;
    return this.byName.get(basename(filename.replace(/\\/g, '/')));
  }

  getOrCompute(filename: string | undefined): string | undefined {
    if (!filename) return undefined;
    const key = basename(filename.replace(/\\/g, '/'));
    const cached = this.byName.get(key);
    if (cached) return cached;

    const fullPath = isAbsolute(filename) ? filename : join(this.coversPath, key);
    if (!existsSync(fullPath)) return undefined;

    try {
      const hash = createHash('md5').update(readFileSync(fullPath)).digest('hex');
      this.byName.set(key, hash);
      appendFileSync(this.filePath, `${hash}\t${key}\n`, 'utf8');
      return hash;
    } catch {
      return undefined;
    }
  }
}

export function getCoverMd5Store(source: Source): CoverMd5Store | null {
  const coversPath = sourceCoversPath(source);
  if (!coversPath || !existsSync(coversPath)) return null;
  return new CoverMd5Store(coversPath);
}
