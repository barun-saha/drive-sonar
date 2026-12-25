import { describe, it, expect, vi, afterEach, type Mock } from 'vitest';
import { measureLabel, resetTextFitCaches, splitGraphemes, splitGraphemesFallback, truncateToWidth } from './textFit';

describe('truncateToWidth', () => {
  const measure = (s: string) => s.length * 10; // 10px per character

  it('returns the text unchanged when it fits', () => {
    expect(truncateToWidth('abcde', 50, measure)).toBe('abcde');
  });

  it('truncates with an ellipsis so the result fits the width', () => {
    const out = truncateToWidth('abcdefghij', 55, measure);
    expect(out).toBe('abcd\u2026');
    expect(measure(out)).toBeLessThanOrEqual(55);
  });

  it('returns an empty label when not even one character fits', () => {
    expect(truncateToWidth('abcdefghij', 15, measure)).toBe('');
    expect(truncateToWidth('abcdefghij', 0, measure)).toBe('');
  });
});

// The canvas context, the segmenter, and the fallback pattern are cached, so every test starts from a clean slate
afterEach(() => {
  resetTextFitCaches();
});

describe('truncateToWidth trimming', () => {
  const measure = (s: string) => s.length * 10;

  it('drops trailing whitespace before the ellipsis', () => {
    // Five characters plus the ellipsis would not fit; four ("abc ") do, and the space is trimmed
    expect(truncateToWidth('abc defgh', 55, measure)).toBe('abc\u2026');
  });
});

describe('measureLabel', () => {
  type GetContext = typeof HTMLCanvasElement.prototype.getContext;
  const originalGetContext = HTMLCanvasElement.prototype.getContext;

  function stubCanvas(getContext: () => unknown): Mock {
    const stub = vi.fn(getContext);
    HTMLCanvasElement.prototype.getContext = stub as unknown as GetContext;
    return stub;
  }

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    document.body.style.fontFamily = '';
    vi.restoreAllMocks();
  });

  it('measures with the body font at the label size, and reuses the context', () => {
    document.body.style.fontFamily = 'Georgia';
    const ctx = { font: '', measureText: vi.fn((t: string) => ({ width: t.length * 7 })) };
    const getContext = stubCanvas(() => ctx);

    expect(measureLabel('hello')).toBe(35);
    expect(measureLabel('hi')).toBe(14);
    expect(ctx.font).toBe('12px Georgia');
    expect(getContext).toHaveBeenCalledTimes(1);
    expect(getContext).toHaveBeenCalledWith('2d');
  });

  it('uses a generic sans-serif font when the body has no font family', () => {
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ fontFamily: '' } as CSSStyleDeclaration);
    const ctx = { font: '', measureText: vi.fn(() => ({ width: 1 })) };
    stubCanvas(() => ctx);

    measureLabel('x');
    expect(ctx.font).toBe('12px sans-serif');
  });

  it('estimates the width when canvas is unavailable, without retrying', () => {
    const getContext = stubCanvas(() => null);

    expect(measureLabel('abcd')).toBeCloseTo(4 * 12 * 0.55);
    expect(measureLabel('abcdefgh')).toBeCloseTo(8 * 12 * 0.55);
    expect(getContext).toHaveBeenCalledTimes(1);
  });

  it('estimates the width when creating the context throws', () => {
    stubCanvas(() => {
      throw new Error('canvas blocked');
    });

    expect(measureLabel('abcd')).toBeCloseTo(4 * 12 * 0.55);
  });

  it('is the default measure for truncateToWidth', () => {
    const ctx = { font: '', measureText: vi.fn((t: string) => ({ width: t.length * 10 })) };
    stubCanvas(() => ctx);

    expect(truncateToWidth('abcdefghij', 55)).toBe('abcd\u2026');
    expect(truncateToWidth('abc', 55)).toBe('abc');
  });
});

// Written as escapes, because the joiners and variation selectors are invisible in an editor
const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}';
const THUMB_SKIN_TONE = '\u{1F44D}\u{1F3FD}';
const WOMAN_HEALTH_WORKER = '\u{1F469}\u{1F3FD}\u200D\u2695\uFE0F';
const FLAG_IN = '\u{1F1EE}\u{1F1F3}';
const FLAG_DE = '\u{1F1E9}\u{1F1EA}';
const FLAG_ENGLAND = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}';
const KEYCAP_1 = '1\uFE0F\u20E3';
const HANGUL_JAMO = '한'.normalize('NFD'); // three conjoining jamo, as macOS can store Korean names
const DEVANAGARI_HALF_FORM = 'क्\u200Dष'; // virama, zero-width joiner, then a consonant

// Captured before any test removes it, so the tests have a real segmenter to compare against
const RealSegmenter = Intl.Segmenter;
const segmenter = new RealSegmenter(undefined, { granularity: 'grapheme' });
const graphemeCount = (s: string) => [...segmenter.segment(s)].length;

describe('splitGraphemesFallback', () => {
  it.each([
    ['empty text', '', []],
    ['plain text', 'abc', ['a', 'b', 'c']],
    ['a letter with a combining accent', 'o\u0308k', ['o\u0308', 'k']],
    ['an emoji family', `${FAMILY}a`, [FAMILY, 'a']],
    ['an emoji with a skin tone', `${THUMB_SKIN_TONE}x`, [THUMB_SKIN_TONE, 'x']],
    [
      'an emoji sequence with a skin tone and a variation selector',
      `${WOMAN_HEALTH_WORKER}k`,
      [WOMAN_HEALTH_WORKER, 'k'],
    ],
    ['two flags', `${FLAG_IN}${FLAG_DE}`, [FLAG_IN, FLAG_DE]],
    ['a tag-sequence flag', `${FLAG_ENGLAND}x`, [FLAG_ENGLAND, 'x']],
    ['a keycap', `${KEYCAP_1}2`, [KEYCAP_1, '2']],
    ['Bengali vowel signs and anusvara', 'বাংলা', ['বাং', 'লা']],
    ['a Bengali conjunct', 'ক্ষ', ['ক্ষ']],
    ['Hindi conjuncts', 'क्षत्रिय', ['क्ष', 'त्रि', 'य']],
    ['Kannada vowel signs and anusvara', 'ಕಂಪ್ಯೂಟರ್', ['ಕಂ', 'ಪ್', 'ಯೂ', 'ಟ', 'ರ್']],
    ['Tamil vowel signs and pulli', 'தமிழ்', ['த', 'மி', 'ழ்']],
    ['a Hindi half form with a joiner', DEVANAGARI_HALF_FORM, [DEVANAGARI_HALF_FORM]],
    ['Hangul jamo', HANGUL_JAMO, [HANGUL_JAMO]],
    ['precomposed Hangul', '한글', ['한', '글']],
    ['a line break pair', 'a\r\nb', ['a', '\r\n', 'b']],
    ['a mark after a control character', '\n\u0301', ['\n', '\u0301']],
  ])('keeps %s together', (_label, text, expected) => {
    expect(splitGraphemesFallback(text)).toEqual(expected);
    expect(splitGraphemesFallback(text).join('')).toBe(text);
  });

  it('agrees with Intl.Segmenter on these texts', () => {
    const texts = [
      FAMILY,
      THUMB_SKIN_TONE,
      WOMAN_HEALTH_WORKER,
      FLAG_IN + FLAG_DE,
      KEYCAP_1,
      'বাংলা সাহিত্য',
      'क्षत्रिय ज्ञान',
      'ಕನ್ನಡ ಕಂಪ್ಯೂಟರ್',
      'தமிழ் கோப்பு',
      HANGUL_JAMO,
    ];
    for (const text of texts) {
      expect(splitGraphemesFallback(text)).toEqual(Array.from(segmenter.segment(text), (x) => x.segment));
    }
  });

  it('falls back to code points when Unicode property escapes are not supported', () => {
    vi.stubGlobal('RegExp', function () {
      throw new SyntaxError('Invalid property name');
    });
    try {
      expect(splitGraphemesFallback('a\u{1F44D}b')).toEqual(['a', '\u{1F44D}', 'b']);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('splitGraphemes', () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(Intl, 'Segmenter')!;

  afterEach(() => {
    Object.defineProperty(Intl, 'Segmenter', originalDescriptor);
  });

  function setUp(withSegmenter: boolean) {
    if (!withSegmenter) Object.defineProperty(Intl, 'Segmenter', { ...originalDescriptor, value: undefined });
  }

  it('uses Intl.Segmenter when it is available', () => {
    setUp(true);
    expect(splitGraphemes('বাংলা')).toEqual(['বাং', 'লা']);
  });

  it('uses the fallback when Intl.Segmenter is missing', () => {
    setUp(false);
    expect(splitGraphemes(`${FAMILY}a`)).toEqual([FAMILY, 'a']);
    expect(splitGraphemes('বাংলা')).toEqual(['বাং', 'লা']);
  });

  it('is exported for direct use', () => {
    expect(splitGraphemes('ab')).toEqual(['a', 'b']);
  });

  describe.each([
    ['Intl.Segmenter', true],
    ['the fallback splitter', false],
  ])('truncateToWidth with %s', (_label, withSegmenter) => {
    // One unit of width per user-perceived character, so a cut inside a cluster would show up as a broken string
    const measure = (s: string) => graphemeCount(s);

    it.each([
      ['Bengali conjuncts', 'বাংলা সাহিত্যের ইতিহাস ক্ষ জ্ঞ'],
      ['Hindi conjuncts', 'क्षत्रिय ज्ञानवर्धक पुस्तकें'],
      ['Hindi half forms', `${DEVANAGARI_HALF_FORM}${DEVANAGARI_HALF_FORM}${DEVANAGARI_HALF_FORM}abc`],
      ['Kannada vowel signs and viramas', 'ಕನ್ನಡ ಕಂಪ್ಯೂಟರ್ ಕಡತಗಳು'],
      ['Tamil vowel signs and pulli', 'தமிழ் கோப்புறைகள்'],
      ['emoji with joiners and skin tones', `${FAMILY}${THUMB_SKIN_TONE}${FAMILY}${WOMAN_HEALTH_WORKER}abc`],
      ['flags', `${FLAG_IN}${FLAG_DE}${FLAG_ENGLAND}abc`],
      ['decomposed Hangul', `${HANGUL_JAMO}${HANGUL_JAMO}${HANGUL_JAMO}abc`],
      ['German umlauts', 'Größenänderungsübersicht'],
      ['Spanish accents', 'canción_información_año'],
    ])('never splits a character: %s', (_name, text) => {
      setUp(withSegmenter);
      const boundaries = new Set([...segmenter.segment(text)].map((x) => x.index));

      for (let width = 2; width < graphemeCount(text); width++) {
        const out = truncateToWidth(text, width, measure);

        // At these widths at least one character plus the ellipsis always fits
        expect(out).not.toBe('');
        expect(out.endsWith('\u2026')).toBe(true);
        const body = out.slice(0, -1);
        expect(text.startsWith(body)).toBe(true);
        expect(boundaries.has(body.length)).toBe(true);
        expect(measure(out)).toBeLessThanOrEqual(width);
      }
    });
  });
});
