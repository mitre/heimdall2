import { gt, valid } from 'semver';
import Store from '@/store/store';
import {
  Action,
  getModule,
  Module,
  Mutation,
  VuexModule
} from 'vuex-module-decorators';

/** Configure this to match data set in vue.config.ts */
declare const process: {
  env: {
    PACKAGE_VERSION: string;
    DESCRIPTION: string;
    REPOSITORY: string;
    LICENSE: string;
    CHANGELOG: string;
    BRANCH: string;
    ISSUES: string;
  };
};

export interface IAppInfoState {
  latestVersion: string;
  updateNotification: boolean;
}

@Module({
  namespaced: true,
  dynamic: true,
  store: Store,
  name: 'info'
})
export class AppInfo extends VuexModule implements IAppInfoState {
  checkedForUpdates = false;
  updateNotification = false;
  latestVersion = '';

  @Mutation
  SET_VERSION(newVersion: string) {
    this.latestVersion = newVersion;
  }

  @Mutation
  SET_UPDATE_NOTIFICATION(visible: boolean) {
    this.updateNotification = visible;
  }

  @Mutation
  SET_CHECKED_FOR_UPDATES(value: boolean) {
    this.checkedForUpdates = value;
  }

  @Action
  public async CheckForUpdates() {
    if (this.checkedForUpdates) {
      return;
    }
    // Set the guard before the request starts, so that page changes that
    // happen while it is in flight do not start a second one.
    this.context.commit('SET_CHECKED_FOR_UPDATES', true);

    // The check is best effort: a deployment with no route to GitHub is
    // normal, and the user has nothing to act on. So every failure ends
    // here quietly.
    try {
      // GitHub's own client sends this request with the browser's fetch. It
      // does not use the app's axios instance, so it cannot carry the app's
      // authorization to GitHub. It is loaded here, as its own chunk, so
      // that a browser that cannot load or parse it loses only this check.
      const { request } = await import(/* webpackChunkName: "github-client" */ '@octokit/request');
      const { data } = await request('GET /repos/{owner}/{repo}/releases/latest', {
        owner: 'mitre',
        repo: 'heimdall2',
      });
      // HTTP 200 does not prove that GitHub answered (a proxy can answer in
      // its place), so the tag is checked: valid() gives the version without
      // a leading "v", or null for a value that is not the text of a version.
      const latest = valid(data.tag_name);
      if (latest === null) {
        return;
      }
      this.context.commit('SET_VERSION', latest);
      // A build can be ahead of the latest published release. Only a higher
      // release is an update. For a running version that is not a version,
      // gt() throws, and the check ends below with no notification.
      if (gt(latest, this.version)) {
        this.context.commit('SET_UPDATE_NOTIFICATION', true);
      }
    } catch {
      // Nothing to do: see the comment above the try.
    }
  }

  @Action
  public SetUpdateVisibility(visible: boolean) {
    this.context.commit('SET_UPDATE_NOTIFICATION', visible);
  }

  /** The app version */
  get version(): string {
    return process.env.PACKAGE_VERSION;
  }

  /** The app description */
  get description(): string {
    return process.env.DESCRIPTION;
  }

  /** The full app repository url, e.g. "https://github.com/mitre/heimdall-lite" */
  get repository(): string {
    // The following line causes an error when using mount() to mount components.
    return process.env.REPOSITORY || '';
  }

  /** The username/org part of the repo url, e.g. mitre */
  get repo_org(): string {
    return this.repository.split('/')[3];
  }

  /** The project name of the repo url, e.g. heimdall-lite */
  get repo_name(): string {
    return this.repository.split('/')[4];
  }

  /** The app license */
  get license(): string {
    return process.env.LICENSE;
  }

  /** The app changelog */
  get changelog(): string {
    return process.env.CHANGELOG;
  }

  /** The app branch/build */
  get branch(): string {
    return process.env.BRANCH;
  }

  /** The app open new issues */
  get issues(): string {
    return process.env.ISSUES;
  }
}

export const AppInfoModule = getModule(AppInfo);
