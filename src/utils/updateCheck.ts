/** GitHub's "latest release" endpoint. It never returns drafts or pre-releases. */
export const LATEST_RELEASE_API_URL = 'https://api.github.com/repos/barun-saha/drive-sonar/releases/latest';

/** The only pages the "View release" link may point to: this project's releases on GitHub. */
const RELEASE_PAGE_ORIGIN = 'https://github.com';
const RELEASE_PAGE_PATH = '/barun-saha/drive-sonar/releases/';

export const UPDATE_STORAGE_KEY = 'drive-sonar-update';

/** Releases come every few months, so checking weekly is frequent enough. */
export const CHECK_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

export const REQUEST_TIMEOUT_MS = 5000;

export interface LatestRelease {
  /** Plain `major.minor.patch`, without a leading "v" */
  version: string;
  url: string;
}

export interface UpdateState {
  autoCheck: boolean;
  /** Epoch milliseconds the weekly schedule counts from: the first launch, then each successful check. Not shown. */
  lastChecked: number | null;
  /** Epoch milliseconds of the last check that reached GitHub; null if none has, and the only date shown to the user */
  lastSuccess: number | null;
  latest: LatestRelease | null;
  skippedVersion: string | null;
}

export const DEFAULT_UPDATE_STATE: UpdateState = {
  autoCheck: true,
  lastChecked: null,
  lastSuccess: null,
  latest: null,
  skippedVersion: null,
};

const VERSION_PATTERN = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/;

/** Reads "v1.2.3" or "1.2.3". Anything else (pre-release suffixes, dev builds, text) is not a version. */
export function parseVersion(text: string): [number, number, number] | null {
  const match = VERSION_PATTERN.exec(text);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** The version as plain "1.2.3", or null if the value is not a version. */
function asVersion(value: unknown): string | null {
  const parts = typeof value === 'string' ? parseVersion(value) : null;
  return parts ? parts.join('.') : null;
}

/** A time in epoch milliseconds, or null if the value is not a finite number. */
function asTimestamp(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** True only when both are versions and `candidate` is higher, so unreadable versions never trigger a notice. */
export function isNewer(candidate: string, installed: string): boolean {
  const a = parseVersion(candidate);
  const b = parseVersion(installed);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

/** A check is due when none was recorded, the interval has passed, or the clock was set back since. */
export function isDue(lastChecked: number | null, now: number): boolean {
  return lastChecked === null || lastChecked > now || now - lastChecked >= CHECK_INTERVAL_MS;
}

/**
 * The page as a normalized link if it is on this project's GitHub releases, otherwise null. The text is parsed first,
 * because a plain prefix check lets ".." segments (also as %2e%2e) walk out of the project once the browser resolves them.
 */
function releasePageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    const onProject =
      url.origin === RELEASE_PAGE_ORIGIN &&
      url.username === '' &&
      url.password === '' &&
      url.pathname.startsWith(RELEASE_PAGE_PATH);
    return onProject ? url.href : null;
  } catch {
    return null; // not a URL at all
  }
}

/** Accepts a release only if its version is readable and its page is on this project's GitHub releases. */
function toRelease(version: unknown, url: unknown): LatestRelease | null {
  const clean = asVersion(version);
  const page = releasePageUrl(url);
  return clean !== null && page !== null ? { version: clean, url: page } : null;
}

/** Falls back to defaults if the stored value is missing, malformed or hand-edited. */
export function parseUpdateState(stored?: string): UpdateState {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(stored ?? '') ?? {};
  } catch {
    return DEFAULT_UPDATE_STATE;
  }
  const latest = (raw.latest ?? {}) as Record<string, unknown>;
  return {
    autoCheck: raw.autoCheck !== false,
    lastChecked: asTimestamp(raw.lastChecked),
    lastSuccess: asTimestamp(raw.lastSuccess),
    latest: toRelease(latest.version, latest.url),
    skippedVersion: asVersion(raw.skippedVersion),
  };
}

/** Asks GitHub for the latest release. Rejects on network errors, timeouts and anything unexpected in the answer. */
export async function fetchLatestRelease(): Promise<LatestRelease> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(LATEST_RELEASE_API_URL, {
      signal: controller.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    if (!response.ok) throw new Error(`GitHub answered with HTTP ${response.status}`);
    const body = ((await response.json()) ?? {}) as Record<string, unknown>;
    const release = toRelease(body.tag_name, body.html_url);
    if (release === null) throw new Error('Unexpected release data');
    return release;
  } finally {
    clearTimeout(timer);
  }
}
