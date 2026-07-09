import { withApi } from '@/libs/apiResponse';
import { serveStaticAsset } from '@/libs/staticAssetRoute';

export const GET = withApi(() => (
  serveStaticAsset('foliate-js/vendor/pdfjs/pdf.mjs', 'text/javascript')
), { logLabel: 'PDF.js main asset error' });
