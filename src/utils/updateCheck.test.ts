import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHECK_INTERVAL_MS,
  DEFAULT_UPDATE_STATE,
  LATEST_RELEASE_API_URL,
  REQUEST_TIMEOUT_MS,
  fetchLatestRelease,
  isDue,
  isNewer,
  parseUpdateState,
  parseVersion,
} from './updateCheck';

const RELEASE_URL = 'https://github.com/barun-saha/drive-sonar/releases/tag/v0.11.0';

describe('parseVersion', () => {
  it('reads versions with and without a leading v', () => {
    expect(parseVersion('1.2.3')).toEqual([1, 2, 3]);
    expect(parseVersion('v0.11.0')).toEqual([0, 11, 0]);
  });

  it.each(['', 'latest', '1.2', '1.2.3.4', 'v1.2.3-rc1', '1.2.3+build', ' 1.2.3', '1.2.x', '1234567.0.0'])(
    'rejects %j',
    (text) => {
      expect(parseVersion(text)).toBeNull();
    },
  );
});

describe('isNewer', () => {
  it('compares major, minor and patch in order', () => {
    expect(isNewer('1.0.0', '0.99.99')).toBe(true);
    expect(isNewer('0.11.0', '0.10.9')).toBe(true);
    expect(isNewer('0.10.1', '0.10.0')).toBe(true);
    expect(isNewer('0.9.0', '0.10.0')).toBe(false); // numeric, not alphabetical
    expect(isNewer('0.10.0', '0.10.1')).toBe(false);
    expect(isNewer('0.9.9', '1.0.0')).toBe(false);
  });

  it('is false for the same version, with or without v', () => {
    expect(isNewer('0.10.0', '0.10.0')).toBe(false);
    expect(isNewer('v0.10.0', '0.10.0')).toBe(false);
  });

  it('is false when either side is not a version', () => {
    expect(isNewer('nonsense', '0.10.0')).toBe(false);
    expect(isNewer('0.11.0', '')).toBe(false); // app version not read yet
    expect(isNewer('0.11.0', '0.11.0-dev')).toBe(false);
  });
});

describe('isDue', () => {
  const now = 1_800_000_000_000;

  it('is due when nothing was recorded', () => {
    expect(isDue(null, now)).toBe(true);
  });

  it('is not due before the interval has passed', () => {
    expect(isDue(now - CHECK_INTERVAL_MS + 1, now)).toBe(false);
    expect(isDue(now, now)).toBe(false);
  });

  it('is due once the interval has passed', () => {
    expect(isDue(now - CHECK_INTERVAL_MS, now)).toBe(true);
    expect(isDue(now - 30 * 24 * 60 * 60 * 1000, now)).toBe(true);
  });

  it('is due when the recorded time is in the future (clock set back)', () => {
    expect(isDue(now + 1, now)).toBe(true);
  });
});

describe('parseUpdateState', () => {
  const full = {
    autoCheck: false,
    lastChecked: 1_800_000_000_000,
    lastSuccess: 1_799_999_999_000,
    latest: { version: '0.11.0', url: RELEASE_URL },
    skippedVersion: '0.10.5',
  };

  it('round-trips a valid state', () => {
    expect(parseUpdateState(JSON.stringify(full))).toEqual(full);
  });

  it('cleans versions to plain major.minor.patch', () => {
    const parsed = parseUpdateState(
      JSON.stringify({ ...full, latest: { version: 'v0.11.0', url: RELEASE_URL }, skippedVersion: 'v0.10.5' }),
    );
    expect(parsed.latest?.version).toBe('0.11.0');
    expect(parsed.skippedVersion).toBe('0.10.5');
  });

  it.each([undefined, '', 'not json', '{"broken'])('falls back to defaults for %j', (stored) => {
    expect(parseUpdateState(stored)).toEqual(DEFAULT_UPDATE_STATE);
  });

  it.each(['null', '5', '"text"', 'true', '[]', '{}'])('falls back to defaults for the value %s', (stored) => {
    expect(parseUpdateState(stored)).toEqual(DEFAULT_UPDATE_STATE);
  });

  it('keeps automatic checks on unless they were explicitly switched off', () => {
    expect(parseUpdateState('{"autoCheck":false}').autoCheck).toBe(false);
    expect(parseUpdateState('{"autoCheck":"no"}').autoCheck).toBe(true);
    expect(parseUpdateState('{"autoCheck":true}').autoCheck).toBe(true);
  });

  it.each(['lastChecked', 'lastSuccess'] as const)('ignores a %s time that is not a finite number', (key) => {
    const time = (json: string) => parseUpdateState(`{"${key}":${json}}`)[key];
    expect(time('"yesterday"')).toBeNull();
    expect(time('null')).toBeNull();
    expect(time('1e999')).toBeNull();
    expect(time('123')).toBe(123);
  });

  it('keeps the two times apart, so a schedule start is never taken for a check', () => {
    const parsed = parseUpdateState('{"lastChecked":123}');
    expect(parsed.lastChecked).toBe(123);
    expect(parsed.lastSuccess).toBeNull();
  });

  it('drops a stored release whose version or page is not acceptable', () => {
    const state = (latest: unknown) => parseUpdateState(JSON.stringify({ latest })).latest;
    expect(state({ version: 'latest', url: RELEASE_URL })).toBeNull();
    expect(state({ version: 5, url: RELEASE_URL })).toBeNull();
    expect(state({ version: '0.11.0', url: 7 })).toBeNull();
    expect(state({ version: '0.11.0', url: 'https://evil.example/releases/' })).toBeNull();
    expect(
      state({ version: '0.11.0', url: 'https://github.com/someone-else/drive-sonar/releases/tag/v0.11.0' }),
    ).toBeNull();
    expect(state('0.11.0')).toBeNull();
    expect(state(null)).toBeNull();
  });

  it.each([
    'https://github.com/barun-saha/drive-sonar/releases/../../../other/repo/releases/tag/v0.11.0',
    'https://github.com/barun-saha/drive-sonar/releases/%2e%2e/%2e%2e/other/repo/releases/',
    'http://github.com/barun-saha/drive-sonar/releases/tag/v0.11.0',
    'https://github.com.evil.example/barun-saha/drive-sonar/releases/tag/v0.11.0',
    'https://github.com@evil.example/barun-saha/drive-sonar/releases/tag/v0.11.0',
    'https://user:secret@github.com/barun-saha/drive-sonar/releases/tag/v0.11.0',
    'https://github.com:8443/barun-saha/drive-sonar/releases/tag/v0.11.0',
    'https://github.com/barun-saha/drive-sonar-fork/releases/tag/v0.11.0',
    'https://github.com/barun-saha/drive-sonar/releases',
    'javascript:alert(1)//github.com/barun-saha/drive-sonar/releases/',
    'not a url',
    '',
  ])('rejects the release page %j', (url) => {
    expect(parseUpdateState(JSON.stringify({ latest: { version: '0.11.0', url } })).latest).toBeNull();
  });

  it('stores the release page in normalized form, and keeps ordinary project pages', () => {
    const latest = (url: string) => parseUpdateState(JSON.stringify({ latest: { version: '0.11.0', url } })).latest;
    expect(latest('https://GitHub.com/barun-saha/drive-sonar/releases/./tag/v0.11.0')?.url).toBe(RELEASE_URL);
    expect(latest('https://github.com/barun-saha/drive-sonar/releases/tag/v0.11.0?x=1#top')?.url).toBe(
      RELEASE_URL + '?x=1#top',
    );
    expect(latest('https://github.com/barun-saha/drive-sonar/releases/latest')?.version).toBe('0.11.0');
  });

  it('ignores a skipped version that is not a version', () => {
    expect(parseUpdateState('{"skippedVersion":"soon"}').skippedVersion).toBeNull();
    expect(parseUpdateState('{"skippedVersion":3}').skippedVersion).toBeNull();
  });
});

describe('fetchLatestRelease', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    fetchMock.mockReset();
  });

  const answer = (body: unknown, init: { ok?: boolean; status?: number } = {}) => {
    fetchMock.mockResolvedValue({
      ok: init.ok ?? true,
      status: init.status ?? 200,
      json: () => Promise.resolve(body),
    });
  };

  it('returns the version and release page, asking GitHub without cookies or referrer', async () => {
    answer({ tag_name: 'v0.11.0', html_url: RELEASE_URL, body: '## Notes' });

    await expect(fetchLatestRelease()).resolves.toEqual({ version: '0.11.0', url: RELEASE_URL });

    expect(fetchMock).toHaveBeenCalledWith(
      LATEST_RELEASE_API_URL,
      expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer', signal: expect.any(AbortSignal) }),
    );
  });

  it('rejects when GitHub answers with an error status', async () => {
    answer({}, { ok: false, status: 403 });
    await expect(fetchLatestRelease()).rejects.toThrow('HTTP 403');
  });

  it.each([
    ['an unreadable tag', { tag_name: 'nightly', html_url: RELEASE_URL }],
    ['a missing tag', { html_url: RELEASE_URL }],
    ['a page outside the project releases', { tag_name: 'v0.11.0', html_url: 'https://example.com/releases/' }],
    ['a missing page', { tag_name: 'v0.11.0' }],
    ['a JSON null', null],
    ['a JSON string', 'v0.11.0'],
  ])('rejects %s', async (_name, body) => {
    answer(body);
    await expect(fetchLatestRelease()).rejects.toThrow('Unexpected release data');
  });

  it('rejects when the request fails', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(fetchLatestRelease()).rejects.toThrow('Failed to fetch');
  });

  it('aborts a request that takes too long', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
    );

    const outcome = expect(fetchLatestRelease()).rejects.toThrow('Aborted');
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    await outcome;
  });

  it('stops the timeout timer once the request is done', async () => {
    vi.useFakeTimers();
    answer({ tag_name: 'v0.11.0', html_url: RELEASE_URL });

    await fetchLatestRelease();

    expect(vi.getTimerCount()).toBe(0);
  });
});
