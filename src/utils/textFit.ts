export const LABEL_FONT_SIZE = 12;
const ELLIPSIS = '\u2026';

let measureContext: CanvasRenderingContext2D | null | undefined;

/** Pixel width of `text` in the chart label font; falls back to an estimate where canvas is unavailable. */
export function measureLabel(text: string): number {
  if (measureContext === undefined) {
    try {
      measureContext = document.createElement('canvas').getContext('2d');
      if (measureContext) {
        const family = getComputedStyle(document.body).fontFamily || 'sans-serif';
        measureContext.font = `${LABEL_FONT_SIZE}px ${family}`;
      }
    } catch {
      measureContext = null;
    }
  }
  return measureContext ? measureContext.measureText(text).width : text.length * LABEL_FONT_SIZE * 0.55;
}

let segmenter: Intl.Segmenter | null | undefined;

/** Splits into user-perceived characters, so Indic conjuncts, combining marks and emoji are never cut in half. */
function splitGraphemes(text: string): string[] {
  if (segmenter === undefined) {
    segmenter =
      typeof Intl !== 'undefined' && 'Segmenter' in Intl
        ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
        : null;
  }
  return segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : Array.from(text);
}

/**
 * Longest prefix of `text` that fits `maxWidth` once an ellipsis is appended.
 * Cuts only on grapheme boundaries. Returns '' when not even one character plus the ellipsis fits.
 */
export function truncateToWidth(text: string, maxWidth: number, measure: (s: string) => number = measureLabel): string {
  if (maxWidth <= 0) return '';
  if (measure(text) <= maxWidth) return text;

  const graphemes = splitGraphemes(text);
  let lo = 0;
  let hi = graphemes.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(graphemes.slice(0, mid).join('') + ELLIPSIS) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return lo === 0 ? '' : graphemes.slice(0, lo).join('').trimEnd() + ELLIPSIS;
}
