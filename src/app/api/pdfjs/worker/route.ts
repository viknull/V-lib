import { withApi } from '@/libs/apiResponse';
import { serveStaticAsset } from '@/libs/staticAssetRoute';

export const GET = withApi(() => (
  serveStaticAsset('foliate-js/vendor/pdfjs/pdf.worker.mjs', 'text/javascript')
), { logLabel: 'PDF.js worker asset error' });
