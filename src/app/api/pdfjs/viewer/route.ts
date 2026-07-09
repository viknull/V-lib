import { withApi } from '@/libs/apiResponse';
import { serveStaticAsset } from '@/libs/staticAssetRoute';

export const GET = withApi(() => (
  serveStaticAsset('node_modules/pdfjs-dist/web/pdf_viewer.mjs', 'text/javascript')
), { logLabel: 'PDF.js viewer asset error' });
