'use client';

import { useState, useEffect, useRef } from 'react';

interface ReaderProgressBarProps {
  fraction: number;          // 0-1
  onSeek?: (fraction: number) => void;
}

/** Full expanded height in px. */
const EXPANDED_HEIGHT_PX = 40;
/** Thin strip height always visible at the bottom. */
const STRIP_HEIGHT_PX = 4;
/** Show when cursor enters the bottom half of the expanded bar. */
const HOVER_THRESHOLD = EXPANDED_HEIGHT_PX / 2;

/**
 * Container is always EXPANDED_HEIGHT_PX tall so click coordinates are always accurate.
 * When not hovered the controls area is invisible + pointer-events:none so clicks/content
 * underneath are unaffected. Only the 4px fill strip at the bottom is always visible.
 */
export default function ReaderProgressBar({ fraction, onSeek }: ReaderProgressBarProps) {
  const [hovered, setHovered] = useState(false);
  const [seeking, setSeeking] = useState(false);
  const [seekState, setSeekState] = useState<{ value: number | null; committed: number | null }>({
    value: null,
    committed: null,
  });

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      const fromBottom = window.innerHeight - e.clientY;
      if (fromBottom <= HOVER_THRESHOLD) {
        setHovered(true);
      } else if (fromBottom > EXPANDED_HEIGHT_PX && !seeking) {
        setHovered(false);
      }
    };
    const onMouseLeave = () => {
      if (!seeking) setHovered(false);
    };
    window.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseleave', onMouseLeave);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseleave', onMouseLeave);
    };
  }, [seeking]);

  const committedReached = seekState.committed !== null && Math.abs(fraction - seekState.committed) < 0.005;
  const seekValue = committedReached ? null : seekState.value;
  const displayFraction = seekValue !== null ? seekValue : (isFinite(fraction) ? fraction : 0);
  const pct = Math.round(displayFraction * 100);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSeeking(true);
    setSeekState({ value: parseInt(e.target.value) / 1000, committed: null });
  };

  const commitSeek = (e: React.SyntheticEvent<HTMLInputElement>) => {
    const f = parseInt((e.target as HTMLInputElement).value) / 1000;
    setSeekState({ value: f, committed: f });
    onSeek?.(f);
    setSeeking(false);
  };

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    // Use the range input's rect so the click fraction matches where the thumb would land.
    const rect = inputRef.current?.getBoundingClientRect() ?? containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const f = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setSeekState({ value: f, committed: f });
    onSeek?.(f);
  };

  return (
    <div
      ref={containerRef}
      className="absolute bottom-0 left-0 right-0 z-30"
      style={{ height: EXPANDED_HEIGHT_PX, pointerEvents: 'none' }}
    >
      {/* Controls — upper part, interactive only when hovered. */}
      <div
        className="absolute left-0 right-0 flex items-center gap-3 px-4 bg-base-100/90 backdrop-blur-sm border-t border-base-200 cursor-pointer"
        style={{
          bottom: STRIP_HEIGHT_PX,
          height: EXPANDED_HEIGHT_PX - STRIP_HEIGHT_PX,
          opacity: hovered ? 1 : 0,
          pointerEvents: hovered ? 'auto' : 'none',
          transition: hovered ? 'opacity 0.18s' : 'none',
        }}
        onClick={handleClick}
      >
        <span className="text-xs font-mono w-8 text-right tabular-nums flex-shrink-0 text-base-content/60 select-none">
          {pct}%
        </span>
        <input
          ref={inputRef}
          type="range"
          min={0}
          max={1000}
          value={Math.round(displayFraction * 1000)}
          className="range range-xs range-primary flex-1"
          onChange={handleChange}
          onMouseUp={commitSeek}
          onTouchEnd={commitSeek}
        />
      </div>

      {/* Thin strip — always visible and clickable at the very bottom. */}
      <div
        className="absolute bottom-0 left-0 right-0 bg-base-300 cursor-pointer"
        style={{
          height: STRIP_HEIGHT_PX,
          pointerEvents: 'auto',
          opacity: hovered ? 0 : 1,
          transition: hovered ? 'opacity 0.18s' : 'none',
        }}
        onClick={handleClick}
      >
        <div
          className="h-full bg-primary"
          style={{
            width: `${displayFraction * 100}%`,
            transition: seeking ? 'none' : 'width 0.3s',
          }}
        />
      </div>
    </div>
  );
}
