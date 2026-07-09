import { existsSync } from 'fs';
import { join } from 'path';

export function checkFileAccessible(sourceType: string, config: any, filePath: string): boolean {
  if (sourceType === 'inpx') {
    const match = filePath.match(/^inpx:\/\/\d+\/(.+?)\/(.+)$/);
    if (!match) return false;
    const [, folder] = match;
    return existsSync(join(config.archives_path, `${folder}.zip`)) ||
      existsSync(join(config.archives_path, `${folder}.7z`));
  }

  if (sourceType === 'filesystem') {
    const match = filePath.match(/^fs:\/\/\d+\/(.+)$/);
    const rel = match ? match[1] : filePath;
    return existsSync(join(config.root_path, rel));
  }

  if (sourceType === 'catalog_db') {
    const match = filePath.match(/^catalog_db:\/\/\d+\/(.+)$/);
    const rel = match ? match[1] : filePath;
    return existsSync(join(config.books_path, rel));
  }

  return true;
}
