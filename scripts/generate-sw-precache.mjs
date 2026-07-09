import { readdir, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

const staticDir = join(process.cwd(), '.next', 'static');
const outputPath = join(process.cwd(), 'public', 'precache-manifest.js');
const allowedExtensions = new Set(['.js', '.css']);

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...await walk(fullPath));
    } else if ([...allowedExtensions].some((ext) => entry.name.endsWith(ext))) {
      files.push(fullPath);
    }
  }

  return files;
}

const files = await walk(staticDir);
const urls = files
  .map((file) => `/_next/static/${relative(staticDir, file).split(sep).join('/')}`)
  .sort();

const content = `self.__BOOK_LIB_PRECACHE = ${JSON.stringify(urls, null, 2)};\n`;
await writeFile(outputPath, content, 'utf8');
console.log(`Generated ${urls.length} precache entries at public/precache-manifest.js`);
