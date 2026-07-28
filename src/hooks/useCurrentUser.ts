'use client';

import { useEffect, useState } from 'react';
import { fetchAuthUser } from '@/libs/authApi';

export interface CurrentUser {
  id: number;
  username: string;
  isAdmin: boolean;
}

const STORAGE_KEY = 'book-lib.current-user.v1';

let memoryUser: CurrentUser | null | undefined;
let pendingRequest: Promise<CurrentUser | null> | null = null;

function normalizeUser(raw: unknown): CurrentUser | null {
  const user = raw as { id?: unknown; username?: unknown } | null;
  if (!user || typeof user.id !== 'number' || typeof user.username !== 'string') return null;
  return { id: user.id, username: user.username, isAdmin: user.username === 'admin' };
}

export function readCachedCurrentUser(): CurrentUser | null {
  if (memoryUser !== undefined) return memoryUser;
  if (typeof window === 'undefined') return null;

  try {
    memoryUser = normalizeUser(JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null'));
  } catch {
    memoryUser = null;
  }
  return memoryUser;
}

export function cacheCurrentUser(rawUser: unknown): CurrentUser | null {
  const user = normalizeUser(rawUser);
  memoryUser = user;
  if (typeof window !== 'undefined') {
    if (user) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(user));
    else window.localStorage.removeItem(STORAGE_KEY);
  }
  return user;
}

export function clearCachedCurrentUser(): void {
  memoryUser = null;
  pendingRequest = null;
  if (typeof window !== 'undefined') window.localStorage.removeItem(STORAGE_KEY);
}

export function refreshCurrentUser(): Promise<CurrentUser | null> {
  if (pendingRequest) return pendingRequest;
  const cachedUser = readCachedCurrentUser();
  if (typeof navigator !== 'undefined' && !navigator.onLine) return Promise.resolve(cachedUser);

  pendingRequest = fetchAuthUser()
    .then((rawUser) => rawUser ? cacheCurrentUser(rawUser) : (clearCachedCurrentUser(), null))
    .catch(() => readCachedCurrentUser())
    .finally(() => { pendingRequest = null; });
  return pendingRequest;
}

/**
 * Keep the server render and the first client render identical. Reading
 * localStorage in a useState initializer previously changed an admin link into
 * a button during hydration. The cached snapshot is applied only after mount.
 */
export function useCurrentUser() {
  const [state, setState] = useState<{ user: CurrentUser | null; ready: boolean }>({
    user: null,
    ready: false,
  });

  useEffect(() => {
    let alive = true;
    const cached = readCachedCurrentUser();
    if (cached) {
      queueMicrotask(() => {
        if (alive) setState({ user: cached, ready: true });
      });
    }

    refreshCurrentUser().then((user) => {
      if (alive) setState({ user, ready: true });
    });
    return () => { alive = false; };
  }, []);

  return {
    user: state.user,
    isReady: state.ready,
    isAdmin: state.user?.isAdmin ?? false,
  };
}
