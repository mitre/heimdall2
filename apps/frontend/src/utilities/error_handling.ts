import type Vue from 'vue';
import { isNavigationFailure } from 'vue-router';
import { SnackbarModule } from '../store/snackbar';

// The failures the HTTP failure handler in main.ts has dealt with. The set is
// weak, so it does not keep an error in memory.
const alreadyShown = new WeakSet<object>();

// The one place where the errors of the frontend end up (Vue.config.errorHandler).
// Vue also gives it the failure of a promise that an event handler or a
// lifecycle hook returns, so a component returns its promise and needs no catch
// of its own.
export function handleError(error: unknown, vm: null | Vue, info: string): void {
  // The router also rejects when a navigation was not needed, or when a guard
  // or a newer navigation replaced it. Those are not defects:
  // https://v3.router.vuejs.org/guide/advanced/navigation-failures.html
  if (wasShown(error) || isNavigationFailure(error)) {
    return;
  }
  // Vue also passes the context of a failed nextTick, which can be any object.
  const component = vm?.$options?.name;
  const place = component ? `${info} of ${component}` : info;
  console.error(`Error in ${place}:`, error);
  SnackbarModule.HTTPFailure(error);
}

// Records that this failure needs no message: the user has seen one, or was
// logged out.
export function markAsShown(error: unknown): void {
  if (typeof error === 'object' && error !== null) {
    alreadyShown.add(error);
  }
}

function wasShown(error: unknown): boolean {
  return typeof error === 'object' && error !== null && alreadyShown.has(error);
}
