import type { AxiosRequestConfig } from 'axios';
import axios, { AxiosError } from 'axios';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreateElement } from 'vue';
import Vue from 'vue';
import VueRouter, { isNavigationFailure, NavigationFailureType } from 'vue-router';
import { ServerModule } from '../../src/store/server';
import { SnackbarModule } from '../../src/store/snackbar';
import { handleError, markAsShown } from '../../src/utilities/error_handling';

// The entry file starts the whole application. These tests need only what it
// connects: the HTTP failure handler and the Vue error handler.
vi.mock('@/App.vue', () => ({ default: { render: (h: CreateElement) => h('div') } }));
vi.mock('@/plugins/vuetify', () => ({ default: undefined }));
vi.mock('@/router', () => ({ default: undefined }));
vi.mock('vuetify/lib', () => ({ default: { install: vi.fn() } }));
vi.mock('vuetify/lib/directives', () => ({ Resize: {} }));

Vue.use(VueRouter);

function failedRequest(status: number, message: string, config: AxiosRequestConfig = {}) {
  return Object.assign(new AxiosError(`Request failed with status code ${status}`), {
    config,
    response: { data: { message }, status },
  });
}

async function failureOf(navigation: Promise<unknown>): Promise<unknown> {
  try {
    await navigation;
  } catch (error) {
    return error;
  }
  throw new Error('The navigation did not fail');
}

// What Vue does with a rejected promise that an event handler returns.
function handOver(error: unknown) {
  Vue.config.errorHandler(error as Error, new Vue(), 'v-on handler (Promise/async)');
}

function requestsAreRefused(message: string) {
  axios.defaults.adapter = config => Promise.reject(failedRequest(401, message, config));
}

// These tests share the snackbar store and the console, so they run in order.
describe.sequential('The error handler', () => {
  beforeEach(() => {
    SnackbarModule.notify('');
    SnackbarModule.visibility(false);
    vi.spyOn(console, 'error').mockReturnValue();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does nothing more for a failure the HTTP handler has already shown', () => {
    const error = failedRequest(401, 'Incorrect Username or Password');
    markAsShown(error);

    handleError(error, new Vue(), 'v-on handler (Promise/async)');

    expect(SnackbarModule.show).toBe(false);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('shows any other error once, and logs it with the place it came from', () => {
    const failure = vi.spyOn(SnackbarModule, 'HTTPFailure');
    const error = new TypeError('evaluation is undefined');

    handleError(error, new Vue({ name: 'TagRow' }), 'v-on handler');

    expect(failure).toHaveBeenCalledTimes(1);
    expect(SnackbarModule.message).toBe('TypeError: evaluation is undefined');
    expect(SnackbarModule.error).toBe(true);
    expect(SnackbarModule.show).toBe(true);
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith('Error in v-on handler of TagRow:', error);
  });

  it('shows the message of the server for a failed request that nobody has shown', () => {
    markAsShown(failedRequest(500, 'Another request'));

    handleError(failedRequest(403, 'You may not do this'), new Vue(), 'created hook');

    expect(SnackbarModule.message).toBe('You may not do this');
    expect(SnackbarModule.show).toBe(true);
  });

  it.each(['disk full', null])('shows a thrown value that is not an object: %s', (thrown) => {
    markAsShown(thrown);

    handleError(thrown, new Vue(), 'v-on handler');

    expect(SnackbarModule.message).toBe(String(thrown));
    expect(SnackbarModule.show).toBe(true);
  });

  it.each([
    [NavigationFailureType.duplicated, '/'],
    [NavigationFailureType.redirected, '/moved'],
    [NavigationFailureType.aborted, '/refused'],
    [NavigationFailureType.cancelled, '/slow'],
  ])('is quiet about a navigation failure of type %i, which is not a defect', async (kind, path) => {
    const router = new VueRouter({ mode: 'abstract', routes: [{ path: '*' }] });
    await router.push('/');
    const waitingGuards: (() => void)[] = [];
    router.beforeEach((to, _from, next) => {
      switch (to.path) {
        case '/moved': {
          next('/elsewhere');
          break;
        }
        case '/refused': {
          next(false);
          break;
        }
        case '/slow': {
          waitingGuards.push(next);
          break;
        }
        default: {
          next();
        }
      }
    });
    const navigation = failureOf(router.push(path));
    if (path === '/slow') {
      await router.push('/elsewhere');
      for (const answer of waitingGuards) {
        answer();
      }
    }
    const failure = await navigation;
    expect(isNavigationFailure(failure, kind)).toBe(true);

    handleError(failure, new Vue(), 'v-on handler (Promise/async)');

    expect(SnackbarModule.show).toBe(false);
    expect(console.error).not.toHaveBeenCalled();
  });
});

describe.sequential('The entry file', () => {
  const externalUrl = 'https://heimdall.example.com';

  function sessionIs(token: string) {
    ServerModule.SET_TOKEN(token);
    ServerModule.SET_STARTUP_SETTINGS({
      apiKeysEnabled: false,
      banner: '',
      classificationBannerColor: '',
      classificationBannerText: '',
      classificationBannerTextColor: '',
      enabledOAuth: [],
      externalUrl,
      forceTenableFrontend: false,
      ldap: false,
      localLoginEnabled: true,
      oidcName: '',
      registrationEnabled: true,
      splunkHostUrl: '',
      tenableHostUrl: [],
    });
  }

  beforeAll(async () => {
    vi.stubGlobal('Prism', { languages: {} });
    const root = document.createElement('div');
    root.id = 'app';
    document.body.append(root);
    await import('../../src/main');
  });

  beforeEach(() => {
    SnackbarModule.notify('');
    SnackbarModule.visibility(false);
    vi.spyOn(console, 'error').mockReturnValue();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows a failed request once: the error handler adds nothing', async () => {
    requestsAreRefused('Incorrect Username or Password');
    sessionIs('');
    const failure = vi.spyOn(SnackbarModule, 'HTTPFailure');

    const error = await failureOf(axios.post(`${externalUrl}/authn/login`));
    handOver(error);

    expect(failure).toHaveBeenCalledTimes(1);
    expect(SnackbarModule.message).toBe('Incorrect Username or Password');
    expect(SnackbarModule.show).toBe(true);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('gives Vue the error handler, so an error in a component is shown', () => {
    handOver(new Error('thrown by a component'));

    expect(SnackbarModule.message).toBe('Error: thrown by a component');
    expect(SnackbarModule.show).toBe(true);
  });

  it('shows an error that Vue reports for something that is not a component', async () => {
    Vue.nextTick(() => {
      throw new Error('thrown in nextTick');
    }, {});
    await Vue.nextTick();

    expect(SnackbarModule.message).toBe('Error: thrown in nextTick');
    expect(console.error).toHaveBeenCalledWith('Error in nextTick:', new Error('thrown in nextTick'));
  });

  it('logs out on an expired session, and shows no failure for it', async () => {
    requestsAreRefused('Unauthorized');
    sessionIs('expired');
    const logout = vi.spyOn(ServerModule, 'Logout').mockResolvedValue();

    const error = await failureOf(axios.get(`${externalUrl}/users`));
    handOver(error);

    expect(logout).toHaveBeenCalledTimes(1);
    expect(SnackbarModule.show).toBe(false);
  });

  it('shows the reason when the logout itself fails', async () => {
    requestsAreRefused('Unauthorized');
    sessionIs('expired');
    vi.spyOn(ServerModule, 'Logout').mockRejectedValue(new Error('the logout failed'));

    await failureOf(axios.get(`${externalUrl}/users`));

    await vi.waitFor(() => {
      expect(SnackbarModule.message).toBe('Error: the logout failed');
    });
    expect(console.error).toHaveBeenCalledWith('Error in logout:', new Error('the logout failed'));
  });
});
