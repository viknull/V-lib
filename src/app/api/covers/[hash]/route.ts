import { NextResponse } from 'next/server';
import { readRouteParams, withApi } from '@/libs/apiResponse';
import { resolveBookCover } from '@/services/bookCoverDeliveryService';

type Params = { hash: string };

export const GET = withApi<Params>(async (request, context) => {
  const { hash } = await readRouteParams(context);
  const payload = await resolveBookCover({
    hash,
    src: request.nextUrl.searchParams.get('src'),
    sid: request.nextUrl.searchParams.get('sid'),
    acceptsJxl: request.headers.get('Accept')?.includes('image/jxl') ?? false,
  });

  if (!payload) {
    return new NextResponse(null, { status: 404 });
  }

  return new NextResponse(new Uint8Array(payload.data), {
    headers: {
      'Content-Type': payload.mimeType,
      'Cache-Control': payload.cacheControl,
      ...(payload.varyAccept ? { Vary: 'Accept' } : {}),
    },
  });
}, {
  logLabel: '[covers] cover image error',
  internalMessage: 'Failed to load cover',
});
