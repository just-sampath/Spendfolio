/** Black or white-ish ink, whichever reads better on a category colour. Category
 * colours are the same in light and dark mode, so their ink must not follow it. */
export function iconInk(tint: string): string {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(tint.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.25 ? '#23362e' : '#ffffff'
}
/** Rows without a category keep the theme's own colours. */
export const iconStyle = (tint?: string) => (tint ? { background: tint, color: iconInk(tint) } : undefined)
