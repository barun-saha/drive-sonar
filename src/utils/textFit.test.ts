import { describe, it, expect, vi, afterEach } from 'vitest';
import { truncateToWidth } from './textFit';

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

describe('truncateToWidth grapheme safety', () => {
  // One unit of width per user-perceived character, so a cut inside a cluster would show up as a broken string.
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const measure = (s: string) => [...segmenter.segment(s)].length;
  const graphemeCount = (s: string) => [...segmenter.segment(s)].length;

  it.each([
    ['Bengali conjuncts', 'বাংলা সাহিত্যের ইতিহাস'],
    ['Hindi conjuncts', 'क्षत्रिय ज्ञानवर्धक पुस्तकें'],
    ['emoji with joiners', '👨‍👩‍👧‍👦👨‍👩‍👧‍👦👨‍👩‍👧‍👦abc'],
    ['German umlauts', 'Größenänderungsübersicht'],
    ['Spanish accents', 'canción_información_año'],
  ])('never splits a character cluster: %s', (_label, text) => {
    for (let width = 2; width < graphemeCount(text); width++) {
      const out = truncateToWidth(text, width, measure);
      if (out === '') continue;
      expect(out.endsWith('\u2026')).toBe(true);
      const body = out.slice(0, -1);
      expect(text.startsWith(body)).toBe(true);
      // The kept text must end on a cluster boundary of the original
      const boundaries = new Set([...segmenter.segment(text)].map((s) => s.index));
      expect(boundaries.has(body.length) || body.length === text.length).toBe(true);
      expect(measure(out)).toBeLessThanOrEqual(width);
    }
  });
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

  // The canvas context is cached at module level, so each test loads a fresh copy of the module
  async function loadWith(getContext: () => unknown) {
    vi.resetModules();
    HTMLCanvasElement.prototype.getContext = vi.fn(getContext) as unknown as GetContext;
    const mod = await import('./textFit');
    return { ...mod, getContext: HTMLCanvasElement.prototype.getContext as unknown as ReturnType<typeof vi.fn> };
  }

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    document.body.style.fontFamily = '';
    vi.restoreAllMocks();
  });

  it('measures with the body font at the label size, and reuses the context', async () => {
    document.body.style.fontFamily = 'Georgia';
    const ctx = { font: '', measureText: vi.fn((t: string) => ({ width: t.length * 7 })) };
    const { measureLabel, getContext } = await loadWith(() => ctx);

    expect(measureLabel('hello')).toBe(35);
    expect(measureLabel('hi')).toBe(14);
    expect(ctx.font).toBe('12px Georgia');
    expect(getContext).toHaveBeenCalledTimes(1);
    expect(getContext).toHaveBeenCalledWith('2d');
  });

  it('uses a generic sans-serif font when the body has no font family', async () => {
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ fontFamily: '' } as CSSStyleDeclaration);
    const ctx = { font: '', measureText: vi.fn(() => ({ width: 1 })) };
    const { measureLabel } = await loadWith(() => ctx);

    measureLabel('x');
    expect(ctx.font).toBe('12px sans-serif');
  });

  it('estimates the width when canvas is unavailable, without retrying', async () => {
    const { measureLabel, getContext } = await loadWith(() => null);

    expect(measureLabel('abcd')).toBeCloseTo(4 * 12 * 0.55);
    expect(measureLabel('abcdefgh')).toBeCloseTo(8 * 12 * 0.55);
    expect(getContext).toHaveBeenCalledTimes(1);
  });

  it('estimates the width when creating the context throws', async () => {
    const { measureLabel } = await loadWith(() => {
      throw new Error('canvas blocked');
    });

    expect(measureLabel('abcd')).toBeCloseTo(4 * 12 * 0.55);
  });

  it('is the default measure for truncateToWidth', async () => {
    const ctx = { font: '', measureText: vi.fn((t: string) => ({ width: t.length * 10 })) };
    const { truncateToWidth: truncate } = await loadWith(() => ctx);

    expect(truncate('abcdefghij', 55)).toBe('abcd\u2026');
    expect(truncate('abc', 55)).toBe('abc');
  });
});
