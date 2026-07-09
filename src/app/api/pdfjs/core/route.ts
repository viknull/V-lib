import { withApi } from '@/libs/apiResponse';
import { serveStaticAsset } from '@/libs/staticAssetRoute';

// Serves pdfjs-dist v5 core (matches pdf_viewer.mjs version)
// Separate from /api/pdfjs/main which serves the vendored v4 used by foliate-js
export const GET = withApi(() => (
  serveStaticAsset('node_modules/pdfjs-dist/build/pdf.mjs', 'text/javascript')
), { logLabel: 'PDF.js core asset error' });
