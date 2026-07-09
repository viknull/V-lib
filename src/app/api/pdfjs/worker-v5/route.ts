import { withApi } from '@/libs/apiResponse';
import { serveStaticAsset } from '@/libs/staticAssetRoute';

// Serves pdfjs-dist v5 worker (matches core and pdf_viewer.mjs version)
export const GET = withApi(() => (
  serveStaticAsset('node_modules/pdfjs-dist/build/pdf.worker.mjs', 'text/javascript')
), { logLabel: 'PDF.js v5 worker asset error' });
