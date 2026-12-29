import axios from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppInfoModule } from '../../src/store/app_info';

const LATEST_RELEASE_URL
  = 'https://api.github.com/repos/mitre/heimdall2/releases/latest';
const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };

function resetStore() {
  AppInfoModule.SET_CHECKED_FOR_UPDATES(false);
  AppInfoModule.SET_UPDATE_NOTIFICATION(false);
  AppInfoModule.SET_VERSION('');
}

// The frontend suite runs tests concurrently (vitest.config.mts). These tests
// share one store module and one global fetch, so they run in order.
describe.sequential('The update check', () => {
  type SeenRequest = {
    headerNames: string[];
    method: string;
    url: string;
  };

  let seen: SeenRequest[] = [];

  // Stand in for the network: record each request, then answer it. The
  // request is read the way the network reads it, whether the client gives
  // fetch a URL with options or a Request object.
  function stubFetch(answer: () => Promise<Response>) {
    vi.stubGlobal(
      'fetch',
      (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const sent = new Request(input, init);
        seen.push({
          headerNames: Array.from(sent.headers.keys(), name => name.toLowerCase()),
          method: sent.method,
          url: sent.url,
        });
        return answer();
      },
    );
  }

  function answerIs(status: number, body: unknown) {
    stubFetch(() =>
      Promise.resolve(Response.json(body, {
        headers: JSON_HEADERS,
        status,
      })));
  }

  function latestReleaseIs(tagName: string) {
    answerIs(200, { tag_name: tagName });
  }

  beforeEach(() => {
    seen = [];
    // The running version comes from the build (vue.config.js).
    vi.stubEnv('PACKAGE_VERSION', '1.2.3');
    resetStore();
    // The app keeps the login token here (SET_TOKEN in store/server.ts).
    axios.defaults.headers.common.Authorization = 'Bearer APP-TOKEN';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    delete axios.defaults.headers.common.Authorization;
    resetStore();
  });

  it('asks GitHub for the latest release and sends no app token', async () => {
    latestReleaseIs('v9.9.9');

    await AppInfoModule.CheckForUpdates();

    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe(LATEST_RELEASE_URL);
    expect(seen[0].method).toBe('GET');
    expect(seen[0].headerNames).not.toContain('authorization');
    expect(seen[0].headerNames).not.toContain('common');
  });

  it.each([
    ['v9.9.9', '9.9.9'],
    ['9.9.9', '9.9.9'],
    ['v10.0.0-dev.1', '10.0.0-dev.1'],
  ])('records release %s as version %s and shows the notification, because it is higher', async (tagName, version) => {
    latestReleaseIs(tagName);

    await AppInfoModule.CheckForUpdates();

    expect(AppInfoModule.latestVersion).toBe(version);
    expect(AppInfoModule.updateNotification).toBe(true);
    expect(AppInfoModule.checkedForUpdates).toBe(true);
  });

  it('shows no notification when the latest release is the running version', async () => {
    latestReleaseIs('v1.2.3');

    await AppInfoModule.CheckForUpdates();

    expect(AppInfoModule.version).toBe('1.2.3');
    expect(AppInfoModule.latestVersion).toBe('1.2.3');
    expect(AppInfoModule.updateNotification).toBe(false);
  });

  // A build can be ahead of the latest published release: a release that is
  // still a draft, or a build from the development branch.
  it.each(['v1.2.2', 'v1.2.3-rc.1', 'v0.9.0'])(
    'shows no notification when the latest release %s is lower than the running version',
    async (tagName) => {
      latestReleaseIs(tagName);

      await AppInfoModule.CheckForUpdates();

      expect(AppInfoModule.latestVersion).not.toBe('');
      expect(AppInfoModule.updateNotification).toBe(false);
    },
  );

  it('finishes quietly when GitHub cannot be reached', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')));

    await expect(AppInfoModule.CheckForUpdates()).resolves.toBeUndefined();

    expect(seen).toHaveLength(1);
    expect(AppInfoModule.latestVersion).toBe('');
    expect(AppInfoModule.updateNotification).toBe(false);
    expect(AppInfoModule.checkedForUpdates).toBe(true);
  });

  // 404: no release exists. 403: GitHub's rate limit for requests without a
  // login, which a shared office address reaches quickly.
  it.each([
    [404, 'Not Found'],
    [403, 'API rate limit exceeded'],
  ])('finishes quietly when GitHub answers with HTTP %i', async (status, message) => {
    answerIs(status, { message });

    await expect(AppInfoModule.CheckForUpdates()).resolves.toBeUndefined();

    expect(seen).toHaveLength(1);
    expect(AppInfoModule.latestVersion).toBe('');
    expect(AppInfoModule.updateNotification).toBe(false);
    expect(AppInfoModule.checkedForUpdates).toBe(true);
  });

  // HTTP 200 does not prove that GitHub answered: a proxy or a sign-in page
  // of a network can answer in its place.
  it.each([
    ['no tag_name', () => Response.json({ name: 'a release' }, { headers: JSON_HEADERS })],
    ['an empty tag_name', () => Response.json({ tag_name: '' }, { headers: JSON_HEADERS })],
    ['a tag_name that is only the letter v', () => Response.json({ tag_name: 'v' }, { headers: JSON_HEADERS })],
    ['a tag_name that is not a version', () => Response.json({ tag_name: 'nightly' }, { headers: JSON_HEADERS })],
    ['a tag_name that is not text', () => Response.json({ tag_name: 42 }, { headers: JSON_HEADERS })],
    ['a page that is not JSON', () => new Response('<html>Sign in</html>', { headers: { 'content-type': 'text/html' } })],
  ])('records nothing and shows nothing for an HTTP 200 answer with %s', async (_label, answer) => {
    stubFetch(() => Promise.resolve(answer()));

    await expect(AppInfoModule.CheckForUpdates()).resolves.toBeUndefined();

    expect(seen).toHaveLength(1);
    expect(AppInfoModule.latestVersion).toBe('');
    expect(AppInfoModule.updateNotification).toBe(false);
  });

  // GitHub's client is loaded only when the check runs. A browser that
  // cannot load or parse it then loses the update check and nothing else.
  it('finishes quietly and asks nothing when GitHub\'s client cannot be loaded', async () => {
    latestReleaseIs('v9.9.9');
    vi.doMock('@octokit/request', () => {
      throw new SyntaxError('Invalid regular expression: invalid group specifier name');
    });

    try {
      await expect(AppInfoModule.CheckForUpdates()).resolves.toBeUndefined();
    } finally {
      vi.doUnmock('@octokit/request');
    }

    expect(seen).toHaveLength(0);
    expect(AppInfoModule.latestVersion).toBe('');
    expect(AppInfoModule.updateNotification).toBe(false);
    expect(AppInfoModule.checkedForUpdates).toBe(true);
  });

  it('asks only once when two page changes start the check together', async () => {
    latestReleaseIs('v9.9.9');

    await Promise.all([
      AppInfoModule.CheckForUpdates(),
      AppInfoModule.CheckForUpdates(),
    ]);

    expect(seen).toHaveLength(1);
  });

  it('does not ask again after a finished check', async () => {
    latestReleaseIs('v9.9.9');

    await AppInfoModule.CheckForUpdates();
    await AppInfoModule.CheckForUpdates();

    expect(seen).toHaveLength(1);
  });

  it('does not ask again after a failed check, until the page loads again', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')));

    await AppInfoModule.CheckForUpdates();
    await AppInfoModule.CheckForUpdates();

    expect(seen).toHaveLength(1);
  });
});
