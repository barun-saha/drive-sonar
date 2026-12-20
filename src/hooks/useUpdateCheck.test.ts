import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTO_CHECK_DELAY_MS, useUpdateCheck } from './useUpdateCheck';
import { CHECK_INTERVAL_MS, UPDATE_STORAGE_KEY, fetchLatestRelease } from '../utils/updateCheck';

vi.mock('../utils/updateCheck', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/updateCheck')>()),
  fetchLatestRelease: vi.fn(),
}));

const NOW = new Date('2026-12-20T12:00:00Z').getTime();
const DAY = 24 * 60 * 60 * 1000;
const URL_011 = 'https://github.com/barun-saha/drive-sonar/releases/tag/v0.11.0';
const RELEASE_011 = { version: '0.11.0', url: URL_011 };

function store(state: object) {
  localStorage.setItem(UPDATE_STORAGE_KEY, JSON.stringify(state));
}

function stored() {
  return JSON.parse(localStorage.getItem(UPDATE_STORAGE_KEY) ?? 'null');
}

function setup(props = { installedVersion: '0.10.0', isScanning: false }) {
  return renderHook((p: typeof props) => useUpdateCheck(p), { initialProps: props });
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('useUpdateCheck', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    localStorage.clear();
    vi.mocked(fetchLatestRelease).mockReset();
    vi.mocked(fetchLatestRelease).mockResolvedValue(RELEASE_011);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('first launch', () => {
    it('only starts the clock: nothing is fetched and nothing is shown', async () => {
      const { result } = setup();
      await wait(AUTO_CHECK_DELAY_MS * 2);

      expect(fetchLatestRelease).not.toHaveBeenCalled();
      expect(result.current.update).toBeNull();
      expect(result.current.lastChecked).toBe(NOW);
      expect(stored().lastChecked).toBe(NOW);
    });

    it('waits for the app version before doing anything', async () => {
      const { result, rerender } = setup({ installedVersion: '', isScanning: false });
      await wait(AUTO_CHECK_DELAY_MS * 2);
      expect(result.current.lastChecked).toBeNull();

      act(() => rerender({ installedVersion: '0.10.0', isScanning: false }));
      expect(result.current.lastChecked).toBe(NOW + AUTO_CHECK_DELAY_MS * 2); // the clock started once it was known
    });
  });

  describe('automatic check', () => {
    it('is not made while the last check is recent', async () => {
      store({ lastChecked: NOW - DAY });
      setup();
      await wait(AUTO_CHECK_DELAY_MS * 2);

      expect(fetchLatestRelease).not.toHaveBeenCalled();
    });

    it('is made a few seconds after launch once the interval has passed, and remembers the result', async () => {
      store({ lastChecked: NOW - CHECK_INTERVAL_MS });
      const { result } = setup();

      await wait(AUTO_CHECK_DELAY_MS - 1);
      expect(fetchLatestRelease).not.toHaveBeenCalled();

      await wait(1);
      expect(fetchLatestRelease).toHaveBeenCalledTimes(1);
      expect(result.current.update).toEqual(RELEASE_011);
      expect(result.current.lastChecked).toBe(NOW + AUTO_CHECK_DELAY_MS);
      expect(stored().latest).toEqual(RELEASE_011);
    });

    it('does not run when automatic checks are switched off', async () => {
      store({ autoCheck: false, lastChecked: NOW - 30 * DAY });
      setup();
      await wait(AUTO_CHECK_DELAY_MS * 2);

      expect(fetchLatestRelease).not.toHaveBeenCalled();
    });

    it('waits for a running scan to finish', async () => {
      store({ lastChecked: NOW - 30 * DAY });
      const { rerender } = setup({ installedVersion: '0.10.0', isScanning: true });
      await wait(AUTO_CHECK_DELAY_MS * 2);
      expect(fetchLatestRelease).not.toHaveBeenCalled();

      rerender({ installedVersion: '0.10.0', isScanning: false });
      await wait(AUTO_CHECK_DELAY_MS);
      expect(fetchLatestRelease).toHaveBeenCalledTimes(1);
    });

    it('is cancelled by a scan that starts first, and made again after it', async () => {
      store({ lastChecked: NOW - 30 * DAY });
      const { rerender } = setup();
      await wait(AUTO_CHECK_DELAY_MS - 1000);

      rerender({ installedVersion: '0.10.0', isScanning: true });
      await wait(AUTO_CHECK_DELAY_MS * 2);
      expect(fetchLatestRelease).not.toHaveBeenCalled();

      rerender({ installedVersion: '0.10.0', isScanning: false });
      await wait(AUTO_CHECK_DELAY_MS);
      expect(fetchLatestRelease).toHaveBeenCalledTimes(1);
    });

    it('stays silent when the check fails, and is not retried until the next launch', async () => {
      vi.mocked(fetchLatestRelease).mockRejectedValue(new Error('offline'));
      store({ lastChecked: NOW - 30 * DAY });
      const { result, rerender } = setup();
      await wait(AUTO_CHECK_DELAY_MS);

      expect(fetchLatestRelease).toHaveBeenCalledTimes(1);
      expect(result.current.update).toBeNull();
      expect(result.current.lastChecked).toBe(NOW - 30 * DAY);

      rerender({ installedVersion: '0.10.0', isScanning: true });
      rerender({ installedVersion: '0.10.0', isScanning: false });
      await wait(AUTO_CHECK_DELAY_MS * 2);
      expect(fetchLatestRelease).toHaveBeenCalledTimes(1);
    });
  });

  describe('the notice', () => {
    it('is shown from the stored release without asking the network', async () => {
      store({ lastChecked: NOW - DAY, latest: RELEASE_011 });
      const { result } = setup();
      await wait(AUTO_CHECK_DELAY_MS * 2);

      expect(result.current.update).toEqual(RELEASE_011);
      expect(fetchLatestRelease).not.toHaveBeenCalled();
    });

    it('disappears once the installed version has caught up', () => {
      store({ lastChecked: NOW - DAY, latest: RELEASE_011 });
      const { result, rerender } = setup();
      expect(result.current.update).toEqual(RELEASE_011);

      rerender({ installedVersion: '0.11.0', isScanning: false });
      expect(result.current.update).toBeNull();
    });

    it('is not shown for a version that was skipped, but is for a later one', () => {
      store({ lastChecked: NOW - DAY, latest: RELEASE_011, skippedVersion: '0.11.0' });
      const { result } = setup();
      expect(result.current.update).toBeNull();

      store({ lastChecked: NOW - DAY, latest: { ...RELEASE_011, version: '0.11.1' }, skippedVersion: '0.11.0' });
      const later = setup();
      expect(later.result.current.update?.version).toBe('0.11.1');
    });

    it('is not shown when no release is known', () => {
      store({ lastChecked: NOW - DAY });
      expect(setup().result.current.update).toBeNull();
    });
  });

  describe('skipVersion', () => {
    it('hides the current notice and remembers the choice', () => {
      store({ lastChecked: NOW - DAY, latest: RELEASE_011 });
      const { result } = setup();

      act(() => result.current.skipVersion());

      expect(result.current.update).toBeNull();
      expect(stored().skippedVersion).toBe('0.11.0');
    });

    it('does nothing when there is no release to skip', () => {
      store({ lastChecked: NOW - DAY });
      const { result } = setup();

      act(() => result.current.skipVersion());

      expect(stored().skippedVersion).toBeNull();
    });
  });

  describe('setAutoCheck', () => {
    it('forgets a pending notice when switched off, so nothing nags afterwards', () => {
      store({ lastChecked: NOW - DAY, latest: RELEASE_011 });
      const { result } = setup();

      act(() => result.current.setAutoCheck(false));

      expect(result.current.autoCheck).toBe(false);
      expect(result.current.update).toBeNull();
      expect(stored().autoCheck).toBe(false);
    });

    it('keeps what is known when switched on', () => {
      store({ autoCheck: false, lastChecked: NOW - DAY, latest: RELEASE_011 });
      const { result } = setup();
      expect(result.current.update).toEqual(RELEASE_011); // a manual check can leave one behind

      act(() => result.current.setAutoCheck(true));

      expect(result.current.autoCheck).toBe(true);
      expect(result.current.update).toEqual(RELEASE_011);
    });
  });

  describe('checkNow', () => {
    it('reports a newer release and records it', async () => {
      store({ lastChecked: NOW - DAY });
      const { result } = setup();

      let outcome;
      await act(async () => {
        outcome = await result.current.checkNow();
      });

      expect(outcome).toEqual({ status: 'available', version: '0.11.0' });
      expect(result.current.update).toEqual(RELEASE_011);
      expect(result.current.lastChecked).toBe(NOW);
    });

    it('reports that the installed version is the latest', async () => {
      store({ lastChecked: NOW - DAY });
      const { result } = setup({ installedVersion: '0.11.0', isScanning: false });

      let outcome;
      await act(async () => {
        outcome = await result.current.checkNow();
      });

      expect(outcome).toEqual({ status: 'upToDate', version: '0.11.0' });
      expect(result.current.update).toBeNull();
    });

    it('reports a failure and leaves the stored state alone', async () => {
      vi.mocked(fetchLatestRelease).mockRejectedValue(new Error('offline'));
      store({ lastChecked: NOW - DAY });
      const { result } = setup();

      let outcome;
      await act(async () => {
        outcome = await result.current.checkNow();
      });

      expect(outcome).toEqual({ status: 'failed' });
      expect(result.current.lastChecked).toBe(NOW - DAY);
    });

    it('works with automatic checks off, and brings back a skipped version', async () => {
      store({ autoCheck: false, lastChecked: NOW - DAY, latest: RELEASE_011, skippedVersion: '0.11.0' });
      const { result } = setup();
      expect(result.current.update).toBeNull();

      await act(async () => {
        await result.current.checkNow();
      });

      expect(result.current.update).toEqual(RELEASE_011);
      expect(stored().skippedVersion).toBeNull();
    });
  });

  it('keeps a skipped version across an automatic check', async () => {
    store({ lastChecked: NOW - 30 * DAY, skippedVersion: '0.11.0' });
    const { result } = setup();
    await wait(AUTO_CHECK_DELAY_MS);

    expect(fetchLatestRelease).toHaveBeenCalledTimes(1);
    expect(result.current.update).toBeNull();
    expect(stored().skippedVersion).toBe('0.11.0');
  });
});
