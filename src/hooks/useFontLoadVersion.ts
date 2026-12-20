import { useEffect, useState } from 'react';

/**
 * A counter that increments each time the browser finishes loading web fonts.
 * Anything measured with the chart font (e.g. truncated labels) can depend on it to re-measure once the real font is
 * in: fonts such as Noto Sans Bengali load lazily on first use, so the first measurement may use fallback metrics.
 */
export function useFontLoadVersion(): number {
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    if (!fonts) return;
    const bump = () => setVersion((v) => v + 1);
    fonts.addEventListener('loadingdone', bump);
    return () => fonts.removeEventListener('loadingdone', bump);
  }, []);

  return version;
}
