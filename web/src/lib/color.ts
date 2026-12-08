/** An opaque RGB swatch. Accept an optional FF alpha byte when pasting printer colors. */
export function normalizeCustomColor(value: string): string | null {
  const hex = value.trim().replace(/^#/, '');
  return /^[\da-f]{6}(?:ff)?$/i.test(hex)
    ? `#${hex.slice(0, 6).toLowerCase()}`
    : null;
}
