#!/usr/bin/env node

import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

const manifestPath = join(
  process.cwd(),
  '.next',
  'server',
  'app',
  'lib',
  '[librarySlug]',
  'page_client-reference-manifest.js',
);
const source = await readFile(manifestPath, 'utf8');
const match = source.match(/__RSC_MANIFEST\["\/lib\/\[librarySlug\]\/page"\] = (\{.*\});?\s*$/m);
assert(match, `Cannot parse ${manifestPath}`);
const manifest = JSON.parse(match[1]);

const files = new Set(Object.values(manifest.entryJSFiles).flat());
const cssFiles = new Set(Object.values(manifest.entryCSSFiles).flat().map((entry) => entry.path));

async function totalBytes(paths) {
  let total = 0;
  for (const path of paths) total += (await stat(join(process.cwd(), '.next', path))).size;
  return total;
}

const jsBytes = await totalBytes(files);
const cssBytes = await totalBytes(cssFiles);
const maxJsBytes = Number.parseInt(process.env.CATALOG_INITIAL_JS_KB ?? '300', 10) * 1024;
const maxCssBytes = Number.parseInt(process.env.CATALOG_INITIAL_CSS_KB ?? '150', 10) * 1024;

console.log(JSON.stringify({
  route: '/lib/[librarySlug]',
  initialJsKiB: Number((jsBytes / 1024).toFixed(1)),
  initialCssKiB: Number((cssBytes / 1024).toFixed(1)),
  jsRequests: files.size,
  cssRequests: cssFiles.size,
  budgets: { jsKiB: maxJsBytes / 1024, cssKiB: maxCssBytes / 1024 },
}, null, 2));

assert(jsBytes <= maxJsBytes, `Initial catalog JS is ${(jsBytes / 1024).toFixed(1)}KiB`);
assert(cssBytes <= maxCssBytes, `Initial catalog CSS is ${(cssBytes / 1024).toFixed(1)}KiB`);
