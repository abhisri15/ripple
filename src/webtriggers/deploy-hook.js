import { insertDeployEvent } from '../storage/db';

/**
 * Fallback deploy signal: a CI pipeline calls this URL after a deploy finishes, e.g.
 *   curl -X POST <url> -H "x-ripple-secret: <secret>" -d '{"release":"v4.2","environment":"production"}'
 * Get the URL with:  forge webtrigger create
 * Optional shared secret:  forge variables set RIPPLE_DEPLOY_SECRET <value>
 */
const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': ['application/json'] },
  body: JSON.stringify(body),
});

export async function deployHook(request) {
  const expected = process.env.RIPPLE_DEPLOY_SECRET;
  const headers = request.headers || {};
  const provided = (headers['x-ripple-secret'] || [])[0];
  if (expected && provided !== expected) return json(401, { error: 'bad secret' });

  let payload;
  try {
    payload = JSON.parse(request.body || '{}');
  } catch {
    return json(400, { error: 'body must be JSON' });
  }
  if (!payload.release) return json(400, { error: 'missing "release"' });

  await insertDeployEvent({
    releaseName: payload.release,
    environment: payload.environment || 'production',
    payload,
  });
  return json(200, { received: true, release: payload.release });
}
