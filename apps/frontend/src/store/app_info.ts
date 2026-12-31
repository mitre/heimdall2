import axios from 'axios';
import {
  Action,
  getModule,
  Module,
  Mutation,
  VuexModule,
} from 'vuex-module-decorators';
import Store from './store';

/*
 * Configure this to match data set in vue.config.ts
 */
declare const process: {
  env: {
    BRANCH: string;
    CHANGELOG: string;
    DESCRIPTION: string;
    ISSUES: string;
    LICENSE: string;
    PACKAGE_VERSION: string;
    REPOSITORY: string;
  };
};

export type IAppInfoState = {
  latestVersion: string;
  updateNotification: boolean;
};

@Module({
  dynamic: true,
  name: 'info',
  namespaced: true,
  store: Store,
})

export class AppInfo extends VuexModule implements IAppInfoState {
  checkedForUpdates = false;
  latestVersion = '';
  updateNotification = false;

  /**
  The app branch/build
  */
  get branch(): string {
    return process.env.BRANCH;
  }

  /**
  The app changelog
  */
  get changelog(): string {
    return process.env.CHANGELOG;
  }

  /**
  The app description
  */
  get description(): string {
    return process.env.DESCRIPTION;
  }

  /**
  The app open new issues
  */
  get issues(): string {
    return process.env.ISSUES;
  }

  /**
  The app license
  */
  get license(): string {
    return process.env.LICENSE;
  }

  /**
  The project name of the repo url, e.g. heimdall-lite
  */
  get repo_name(): string {
    return this.repository.split('/', 5)[4];
  }

  /**
  The username/org part of the repo url, e.g. mitre
  */
  get repo_org(): string {
    return this.repository.split('/', 4)[3];
  }

  /**
  The full app repository url, e.g. "https://github.com/mitre/heimdall-lite"
  */
  get repository(): string {
    // The following line causes an error when using mount() to mount components.
    return process.env.REPOSITORY || '';
  }

  /**
  The app version
  */
  get version(): string {
    return process.env.PACKAGE_VERSION;
  }

  /*
   * Checks for updates by fetching the latest tags from the GitHub repository.
   * If a new version is found, it sets the update notification to true.
  * Changed previous code where we were using 'headers: new axios.AxiosHeaders({common: ''})'.
  * In newer Axios versions, new axios.AxiosHeaders({common: ''}) literally adds a literal
  * HTTP request header named common instead of clearing axios.defaults.headers.common,
  * which causes GitHub's CORS preflight to reject the request. And because there is no .catch(),
  * the rejected promise triggers Webpack's full-screen error overlay.
  *
  */
  @Action
  public async CheckForUpdates() {
    if (this.checkedForUpdates === false) {
      try {
        // Call axios.create() to skip the default interceptors setup in main.ts
        const { data } = await axios
          .create()
          .get<{ name: string }[]>(
            'https://api.github.com/repos/mitre/heimdall2/tags',
            {
              // Null out the request headers for this request in
              // order to avoid sending the local app authorization
              // to Github. Creating a separate Axios instance with
              // axios.create() avoids the application's interceptors,
              // but it can still inherit global header defaults.
              // Axios supports the boolean false value to suppress
              // transmission of an HTTP header.
              headers: { Authorization: false },
            },
          );
        if (data.length > 0) {
          const latest = data[0].name.replace('v', '');
          this.context.commit('SET_VERSION', latest);
          if (latest !== this.version) {
            this.context.commit('SET_UPDATE_NOTIFICATION', true);
          }
        }
      } catch {
        // Ignore update check failures (e.g., offline or GitHub API rate limits)
      } finally {
        // Guard to stop checking for updates every tab change
        this.context.commit('SET_CHECKED_FOR_UPDATES', true);
      }
    }
  }

  @Mutation
  SET_CHECKED_FOR_UPDATES(isChecked: boolean) {
    this.checkedForUpdates = isChecked;
  }

  @Mutation
  SET_UPDATE_NOTIFICATION(isVisible: boolean) {
    this.updateNotification = isVisible;
  }

  @Mutation
  SET_VERSION(newVersion: string) {
    this.latestVersion = newVersion;
  }

  @Action
  public SetUpdateVisibility(isVisible: boolean) {
    this.context.commit('SET_UPDATE_NOTIFICATION', isVisible);
  }
}

export const AppInfoModule = getModule(AppInfo);
