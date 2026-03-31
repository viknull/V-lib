import { configure, ZipReader, BlobReader, TextWriter, BlobWriter } from '@zip.js/zip.js';

configure({ useWebWorkers: false });

export async function makeZipLoader(file: File) {
  const reader = new ZipReader(new BlobReader(file));
  const entries = await reader.getEntries();
  const map = new Map(entries.map(entry => [entry.filename, entry]));
  
  const loadText = async (name: string) => {
    const entry = map.get(name);
    if (!entry) return null;
    // @ts-ignore - entry может быть FileEntry
    return entry.getData(new TextWriter());
  };
  
  const loadBlob = async (name: string, type?: string) => {
    const entry = map.get(name);
    if (!entry) return null;
    // @ts-ignore - entry может быть FileEntry
    return entry.getData(new BlobWriter(type));
  };
  
  const getSize = (name: string) => {
    const entry = map.get(name);
    return entry?.uncompressedSize ?? 0;
  };
  
  return { entries, loadText, loadBlob, getSize };
}
