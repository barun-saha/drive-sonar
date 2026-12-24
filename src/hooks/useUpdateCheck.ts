import { useCallback, useEffect, useRef } from 'react';
import { useLocalStorage } from '@mantine/hooks';

import {
  DEFAULT_UPDATE_STATE,
  UPDATE_STORAGE_KEY,
  fetchLatestRelease,
  isDue,
  isNewer,
  parseUpdateState,
  type LatestRelease,
  type UpdateState,
} from '../utils/updateCheck';

/** Waits a moment after launch, so the check never competes with startup work. */
export const AUTO_CHECK_DELAY_MS = 5000;

interface UseUpdateCheckOptions {
  /** Empty until the app version has been read */
  installedVersion: string;
  isScanning: boolean;
}

/**
 * Remembers the latest GitHub release and checks for a newer one at most once a week, in the background, and only
 * while no scan is running. The very first launch only starts the clock, so a fresh install is never nagged.
 */
export function useUpdateCheck({ installedVersion, isScanning }: UseUpdateCheckOptions) {
  const [state, setState] = useLocalStorage<UpdateState>({
    key: UPDATE_STORAGE_KEY,
    defaultValue: DEFAULT_UPDATE_STATE,
    deserialize: parseUpdateState,
    getInitialValueInEffect: false,
  });
  const attemptedRef = useRef(false);
  /** Bumped whenever the user touches the setting, so a request that started earlier can tell it is out of date */
  const generationRef = useRef(0);

  const check = useCallback(async () => {
    const startedGeneration = generationRef.current;
    try {
      const release = await fetchLatestRelease();
      // A request already on its way when the user changed the setting, even off and on again, must not bring a notice back
      if (generationRef.current !== startedGeneration) return;
      const now = Date.now();
      setState((prev) => ({ ...prev, lastChecked: now, lastSuccess: now, latest: release }));
    } catch {
      // Silent on purpose: offline, rate-limited or timed out. The next launch tries again.
    }
  }, [setState]);

  const { autoCheck, lastChecked, lastSuccess } = state;
  useEffect(() => {
    // One automatic attempt per session: a failed one is retried on the next launch, not after every scan
    if (!installedVersion || !autoCheck || isScanning || attemptedRef.current) return;
    if (lastChecked === null) {
      setState((prev) => ({ ...prev, lastChecked: Date.now() }));
      return;
    }
    if (!isDue(lastChecked, Date.now())) return;
    // Cleared if a scan starts in the meantime, and set again once it ends
    const timer = setTimeout(() => {
      attemptedRef.current = true;
      void check();
    }, AUTO_CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [installedVersion, autoCheck, lastChecked, isScanning, check, setState]);

  const { latest, skippedVersion } = state;
  const update: LatestRelease | null =
    latest !== null && latest.version !== skippedVersion && isNewer(latest.version, installedVersion) ? latest : null;

  /** Turning the check off also forgets any pending notice, so nothing is shown that the user opted out of. */
  const setAutoCheck = (enabled: boolean) => {
    generationRef.current += 1;
    setState((prev) => ({ ...prev, autoCheck: enabled, latest: enabled ? prev.latest : null }));
  };

  const skipVersion = () =>
    setState((prev) => (prev.latest === null ? prev : { ...prev, skippedVersion: prev.latest.version }));

  return { autoCheck, lastChecked, lastSuccess, update, setAutoCheck, skipVersion };
}
