'use client';

import { useEffect, useRef } from 'react';
import RawImage from '@/components/RawImage';

// ─── Native variant ───────────────────────────────────────────────────────────
// Uses browser's built-in loading="lazy". Zero JS overhead, HTTP cache works
// out of the box, no blob URLs. Fade-in via onLoad.

function NativeLazyCover({ bookId, alt, className = '' }: LazyCoverProps) {
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const img = imgRef.current;
    if (!img) return;

    if (img.complete && img.naturalWidth > 0) {
      img.classList.replace('opacity-0', 'opacity-100');
    } else if (img.complete) {
      img.style.display = 'none';
    }
  }, [bookId]);

  return (
    <RawImage
      ref={imgRef}
      src={`/api/covers/${bookId}`}
      alt={alt}
      loading="lazy"
      onLoad={(e) => e.currentTarget.classList.replace('opacity-0', 'opacity-100')}
      onError={(e) => { e.currentTarget.style.display = 'none'; }}
      className={`opacity-0 transition-opacity duration-300 ${className}`}
    />
  );
}

// ─── Custom variant ───────────────────────────────────────────────────────────
// Throttled queue (MAX_CONCURRENT), IntersectionObserver with rootMargin,
// debounce on scroll, img.decode() for jank-free reveal.
// Use when you need precise control over load order / concurrency.

// requestIdleCallback polyfill (Safari)
const rIC =
  typeof window !== 'undefined' && typeof requestIdleCallback !== 'undefined'
    ? requestIdleCallback
    : (cb: () => void) => setTimeout(cb, 1) as unknown as number;

const cIC =
  typeof window !== 'undefined' && typeof cancelIdleCallback !== 'undefined'
    ? cancelIdleCallback
    : (id: number) => clearTimeout(id);

const MAX_CONCURRENT = 4;
let active = 0;

interface QueueItem {
  isCancelled: () => boolean;
  start: () => void;
}

const queue: QueueItem[] = [];

function release() {
  active--;
  drain();
}

function drain() {
  while (active < MAX_CONCURRENT && queue.length > 0) {
    const item = queue.shift()!;
    if (item.isCancelled()) continue;
    active++;
    item.start();
  }
}

type Callbacks = { onEnter: () => void; onLeave: () => void };
const cbMap = new Map<Element, Callbacks>();
let observer: IntersectionObserver | null = null;

function getObserver() {
  if (!observer) {
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          cbMap.get(entry.target)?.[entry.isIntersecting ? 'onEnter' : 'onLeave']();
        }
      },
      { rootMargin: '200px' }
    );
  }
  return observer;
}

function observe(el: Element, cbs: Callbacks) {
  cbMap.set(el, cbs);
  getObserver().observe(el);
}

function unobserve(el: Element) {
  cbMap.delete(el);
  getObserver().unobserve(el);
}

const DEBOUNCE_MS = 120;

function CustomLazyCover({ bookId, alt, className = '' }: LazyCoverProps) {
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const img = imgRef.current!;
    if (!img) return;

    const url = `/api/covers/${bookId}`;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let idleHandle: number | null = null;
    let cancelled = false;
    let loaded = false;
    let isActive = false;

    function show() {
      idleHandle = rIC(() => {
        if (!cancelled) img.classList.replace('opacity-0', 'opacity-100');
      }) as number;
    }

    function startLoad() {
      queue.push({
        isCancelled: () => cancelled,
        start() {
          isActive = true;

          img.onload = () => {
            img.onload = null;
            img.onerror = null;
            isActive = false;
            loaded = true;
            img.decode().then(show).catch(() => { img.style.display = 'none'; });
            release();
          };

          img.onerror = () => {
            img.onload = null;
            img.onerror = null;
            isActive = false;
            loaded = true;
            img.style.display = 'none';
            release();
          };

          img.src = url;
        },
      });
      drain();
    }

    function cancelPending() {
      cancelled = true;
      if (timer) { clearTimeout(timer); timer = null; }
      if (idleHandle != null) { cIC(idleHandle); idleHandle = null; }
      if (isActive) {
        img.onload = null;
        img.onerror = null;
        img.src = '';
        isActive = false;
        release();
      }
    }

    observe(img, {
      onEnter() {
        if (loaded) return;
        cancelled = false;
        timer = setTimeout(startLoad, DEBOUNCE_MS);
      },
      onLeave: cancelPending,
    });

    return () => {
      cancelPending();
      unobserve(img!);
    };
  }, [bookId]);

  return (
    <RawImage
      ref={imgRef}
      alt={alt}
      className={`opacity-0 transition-opacity duration-300 ${className}`}
    />
  );
}

// ─── Public API ───────────────────────────────────────────────────────────────

interface LazyCoverProps {
  bookId: number;
  alt: string;
  className?: string;
  /** Use custom queue-based loader instead of native loading="lazy". Default: false. */
  customLoader?: boolean;
}

export default function LazyCover({ customLoader = false, ...props }: LazyCoverProps) {
  return customLoader ? <CustomLazyCover {...props} /> : <NativeLazyCover {...props} />;
}
