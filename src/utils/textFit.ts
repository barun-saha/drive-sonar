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
let fallbackPattern: RegExp | null | undefined;

/** Forgets the cached canvas context, segmenter, and fallback pattern, so the next call detects them afresh. For tests. */
export function resetTextFitCaches(): void {
  measureContext = undefined;
  segmenter = undefined;
  fallbackPattern = undefined;
}

// Viramas of the scripts whose conjuncts Unicode 15.1 treats as one grapheme (Devanagari, Bengali, Gujarati, Odia,
// Telugu, and Malayalam): a virama followed by a consonant continues the cluster.
const VIRAMAS = String.raw`\u094D\u09CD\u0ACD\u0B4D\u0C4D\u0D4D`;
const HANGUL_L = String.raw`[\u1100-\u115F\uA960-\uA97C]`;
const HANGUL_V = String.raw`[\u1160-\u11A7\uD7B0-\uD7C6]`;
const HANGUL_T = String.raw`[\u11A8-\u11FF\uD7CB-\uD7FB]`;
const CONTROL = String.raw`[\p{Cc}\p{Zl}\p{Zp}]`;

// What may follow a base character without starting a new cluster
const EXTENDER = [
  String.raw`[${VIRAMAS}](?:\p{M}|\u200C|\u200D)*\p{Lo}`, // virama + consonant, even with marks or a joiner between, as in ক্ষ or क्ष
  String.raw`\u200D\p{Extended_Pictographic}`, // emoji joined with a zero-width joiner
  String.raw`[\p{M}\p{Emoji_Modifier}\u{E0020}-\u{E007F}]`, // marks, variation selectors, skin tones, tags
  String.raw`\u200C`, // zero-width non-joiner
  String.raw`\u200D`, // zero-width joiner
].join('|');

const BASE = [
  String.raw`\p{Regional_Indicator}{2}`, // a flag
  String.raw`${HANGUL_L}*(?:${HANGUL_V}+|[\uAC00-\uD7A3]${HANGUL_V}*)${HANGUL_T}*`, // a Hangul syllable, composed or as jamo
  `${HANGUL_L}+`,
  `${HANGUL_T}+`,
  String.raw`[^\p{Cc}\p{Zl}\p{Zp}]`,
].join('|');

const FALLBACK_SOURCE = String.raw`\r\n|${CONTROL}|(?:${BASE})(?:${EXTENDER})*`;

/**
 * Splits text into grapheme clusters without Intl.Segmenter (WebKit before Safari 14.1, for example).
 * Approximates Unicode extended grapheme clusters: combining marks and variation selectors, emoji with skin tones,
 * joiners, and tags, flags, keycaps, Indic conjuncts, Hangul jamo, and CRLF stay together. It matched Intl.Segmenter
 * on randomly generated text in each of those scripts; it can still differ on nonsensical mixes, such as an Indic
 * virama after an emoji, and does not cover rarer rules such as prepended characters.
 * The pattern is built on first use, so an engine without Unicode property escapes falls back to code points
 * instead of failing when the module loads.
 */
export function splitGraphemesFallback(text: string): string[] {
  if (fallbackPattern === undefined) {
    try {
      fallbackPattern = new RegExp(FALLBACK_SOURCE, 'gu');
    } catch {
      fallbackPattern = null;
    }
  }
  return fallbackPattern ? (text.match(fallbackPattern) ?? []) : Array.from(text);
}

/** Splits into user-perceived characters, so Indic conjuncts, combining marks and emoji are never cut in half. */
export function splitGraphemes(text: string): string[] {
  if (segmenter === undefined) {
    segmenter =
      typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  }
  return segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : splitGraphemesFallback(text);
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
