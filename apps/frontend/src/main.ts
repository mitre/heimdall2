import axios from 'axios';
import 'core-js/stable';
import 'roboto-fontface/css/roboto/roboto-fontface.css';
import Vue from 'vue';
import VueCookies from 'vue-cookies';
import Vuetify from 'vuetify/lib';
import {Resize} from 'vuetify/lib/directives';
import App from '@/App.vue';
import vuetify from '@/plugins/vuetify';
import router from '@/router';
import {ServerModule} from '@/store/server';
import {SnackbarModule} from '@/store/snackbar';
import store from '@/store/store';
import { handleError, markAsShown } from './utilities/error_handling';

Vue.config.productionTip = false;
Vue.config.errorHandler = handleError;

Vue.use(VueCookies);
Vue.use(Vuetify, {
  directives: {
    Resize
  }
});

new Vue({
  router,
  store,
  vuetify,
  created() {
    axios.interceptors.response.use(
      (response) => response, // simply return the response
      (error) => {
        const origin =
          URL.parse(error?.config?.url, globalThis.location.origin)?.origin ??
          '';
        // If there is no backend token then it is safe to assume this request
        // originated from the login page and should not perform the logout action.
        if (
          origin === ServerModule.externalUrl &&
          ServerModule.token !== '' &&
          error?.response?.status === 401
        ) {
          // if we catch a 401 error
          ServerModule.Logout().catch((logoutError) => {
            handleError(logoutError, null, 'logout');
          });
        } else {
          SnackbarModule.HTTPFailure(error);
        }
        // The caller gets the error too. It has been dealt with here: the user
        // was logged out or has seen the message.
        markAsShown(error);
        return Promise.reject(error); // reject the Promise with the error as the reason
      }
    );
  },
  render: (h) => h(App)
}).$mount('#app');

// The following line is a hot patch to add regex support, there are better
// places to edit Prism variables, but could not locate them. Namely this is
// the Prism library variables, and not the Prism component variables
//@ts-ignore
Prism.languages['rb'] = {
  'token-name': {
    pattern:
      /(?<quote>["'])(?:\k<quote>|(?:(?![^\\]\k<quote>)[\s\S])*[^\\]\k<quote>)/gv
  }
};
