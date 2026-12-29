import { afterEach, describe, expect, it, vi } from 'vitest';

// The store module reads the values of the build (vue.config.js) from the
// environment, and the store keeps what a getter gave the first time. So each
// test sets the environment first and then loads the store anew.
async function appInfo() {
  vi.resetModules();
  const { AppInfoModule } = await import('../../src/store/app_info');
  return AppInfoModule;
}

// The frontend suite runs tests concurrently (vitest.config.mts). These tests
// share the environment, so they run in order.
describe.sequential('The information about the app', () => {
  type AppInfo = Awaited<ReturnType<typeof appInfo>>;

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('starts with no update check done, no notification and no latest version', async () => {
    const info = await appInfo();

    expect(info.checkedForUpdates).toBe(false);
    expect(info.updateNotification).toBe(false);
    expect(info.latestVersion).toBe('');
  });

  it.each<[string, string, (info: AppInfo) => string]>([
    ['version', 'PACKAGE_VERSION', info => info.version],
    ['description', 'DESCRIPTION', info => info.description],
    ['license', 'LICENSE', info => info.license],
    ['changelog', 'CHANGELOG', info => info.changelog],
    ['branch', 'BRANCH', info => info.branch],
    ['issues', 'ISSUES', info => info.issues],
  ])('gives the %s of the build', async (name, variable, read) => {
    vi.stubEnv(variable, `the ${name} of this test`);

    const info = await appInfo();

    expect(read(info)).toBe(`the ${name} of this test`);
  });

  it('gives the repository of the build, and its organization and its name', async () => {
    vi.stubEnv('REPOSITORY', 'https://github.com/mitre/heimdall2');

    const info = await appInfo();

    expect(info.repository).toBe('https://github.com/mitre/heimdall2');
    expect(info.repo_org).toBe('mitre');
    expect(info.repo_name).toBe('heimdall2');
  });

  it('gives an empty repository when the build has none', async () => {
    vi.stubEnv('REPOSITORY', undefined);

    const info = await appInfo();

    expect(info.repository).toBe('');
  });

  // A build with no version, or with text that is not a version, cannot be
  // compared with a release.
  it.each([
    ['no version', undefined],
    ['a version that is not a version', 'nightly'],
  ])('records the latest release and shows no notification when the running build has %s', async (_label, version) => {
    vi.stubEnv('PACKAGE_VERSION', version);
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ tag_name: 'v9.9.9' }, { headers: { 'content-type': 'application/json; charset=utf-8' } })));
    const info = await appInfo();

    await expect(info.CheckForUpdates()).resolves.toBeUndefined();

    expect(info.latestVersion).toBe('9.9.9');
    expect(info.updateNotification).toBe(false);
  });

  // The action is typed with no promise, and it has changed the store when
  // it returns: there is nothing to wait for.
  it('shows and hides the update notification', async () => {
    const info = await appInfo();

    info.SetUpdateVisibility(true);
    expect(info.updateNotification).toBe(true);

    info.SetUpdateVisibility(false);
    expect(info.updateNotification).toBe(false);
  });
});
