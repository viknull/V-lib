/**
 * Converts the line-break tags found in imported review text to plain text.
 *
 * Reviews are rendered as text deliberately, so do not use HTML rendering here.
 */
export function normalizeReviewText(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/<\s*\/?\s*br\s*\/?\s*>/gi, '\n')
    .trim();
}
