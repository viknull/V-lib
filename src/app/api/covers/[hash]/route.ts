import { NextResponse } from 'next/server';
import { readRouteParams, withApi } from '@/libs/apiResponse';
import { parseCoverVariant, resolveBookCover } from '@/services/bookCoverDeliveryService';

type Params = { hash: string };

export const GET = withApi<Params>(async (request, context) => {
  const { hash } = await readRouteParams(context);
  const payload = await resolveBookCover({
    hash,
    src: request.nextUrl.searchParams.get('src'),
    sid: request.nextUrl.searchParams.get('sid'),
    variant: parseCoverVariant(request.nextUrl.searchParams.get('variant')),
    version: request.nextUrl.searchParams.get('v'),
    acceptsJxl: request.headers.get('accept')?.includes('image/jxl') ?? false,
    acceptsWebp: request.headers.get('accept')?.includes('image/webp') ?? false,
  });

  if (!payload) {
    return new NextResponse(null, { status: 404 });
  }

  return new NextResponse(new Uint8Array(payload.data), {
    headers: {
      'Content-Type': payload.mimeType,
      'Cache-Control': payload.cacheControl,
      'Content-Length': String(payload.data.length),
      ...(payload.serverTiming ? { 'Server-Timing': payload.serverTiming } : {}),
      ...(payload.cacheStatus ? { 'X-Cover-Cache': payload.cacheStatus } : {}),
      ...(payload.varyAccept ? { Vary: 'Accept' } : {}),
    },
  });
}, {
  logLabel: '[covers] cover image error',
  internalMessage: 'Failed to load cover',
});
