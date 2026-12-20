import { useEffect, useState } from 'react';

/**
 * A counter that increments each time the browser finishes loading web fonts.
 * Anything measured with the chart font (e.g. truncated labels) can depend on it to re-measure once the real font is
 * in: fonts such as Noto Sans Bengali load lazily on first use, so the first measurement may use fallback metrics.
 */
export function useFontLoadVersion(): number {
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const fonts = document.fonts;
    if (!fonts) return;

    let active = true;
    const bump = () => {
      if (active) setVersion((v) => v + 1);
    };

    // Subscribe first, so no later load is missed...
    fonts.addEventListener('loadingdone', bump);
    // ...then re-measure once for anything that finished before the subscription. `ready` resolves at once when no
    // load is pending, so this also covers a load that completed between the render and this effect.
    void fonts.ready.then(bump);

    return () => {
      active = false;
      fonts.removeEventListener('loadingdone', bump);
    };
  }, []);

  return version;
}
