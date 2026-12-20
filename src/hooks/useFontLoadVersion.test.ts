import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { useFontLoadVersion } from './useFontLoadVersion';

describe('useFontLoadVersion', () => {
  afterEach(() => {
    Reflect.deleteProperty(document, 'fonts');
  });

  it('stays at 0 when the Font Loading API is unavailable', () => {
    const { result } = renderHook(() => useFontLoadVersion());
    expect(result.current).toBe(0);
  });

  it('increments when fonts finish loading and stops listening on unmount', () => {
    const target = new EventTarget();
    const remove = vi.spyOn(target, 'removeEventListener');
    Object.defineProperty(document, 'fonts', { value: target, configurable: true });

    const { result, unmount } = renderHook(() => useFontLoadVersion());
    expect(result.current).toBe(0);

    act(() => {
      target.dispatchEvent(new Event('loadingdone'));
    });
    expect(result.current).toBe(1);

    unmount();
    expect(remove).toHaveBeenCalledWith('loadingdone', expect.any(Function));
  });
});
