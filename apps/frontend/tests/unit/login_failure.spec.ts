import type { Wrapper } from '@vue/test-utils';
import { createLocalVue, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Vue from 'vue';
import Vuelidate from 'vuelidate';
import Vuetify from 'vuetify';
import LDAPLogin from '../../src/components/global/login/LDAPLogin.vue';
import LocalLogin from '../../src/components/global/login/LocalLogin.vue';
import { ServerModule } from '../../src/store/server';
import { SnackbarModule } from '../../src/store/snackbar';

const forms = [
  {
    action: 'Login',
    component: LocalLogin,
    name: 'local login form',
    submit: (wrapper: Wrapper<Vue>) => wrapper.find('#login_form').trigger('submit'),
    userField: '#email_field',
  },
  {
    action: 'LoginLDAP',
    component: LDAPLogin,
    name: 'LDAP login form, sent with the button',
    submit: (wrapper: Wrapper<Vue>) => wrapper.find('#login_button').trigger('click'),
    userField: '#username_field',
  },
  {
    action: 'LoginLDAP',
    component: LDAPLogin,
    name: 'LDAP login form, sent with the Enter key',
    submit: (wrapper: Wrapper<Vue>) => wrapper.find('#password_field').trigger('keyup.enter'),
    userField: '#username_field',
  },
] as const;

// These tests replace methods on shared store modules and the error handler of
// Vue, so they run in order.
describe.sequential.each(forms)('The $name', ({ action, component, submit, userField }) => {
  type Push = (path: string) => Promise<unknown>;

  const handled = vi.fn<(error: unknown) => void>();
  const unhandled = vi.fn<(reason: unknown) => void>();
  const notify = vi.fn<(message: string) => void>();

  async function signIn(push: Push) {
    const localVue = createLocalVue();
    localVue.use(Vuelidate);
    const wrapper = mount(component as typeof Vue, {
      localVue,
      mocks: { $router: { push } },
      stubs: { 'router-link': true },
      vuetify: new Vuetify(),
    });
    // mount() sets a handler of its own, so this comes after it.
    Vue.config.errorHandler = error => handled(error);
    await wrapper.find(userField).setValue('user@example.com');
    await wrapper.find('#password_field').setValue('a-password');
    await submit(wrapper);
    // Node.js reports an unhandled rejection after the promise jobs are done.
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    return wrapper;
  }

  beforeEach(() => {
    handled.mockReset();
    unhandled.mockReset();
    notify.mockReset();
    process.on('unhandledRejection', unhandled);
    vi.spyOn(SnackbarModule, 'notify').mockImplementation(notify);
  });

  afterEach(() => {
    process.off('unhandledRejection', unhandled);
    // Back to the default of Vue: no handler.
    Reflect.deleteProperty(Vue.config, 'errorHandler');
    vi.restoreAllMocks();
  });

  it('gives a failed login to the error handler, and stays usable', async () => {
    const rejected = new Error('Request failed with status code 401');
    const login = vi.spyOn(ServerModule, action).mockRejectedValue(rejected);
    const push = vi.fn<Push>().mockResolvedValue(undefined);

    const wrapper = await signIn(push);

    expect(login).toHaveBeenCalledTimes(1);
    expect(handled.mock.calls).toEqual([[rejected]]);
    expect(unhandled).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();

    // The user can try again on the same form.
    expect(wrapper.find('#login_button').classes()).not.toContain('v-btn--loading');
    expect(wrapper.find('#login_button').attributes('disabled')).toBeUndefined();
    login.mockResolvedValue();
    await submit(wrapper);
    await vi.waitFor(() => {
      expect(push).toHaveBeenCalledWith('/');
    });
  });

  it('sends a successful login to the home page', async () => {
    vi.spyOn(ServerModule, action).mockResolvedValue();
    const push = vi.fn<Push>().mockResolvedValue(undefined);

    await signIn(push);

    expect(push.mock.calls).toEqual([['/']]);
    expect(notify.mock.calls).toEqual([['You have successfully signed in.']]);
    expect(handled).not.toHaveBeenCalled();
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('gives a failed step to the home page to the error handler', async () => {
    const rejected = new Error('The home page did not load');
    vi.spyOn(ServerModule, action).mockResolvedValue();

    const wrapper = await signIn(() => Promise.reject(rejected));

    expect(handled.mock.calls).toEqual([[rejected]]);
    expect(unhandled).not.toHaveBeenCalled();
    expect(wrapper.find('#login_button').classes()).not.toContain('v-btn--loading');
    // The login itself did succeed.
    expect(notify.mock.calls).toEqual([['You have successfully signed in.']]);
  });
});
