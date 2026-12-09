import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * "Run this as the app" switch for background work.
 *
 * Most of Ripple's Jira helpers call Jira as the logged-in user (asUser), which is right for
 * resolvers. Background jobs, like the first-run demo setup, have no user, so every call inside
 * them must use asApp. Instead of threading `{ asApp: true }` through every helper, the setup job
 * wraps its work in runAsApp(...) and jiraRequest() checks isAppContext().
 *
 * AsyncLocalStorage keeps the flag per invocation, so concurrent invocations never mix it up.
 */
const storage = new AsyncLocalStorage();

/** Run `fn` with every Jira/JSM request inside it made as the app. */
export const runAsApp = (fn) => storage.run({ asApp: true }, fn);

/** True while inside runAsApp(...). */
export const isAppContext = () => Boolean(storage.getStore()?.asApp);
