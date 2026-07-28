const DISPLAY_RATING_FACTOR = 10;

/**
 * Keep the exact aggregate in storage, but never expose floating-point tails
 * such as 2.5841584158415842 in the catalogue UI.
 */
export function formatBookRating(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const rounded = Math.round(value * DISPLAY_RATING_FACTOR) / DISPLAY_RATING_FACTOR;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function formatRatingCount(value: number | null | undefined): string | null {
  if (value == null || !Number.isInteger(value) || value <= 0) return null;

  const lastTwoDigits = value % 100;
  const lastDigit = value % 10;
  const noun = lastTwoDigits >= 11 && lastTwoDigits <= 14
    ? 'оценок'
    : lastDigit === 1
      ? 'оценка'
      : lastDigit >= 2 && lastDigit <= 4
        ? 'оценки'
        : 'оценок';
  return `${value.toLocaleString('ru-RU')} ${noun}`;
}
