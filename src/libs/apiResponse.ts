import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/libs/requireAdmin';
import { requireAuth } from '@/libs/requireAuth';

type AuthSuccess = { userId: number; username: string };
type RouteContext<TParams extends Record<string, string> = Record<string, string>> = {
  params?: Promise<TParams>;
};
type AuthRouteContext<TParams extends Record<string, string> = Record<string, string>> =
  RouteContext<TParams> & { auth: AuthSuccess };
type TimedAuthRouteContext<TParams extends Record<string, string> = Record<string, string>> =
  AuthRouteContext<TParams> & { timing: { startedAt: number; authMs: number } };
type AuthRouteHandler<TParams extends Record<string, string> = Record<string, string>> = (
  request: NextRequest,
  context: AuthRouteContext<TParams>,
) => Response | Promise<Response>;
type TimedAuthRouteHandler<TParams extends Record<string, string> = Record<string, string>> = (
  request: NextRequest,
  context: TimedAuthRouteContext<TParams>,
) => Response | Promise<Response>;
type ApiRouteHandler<TParams extends Record<string, string> = Record<string, string>> = (
  request: NextRequest,
  context: RouteContext<TParams>,
) => Response | Promise<Response>;
type ApiRouteOptions = {
  logLabel?: string;
  internalMessage?: string;
};

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly detail?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function jsonError(message: string, status = 400): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

export function internalError(): NextResponse {
  return jsonError('Internal server error', 500);
}

export function handleApiError(
  error: unknown,
  logLabel = 'API route error',
  internalMessage = 'Internal server error',
): NextResponse {
  if (error instanceof ApiError) {
    return NextResponse.json(
      { error: error.message, ...(error.detail == null ? {} : { detail: error.detail }) },
      { status: error.status },
    );
  }

  const sqliteCode = typeof error === 'object' && error != null && 'code' in error
    ? String((error as { code?: unknown }).code)
    : '';
  if (sqliteCode === 'SQLITE_CONSTRAINT_UNIQUE') {
    return jsonError('Conflict', 409);
  }

  console.error(logLabel, error);
  return jsonError(internalMessage, 500);
}

export function withApi<TParams extends Record<string, string> = Record<string, string>>(
  handler: ApiRouteHandler<TParams>,
  options: ApiRouteOptions = {},
) {
  return async (
    request: NextRequest,
    context: RouteContext<TParams> = {},
  ): Promise<Response> => {
    try {
      return await handler(request, context);
    } catch (error) {
      return handleApiError(error, options.logLabel, options.internalMessage);
    }
  };
}

export function withAuth<TParams extends Record<string, string> = Record<string, string>>(
  handler: AuthRouteHandler<TParams>,
  options: { logLabel?: string } = {},
) {
  return async (
    request: NextRequest,
    context: RouteContext<TParams> = {},
  ): Promise<Response> => {
    try {
      const auth = await requireAuth(request);
      if (auth instanceof NextResponse) return auth;
      return await handler(request, { ...context, auth });
    } catch (error) {
      return handleApiError(error, options.logLabel);
    }
  };
}

export function withAuthTiming<TParams extends Record<string, string> = Record<string, string>>(
  handler: TimedAuthRouteHandler<TParams>,
  options: { logLabel?: string } = {},
) {
  return async (
    request: NextRequest,
    context: RouteContext<TParams> = {},
  ): Promise<Response> => {
    const startedAt = performance.now();
    try {
      const authStart = performance.now();
      const auth = await requireAuth(request);
      if (auth instanceof NextResponse) return auth;
      const authMs = performance.now() - authStart;
      return await handler(request, { ...context, auth, timing: { startedAt, authMs } });
    } catch (error) {
      return handleApiError(error, options.logLabel);
    }
  };
}

export function withAdmin<TParams extends Record<string, string> = Record<string, string>>(
  handler: AuthRouteHandler<TParams>,
  options: { logLabel?: string } = {},
) {
  return async (
    request: NextRequest,
    context: RouteContext<TParams> = {},
  ): Promise<Response> => {
    try {
      const auth = await requireAdmin(request);
      if (auth instanceof NextResponse) return auth;
      return await handler(request, { ...context, auth });
    } catch (error) {
      return handleApiError(error, options.logLabel);
    }
  };
}

export async function readRouteParams<TParams extends Record<string, string>>(
  context: RouteContext<TParams>,
): Promise<TParams> {
  if (!context.params) throw new ApiError('Missing route params', 400);
  return context.params;
}

export function parsePositiveInt(value: string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function parseNullablePositiveInt(value: string | null | undefined): number | null {
  if (value == null || value === '' || value === 'null') return null;
  return parsePositiveInt(value);
}

export function parseBoundedInt(
  value: string | null | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number(value ?? fallback);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(parsed)));
}
