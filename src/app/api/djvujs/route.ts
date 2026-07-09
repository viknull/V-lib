import { withApi } from '@/libs/apiResponse';
import { serveStaticAsset } from '@/libs/staticAssetRoute';

// Serves the DjVu.js library (IIFE, assigns global DjVu)
export const GET = withApi(() => (
  serveStaticAsset('djvujs/library/dist/djvu.js', 'text/javascript')
), { logLabel: 'DjVu.js asset error' });
