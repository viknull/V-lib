import { join } from 'path';
import { readRouteParams, withApi } from '@/libs/apiResponse';
import { serveStaticAsset } from '@/libs/staticAssetRoute';

type Params = { cmap: string };

export const GET = withApi<Params>(async (_req, context) => {
  const { cmap } = await readRouteParams(context);
  return serveStaticAsset(cmap, 'application/octet-stream', {
    root: join(process.cwd(), 'foliate-js/vendor/pdfjs/cmaps'),
    missingStatus: 404,
  });
}, { logLabel: 'PDF.js cmap asset error' });
