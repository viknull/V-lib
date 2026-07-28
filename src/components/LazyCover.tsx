'use client';

import { useEffect, useRef } from 'react';
import RawImage from '@/components/RawImage';

export type CoverLoadingStrategy = 'priority' | 'eager' | 'queued';

interface LazyCoverProps {
  bookId: number;
  alt: string;
  className?: string;
  coverVersion?: number;
  loadingStrategy?: CoverLoadingStrategy;
  sizes?: string;
}

const MAX_CONCURRENT = 4;
/**
 * Match the actual catalog grid instead of approximating it with 20vw.
 *
 * The main area has 1rem horizontal padding, 0.5rem column gaps and, from
 * the lg breakpoint, a fixed 18rem sidebar.  The previous 20vw declaration
 * therefore advertised a ~216px image for a 143px card at a 1080px desktop
 * viewport and made the browser select the 320px candidate.
 */
const DEFAULT_SIZES = [
  '(max-width: 767px) calc(33.333vw - 16px)',
  '(max-width: 1023px) calc(20vw - 13px)',
  '(max-width: 1279px) calc(20vw - 70px)',
  'calc(14.286vw - 53px)',
].join(', ');
let activeLoads = 0;

interface QueueItem {
  cancelled: boolean;
  start: () => void;
}

const queue: QueueItem[] = [];

function releaseQueueSlot(): void {
  activeLoads = Math.max(0, activeLoads - 1);
  drainQueue();
}

function drainQueue(): void {
  while (activeLoads < MAX_CONCURRENT && queue.length > 0) {
    const item = queue.shift()!;
    if (item.cancelled) continue;
    activeLoads++;
    item.start();
  }
}

function buildCoverUrl(bookId: number, variant: 'card' | 'card-2x', version?: number): string {
  const params = new URLSearchParams({ variant });
  if (version != null) params.set('v', String(version));
  return `/api/covers/${bookId}?${params}`;
}

function coverUrls(bookId: number, version?: number): { src: string; srcSet: string } {
  const oneX = buildCoverUrl(bookId, 'card', version);
  const twoX = buildCoverUrl(bookId, 'card-2x', version);
  return { src: oneX, srcSet: `${oneX} 160w, ${twoX} 320w` };
}

/**
 * Eager covers are fully renderable in server HTML. In particular, the LCP
 * image must not depend on React hydration to remove an opacity class.
 */
function EagerCover({
  bookId,
  alt,
  className = '',
  coverVersion,
  loadingStrategy,
  sizes = DEFAULT_SIZES,
}: LazyCoverProps & { loadingStrategy: 'priority' | 'eager' }) {
  const urls = coverUrls(bookId, coverVersion);
  const priority = loadingStrategy === 'priority';

  return (
    <RawImage
      src={urls.src}
      srcSet={urls.srcSet}
      sizes={sizes}
      alt={alt}
      loading="eager"
      fetchPriority={priority ? 'high' : 'auto'}
      decoding={priority ? 'sync' : 'async'}
      onError={(event) => { event.currentTarget.style.display = 'none'; }}
      className={className}
    />
  );
}

/** Load below-the-fold covers through a small global queue. */
function QueuedCover({
  bookId,
  alt,
  className = '',
  coverVersion,
  sizes = DEFAULT_SIZES,
}: LazyCoverProps) {
  const imageRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const image = imageRef.current;
    if (!image) return;

    const urls = coverUrls(bookId, coverVersion);
    let loaded = false;
    let scheduled: QueueItem | null = null;
    let ownsQueueSlot = false;
    let disposed = false;

    const finish = (visible: boolean) => {
      if (ownsQueueSlot) {
        ownsQueueSlot = false;
        releaseQueueSlot();
      }
      loaded = true;
      scheduled = null;
      if (disposed) return;
      if (visible) image.classList.replace('opacity-0', 'opacity-100');
      else image.style.display = 'none';
    };

    const schedule = () => {
      if (loaded || scheduled) return;
      const item: QueueItem = {
        cancelled: false,
        start: () => {
          if (disposed || item.cancelled) {
            releaseQueueSlot();
            return;
          }
          ownsQueueSlot = true;
          image.onload = () => {
            image.onload = null;
            image.onerror = null;
            void image.decode().then(
              () => finish(true),
              () => finish(image.naturalWidth > 0),
            );
          };
          image.onerror = () => {
            image.onload = null;
            image.onerror = null;
            finish(false);
          };
          image.srcset = urls.srcSet;
          image.sizes = sizes;
          image.src = urls.src;
        },
      };
      scheduled = item;
      queue.push(item);
      drainQueue();
    };

    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) schedule();
    }, { rootMargin: '300px 0px' });
    observer.observe(image);

    return () => {
      disposed = true;
      observer.disconnect();
      if (scheduled && !ownsQueueSlot) scheduled.cancelled = true;
      image.onload = null;
      image.onerror = null;
      if (ownsQueueSlot) {
        ownsQueueSlot = false;
        releaseQueueSlot();
      }
    };
  }, [bookId, coverVersion, sizes]);

  return (
    <RawImage
      ref={imageRef}
      alt={alt}
      decoding="async"
      className={`opacity-0 transition-opacity duration-150 ${className}`}
    />
  );
}

export default function LazyCover({ loadingStrategy = 'eager', ...props }: LazyCoverProps) {
  return loadingStrategy === 'queued'
    ? <QueuedCover {...props} loadingStrategy={loadingStrategy} />
    : <EagerCover {...props} loadingStrategy={loadingStrategy} />;
}
