import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { useFontLoadVersion } from './useFontLoadVersion';

/** A stand-in for document.fonts: an event target with a `ready` promise the test controls. */
function installFonts(ready: Promise<unknown> = Promise.resolve()) {
  const fonts = Object.assign(new EventTarget(), { ready });
  Object.defineProperty(document, 'fonts', { value: fonts, configurable: true });
  return fonts;
}

describe('useFontLoadVersion', () => {
  afterEach(() => {
    Reflect.deleteProperty(document, 'fonts');
  });

  it('stays at 0 when the Font Loading API is unavailable', () => {
    const { result } = renderHook(() => useFontLoadVersion());
    expect(result.current).toBe(0);
  });

  it('re-measures once after mounting, covering a load that finished before the subscription', async () => {
    installFonts(Promise.resolve());

    const { result } = renderHook(() => useFontLoadVersion());
    expect(result.current).toBe(0);

    await act(async () => {});
    expect(result.current).toBe(1);
  });

  it('waits for pending loads to settle before the first re-measure', async () => {
    let finishLoading!: () => void;
    installFonts(new Promise<void>((resolve) => (finishLoading = resolve)));

    const { result } = renderHook(() => useFontLoadVersion());
    await act(async () => {});
    expect(result.current).toBe(0);

    await act(async () => finishLoading());
    expect(result.current).toBe(1);
  });

  it('increments each time fonts finish loading', async () => {
    const fonts = installFonts();
    const { result } = renderHook(() => useFontLoadVersion());
    await act(async () => {});
    expect(result.current).toBe(1);

    act(() => {
      fonts.dispatchEvent(new Event('loadingdone'));
    });
    expect(result.current).toBe(2);

    act(() => {
      fonts.dispatchEvent(new Event('loadingdone'));
    });
    expect(result.current).toBe(3);
  });

  it('stops listening on unmount and ignores a ready promise that settles afterwards', async () => {
    let finishLoading!: () => void;
    const fonts = installFonts(new Promise<void>((resolve) => (finishLoading = resolve)));
    const remove = vi.spyOn(fonts, 'removeEventListener');

    const { result, unmount } = renderHook(() => useFontLoadVersion());
    unmount();
    expect(remove).toHaveBeenCalledWith('loadingdone', expect.any(Function));

    await act(async () => finishLoading());
    fonts.dispatchEvent(new Event('loadingdone'));
    expect(result.current).toBe(0);
  });
});
