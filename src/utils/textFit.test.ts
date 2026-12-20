import { describe, it, expect } from 'vitest';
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
