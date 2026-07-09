import { withApi } from '@/libs/apiResponse';
import { serveStaticAsset } from '@/libs/staticAssetRoute';

export const GET = withApi(() => (
  serveStaticAsset('node_modules/pdfjs-dist/web/pdf_viewer.css', 'text/css')
), { logLabel: 'PDF.js viewer CSS asset error' });
