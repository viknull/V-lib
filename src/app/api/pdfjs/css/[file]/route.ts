import { join } from 'path';
import { readRouteParams, withApi } from '@/libs/apiResponse';
import { serveStaticAsset } from '@/libs/staticAssetRoute';

type Params = { file: string };

export const GET = withApi<Params>(async (_req, context) => {
  const { file } = await readRouteParams(context);
  return serveStaticAsset(file, 'text/css', {
    root: join(process.cwd(), 'foliate-js/vendor/pdfjs'),
    missingStatus: 404,
  });
}, { logLabel: 'PDF.js CSS asset error' });
