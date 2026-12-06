import { jiraRequest, expectOk, route } from './http';

// ---------- Issues ----------

/** Get one issue. expandNames=true also returns a map of fieldId -> human field name. */
export async function getIssue(key, { asApp = false, expandNames = false } = {}) {
  const path = expandNames
    ? route`/rest/api/3/issue/${key}?expand=names`
    : route`/rest/api/3/issue/${key}`;
  return expectOk(await jiraRequest(path, { asApp }), `Get issue ${key}`);
}

/** Search issues with JQL (uses the current /search/jql endpoint). */
export async function searchIssues(jql, { fields = ['summary'], maxResults = 50, asApp = false } = {}) {
  const data = expectOk(
    await jiraRequest(route`/rest/api/3/search/jql`, {
      method: 'POST',
      body: { jql, fields, maxResults },
      asApp,
    }),
    'Search issues'
  );
  return data.issues || [];
}

export async function createIssue(fields, { asApp = false } = {}) {
  return expectOk(
    await jiraRequest(route`/rest/api/3/issue`, { method: 'POST', asApp, body: { fields } }),
    `Create issue "${fields.summary}"`
  );
}

/** Edit an issue. Pass `fields` to set values and/or `update` for add/remove operations. */
export async function editIssue(key, { fields, update } = {}) {
  return jiraRequest(route`/rest/api/3/issue/${key}`, {
    method: 'PUT',
    body: { ...(fields ? { fields } : {}), ...(update ? { update } : {}) },
  });
}

/** Link two issues, e.g. a support ticket "relates to" an engineering bug. */
export async function linkIssues(inwardKey, outwardKey, typeName = 'Relates', { asApp = false } = {}) {
  return expectOk(
    await jiraRequest(route`/rest/api/3/issueLink`, {
      method: 'POST',
      asApp,
      body: { type: { name: typeName }, inwardIssue: { key: inwardKey }, outwardIssue: { key: outwardKey } },
    }),
    `Link ${inwardKey} -> ${outwardKey}`
  );
}

// ---------- Projects and versions (releases) ----------

export async function getProject(key, { asApp = false } = {}) {
  return expectOk(await jiraRequest(route`/rest/api/3/project/${key}?expand=issueTypes`, { asApp }), `Get project ${key}`);
}

export async function getProjectVersions(key) {
  return expectOk(await jiraRequest(route`/rest/api/3/project/${key}/versions`), `Get versions of ${key}`);
}

export async function getVersion(versionId, { asApp = false } = {}) {
  return expectOk(await jiraRequest(route`/rest/api/3/version/${versionId}`, { asApp }), `Get version ${versionId}`);
}

export async function createVersion({ name, projectId, releaseDate, description }) {
  return expectOk(
    await jiraRequest(route`/rest/api/3/version`, {
      method: 'POST',
      body: { name, projectId: Number(projectId), releaseDate, description, released: false },
    }),
    `Create version ${name}`
  );
}

// ---------- Fields ----------

/** All fields on the site (system + custom), including their schema type. */
export async function getAllFields({ asApp = false } = {}) {
  return expectOk(await jiraRequest(route`/rest/api/3/field`, { asApp }), 'List fields');
}

/**
 * Add a comment to a work item.
 * In service spaces (JSM / CSM) `sd.public.comment` decides who sees it:
 * internal=false -> the customer sees it ("Reply to customer"), internal=true -> agents only.
 */
export async function addComment(key, adfBody, { internal = false, asApp = false } = {}) {
  return expectOk(
    await jiraRequest(route`/rest/api/3/issue/${key}/comment`, {
      method: 'POST',
      asApp,
      body: { body: adfBody, properties: [{ key: 'sd.public.comment', value: { internal } }] },
    }),
    `Comment on ${key}`
  );
}
