import { join } from 'path';
import { readRouteParams, withApi } from '@/libs/apiResponse';
import { serveStaticAsset } from '@/libs/staticAssetRoute';

type Params = { font: string };

export const GET = withApi<Params>(async (_req, context) => {
  const { font } = await readRouteParams(context);
  return serveStaticAsset(font, 'application/octet-stream', {
    root: join(process.cwd(), 'foliate-js/vendor/pdfjs/standard_fonts'),
    missingStatus: 404,
  });
}, { logLabel: 'PDF.js font asset error' });
