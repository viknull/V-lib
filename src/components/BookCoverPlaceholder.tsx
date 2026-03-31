'use client';

import { useMemo } from 'react';

interface BookCoverPlaceholderProps {
  title: string;
  author?: string;
  className?: string;
}

// Stable hash from string → number for consistent pattern per book
function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

// Break text into lines that fit within maxWidth (approximate char count)
function wrapText(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (lines.length >= maxLines) break;
    const test = current ? `${current} ${word}` : word;
    if (test.length > maxChars && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current && lines.length < maxLines) {
    if (current.length > maxChars) {
      lines.push(current.slice(0, maxChars - 1) + '\u2026');
    } else {
      lines.push(current);
    }
  }
  // If we ran out of lines but had more words, add ellipsis to last line
  if (lines.length === maxLines && words.length > 0) {
    const last = lines[lines.length - 1];
    if (current && current !== last) {
      lines[lines.length - 1] = last.length > maxChars - 1
        ? last.slice(0, maxChars - 1) + '\u2026'
        : last + '\u2026';
    }
  }
  return lines;
}

export default function BookCoverPlaceholder({ title, author, className = '' }: BookCoverPlaceholderProps) {
  const seed = useMemo(() => hashStr(title + (author || '')), [title, author]);

  // Pick a subtle grey hue variation per book so they don't all look identical
  const baseLightness = 72 + (seed % 12);        // 72–83
  const accentLightness = baseLightness - 18;     // darker accent
  const hue = seed % 360;
  const sat = 4 + (seed % 6);                     // 4–9% — very desaturated grey

  const bg1 = `hsl(${hue}, ${sat}%, ${baseLightness}%)`;
  const bg2 = `hsl(${hue}, ${sat}%, ${baseLightness - 8}%)`;
  const accent = `hsl(${hue}, ${sat + 3}%, ${accentLightness}%)`;
  const textColor = `hsl(${hue}, ${sat + 2}%, 28%)`;
  const textColorLight = `hsl(${hue}, ${sat}%, 40%)`;

  // Decorative line pattern offset based on seed
  const patternY = 30 + (seed % 20);

  // Word-wrap title and author for SVG text
  const fontSize = title.length > 60 ? 11 : title.length > 30 ? 13 : 15;
  const charsPerLine = Math.floor(160 / (fontSize * 0.55));
  const titleLines = useMemo(() => wrapText(title, charsPerLine, 6), [title, charsPerLine]);

  const authorFontSize = author && author.length > 40 ? 10 : 11;
  const authorCharsPerLine = Math.floor(160 / (authorFontSize * 0.55));
  const authorLines = useMemo(
    () => author ? wrapText(author, authorCharsPerLine, 2) : [],
    [author, authorCharsPerLine]
  );

  const titleBlockY = patternY + 28;
  const titleLineHeight = fontSize * 1.4;

  return (
    <svg
      viewBox="0 0 200 300"
      xmlns="http://www.w3.org/2000/svg"
      className={`w-full h-full ${className}`}
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <linearGradient id={`bg-${seed}`} x1="0" y1="0" x2="0.3" y2="1">
          <stop offset="0%" stopColor={bg1} />
          <stop offset="100%" stopColor={bg2} />
        </linearGradient>
      </defs>

      {/* Background */}
      <rect width="200" height="300" fill={`url(#bg-${seed})`} />

      {/* Spine shadow */}
      <rect x="0" y="0" width="8" height="300" fill={accent} opacity="0.5" />

      {/* Top decorative line */}
      <line x1="24" y1={patternY} x2="176" y2={patternY} stroke={accent} strokeWidth="0.8" opacity="0.6" />
      <line x1="24" y1={patternY + 6} x2="176" y2={patternY + 6} stroke={accent} strokeWidth="0.4" opacity="0.4" />

      {/* Title */}
      <text
        textAnchor="middle"
        fontFamily="Georgia, 'Times New Roman', serif"
        fontSize={fontSize}
        fontWeight={600}
        fill={textColor}
      >
        {titleLines.map((line, i) => (
          <tspan key={i} x="100" y={titleBlockY + i * titleLineHeight}>
            {line}
          </tspan>
        ))}
      </text>

      {/* Separator before author */}
      <line x1="60" y1="210" x2="140" y2="210" stroke={accent} strokeWidth="0.5" opacity="0.5" />

      {/* Author */}
      {authorLines.length > 0 && (
        <text
          textAnchor="middle"
          fontFamily="Georgia, 'Times New Roman', serif"
          fontSize={authorFontSize}
          fill={textColorLight}
        >
          {authorLines.map((line, i) => (
            <tspan key={i} x="100" y={222 + i * (authorFontSize * 1.35)}>
              {line}
            </tspan>
          ))}
        </text>
      )}

      {/* Bottom decorative lines */}
      <line x1="24" y1="278" x2="176" y2="278" stroke={accent} strokeWidth="0.4" opacity="0.4" />
      <line x1="24" y1="284" x2="176" y2="284" stroke={accent} strokeWidth="0.8" opacity="0.6" />

      {/* Subtle border */}
      <rect x="0" y="0" width="200" height="300" fill="none" stroke={accent} strokeWidth="1" opacity="0.3" />
    </svg>
  );
}
