import api, { route } from '@forge/api';
import { isAppContext } from './app-context';

/**
 * One wrapper around Forge's requestJira so every caller gets the same shape back:
 *   { ok, status, data }
 * - asApp=false (default) calls Jira as the logged-in user (respects their permissions).
 * - asApp=true calls Jira as the app itself (needed in triggers, where there is no user).
 * - Inside runAsApp(...) (see app-context.js) every call is made as the app, whatever asApp says.
 * `path` must be built with the `route` tagged template, which safely encodes values.
 */
export async function jiraRequest(path, { method = 'GET', body, asApp = false, headers = {} } = {}) {
  // Inside runAsApp(...) (background jobs with no user) every call is made as the app.
  const client = asApp || isAppContext() ? api.asApp() : api.asUser();
  const response = await client.requestJira(path, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  // Some endpoints return an empty body (e.g. 204), others return non-JSON errors.
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { ok: response.ok, status: response.status, data };
}

/** Throws a readable error when a request failed, otherwise returns its data. */
export function expectOk(result, what) {
  if (!result.ok) {
    const detail = typeof result.data === 'string' ? result.data : JSON.stringify(result.data);
    throw new Error(`${what} failed (HTTP ${result.status}): ${String(detail).slice(0, 400)}`);
  }
  return result.data;
}

export { route };
