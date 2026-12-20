/** GitHub's "latest release" endpoint. It never returns drafts or pre-releases. */
export const LATEST_RELEASE_API_URL = 'https://api.github.com/repos/barun-saha/drive-sonar/releases/latest';

/** The only pages the "View release" link may point to. */
export const RELEASE_PAGE_PREFIX = 'https://github.com/barun-saha/drive-sonar/releases/';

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
  /** Epoch milliseconds of the last successful check; null until the first launch has been recorded */
  lastChecked: number | null;
  latest: LatestRelease | null;
  skippedVersion: string | null;
}

export const DEFAULT_UPDATE_STATE: UpdateState = {
  autoCheck: true,
  lastChecked: null,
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

/** Accepts a release only if its version is readable and its page is on this project's GitHub releases. */
function toRelease(version: unknown, url: unknown): LatestRelease | null {
  const clean = asVersion(version);
  return clean !== null && typeof url === 'string' && url.startsWith(RELEASE_PAGE_PREFIX)
    ? { version: clean, url }
    : null;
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
    lastChecked: typeof raw.lastChecked === 'number' && Number.isFinite(raw.lastChecked) ? raw.lastChecked : null,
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
