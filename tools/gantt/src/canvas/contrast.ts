/**
 * Color contrast helpers for SVG text readability.
 *
 * Two mechanisms work together:
 *
 *   1. **pickTextColor** — given a background hex colour, returns a
 *      contrasting fill + halo (stroke) pair so text is readable
 *      regardless of whether it sits on a dark or light bar.
 *
 *   2. **HALO_STYLE** — React SVG attributes that create a white-outline
 *      "paint-order: stroke" effect around any text element, making it
 *      readable even when overlapping a milestone diamond, guideline, or
 *      another bar. Apply these attributes to every `<text>` in the SVG.
 */

// ────────────────────────────────────────────────────────────────────
// WCAG relative luminance
// ────────────────────────────────────────────────────────────────────

function linearize(c: number): number {
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  const raw = hex.startsWith('#') ? hex.slice(1) : hex;
  const r = parseInt(raw.slice(0, 2), 16) / 255;
  const g = parseInt(raw.slice(2, 4), 16) / 255;
  const b = parseInt(raw.slice(4, 6), 16) / 255;
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

// ────────────────────────────────────────────────────────────────────
// Text colour for a given bar / background colour
// ────────────────────────────────────────────────────────────────────

export interface TextColors {
  /** SVG fill for the text characters. */
  fill: string;
  /** SVG stroke (halo outline) behind the characters. */
  halo: string;
}

/**
 * Pick a contrasting text colour for text rendered on top of `bgHex`.
 *
 * Dark backgrounds → white text + semi-transparent black halo.
 * Light backgrounds → dark text + white halo.
 */
export function pickTextColor(bgHex: string): TextColors {
  const lum = relativeLuminance(bgHex);
  if (lum > 0.4) {
    return { fill: '#1a1a1a', halo: '#ffffff' };
  }
  return { fill: '#ffffff', halo: '#333333' };
}

// ────────────────────────────────────────────────────────────────────
// Reusable React SVG style objects
// ────────────────────────────────────────────────────────────────────

/** React SVG attributes for the halo outline effect. Spread these onto
 *  any `<text>` element together with `fill` and `stroke` from
 *  `pickTextColor`. */
export const HALO_ATTRS = {
  paintOrder: 'stroke' as const,
  strokeLinejoin: 'round' as const,
  strokeWidth: 3,
} as const;

/** SVG attribute string for the export renderer (kebab-case). */
export const HALO_SVG =
  'paint-order="stroke" stroke-linejoin="round" stroke-width="3"';
