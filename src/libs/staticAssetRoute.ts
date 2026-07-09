import { readFile } from 'fs/promises';
import { resolve, sep } from 'path';
import { NextResponse } from 'next/server';

type StaticAssetOptions = {
  root?: string;
  missingStatus?: number;
};

function isInsideRoot(filePath: string, root: string): boolean {
  return filePath === root || filePath.startsWith(root + sep) || filePath.startsWith(root + '/');
}

export async function serveStaticAsset(
  relativePath: string,
  contentType: string,
  options: StaticAssetOptions = {},
): Promise<Response> {
  const root = resolve(options.root ?? process.cwd());
  const filePath = resolve(root, relativePath);

  if (!isInsideRoot(filePath, root)) {
    return new NextResponse(null, { status: 404 });
  }

  try {
    const data = await readFile(filePath);
    return new NextResponse(data, {
      headers: { 'Content-Type': contentType },
    });
  } catch (error) {
    if (options.missingStatus != null) {
      return new NextResponse(null, { status: options.missingStatus });
    }
    throw error;
  }
}
