/** A single opaque sRGB swatch. Keep incomplete text editable until it is valid. */
export function normalizeCustomColor(value: string): string | null {
  const hex = value.trim().replace(/^#/, '');
  return /^[\da-f]{6}$/i.test(hex) ? `#${hex.toLowerCase()}` : null;
}
