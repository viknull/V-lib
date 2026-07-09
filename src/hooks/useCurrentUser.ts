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
  return {
    id: user.id,
    username: user.username,
    isAdmin: user.username === 'admin',
  };
}

export function readCachedCurrentUser(): CurrentUser | null {
  if (memoryUser !== undefined) return memoryUser;
  if (typeof window === 'undefined') return null;

  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null');
    memoryUser = normalizeUser(parsed);
  } catch {
    memoryUser = null;
  }

  return memoryUser;
}

export function cacheCurrentUser(rawUser: unknown): CurrentUser | null {
  const user = normalizeUser(rawUser);
  memoryUser = user;

  if (typeof window !== 'undefined') {
    if (user) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(user));
    } else {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  }

  return user;
}

export function clearCachedCurrentUser(): void {
  memoryUser = null;
  pendingRequest = null;
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(STORAGE_KEY);
  }
}

export function refreshCurrentUser(): Promise<CurrentUser | null> {
  if (pendingRequest) return pendingRequest;

  const cachedUser = readCachedCurrentUser();
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return Promise.resolve(cachedUser);
  }

  pendingRequest = fetchAuthUser()
    .then((rawUser) => {
      if (!rawUser) {
        clearCachedCurrentUser();
        return null;
      }
      return cacheCurrentUser(rawUser);
    })
    .catch(() => {
      return readCachedCurrentUser();
    })
    .finally(() => {
      pendingRequest = null;
    });

  return pendingRequest;
}

export function useCurrentUser() {
  const [user, setUser] = useState<CurrentUser | null>(() => readCachedCurrentUser());

  useEffect(() => {
    let alive = true;

    refreshCurrentUser().then((freshUser) => {
      if (alive) setUser(freshUser);
    });
    return () => {
      alive = false;
    };
  }, []);

  return {
    user,
    isReady: true,
    isAdmin: user?.isAdmin ?? false,
  };
}
