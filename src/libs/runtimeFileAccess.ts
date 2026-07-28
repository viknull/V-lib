import { existsSync, readFileSync, type Dirent, type Stats } from 'node:fs';
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { sep } from 'node:path';

// These files are selected from user-configured library roots or generated
// caches at request time. They are not application assets and must not be
// expanded by Turbopack into build-time file dependencies.
// Build their paths with runtimeChildPath instead of path.join: path.join is
// interpreted by Turbopack as a build-time file glob for Node fs calls.

export function runtimeChildPath(directoryPath: string, childName: string): string {
  const separator = directoryPath.endsWith('/') || directoryPath.endsWith('\\') ? '' : sep;
  return directoryPath.concat(separator, childName);
}

export function runtimeFileExists(filePath: string): boolean {
  return existsSync(filePath);
}

export function runtimeReadFileSync(filePath: string): Buffer {
  return readFileSync(filePath);
}

export function runtimeReadFile(filePath: string): Promise<Buffer> {
  return readFile(filePath);
}

export function runtimeWriteFile(filePath: string, value: Buffer): Promise<void> {
  return writeFile(filePath, value);
}

export function runtimeMakeDirectory(directoryPath: string): Promise<void> {
  return mkdir(directoryPath, { recursive: true }).then(() => undefined);
}

export function runtimeRename(from: string, to: string): Promise<void> {
  return rename(from, to);
}

export function runtimeUnlink(filePath: string): Promise<void> {
  return unlink(filePath);
}

export function runtimeStat(filePath: string): Promise<Stats> {
  return stat(filePath);
}

export function runtimeReadDirectory(directoryPath: string): Promise<Dirent[]> {
  return readdir(directoryPath, { withFileTypes: true });
}
