import { jiraRequest, expectOk, route } from './http';

// Some JSM endpoints (organizations) were historically marked experimental.
// Sending this header is harmless on stable endpoints and required on experimental ones.
const JSM_HEADERS = { 'X-ExperimentalApi': 'opt-in' };

const jsm = (path, opts = {}) => jiraRequest(path, { ...opts, headers: { ...JSM_HEADERS, ...(opts.headers || {}) } });

/** Find the service desk (JSM / CSM space) that belongs to a Jira project key, e.g. "SUP". */
export async function findServiceDesk(projectKey) {
  const data = expectOk(await jsm(route`/rest/servicedeskapi/servicedesk?limit=50`), 'List service desks');
  return (data.values || []).find((sd) => sd.projectKey === projectKey) || null;
}

export async function listRequestTypes(serviceDeskId) {
  const data = expectOk(
    await jsm(route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype?limit=50`),
    'List request types'
  );
  return data.values || [];
}

export async function getRequestTypeFields(serviceDeskId, requestTypeId) {
  return expectOk(
    await jsm(route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype/${requestTypeId}/field`),
    'Get request type fields'
  );
}

/** Create a customer request (raised by the logged-in user). Returns { issueKey, issueId, ... }. */
export async function createRequest({ serviceDeskId, requestTypeId, summary, description }) {
  return expectOk(
    await jsm(route`/rest/servicedeskapi/request`, {
      method: 'POST',
      body: {
        serviceDeskId: String(serviceDeskId),
        requestTypeId: String(requestTypeId),
        requestFieldValues: { summary, description },
      },
    }),
    `Create request "${summary}"`
  );
}

// ---------- Organizations (customer companies) ----------

export async function listOrganizations() {
  const all = [];
  let start = 0;
  // Page through organizations, 50 at a time.
  for (let page = 0; page < 10; page += 1) {
    const data = expectOk(
      await jsm(route`/rest/servicedeskapi/organization?start=${start}&limit=50`),
      'List organizations'
    );
    all.push(...(data.values || []));
    if (data.isLastPage !== false) break;
    start += 50;
  }
  return all;
}

export async function createOrganization(name) {
  return jsm(route`/rest/servicedeskapi/organization`, { method: 'POST', body: { name } });
}

export async function addOrganizationToServiceDesk(serviceDeskId, organizationId) {
  return jsm(route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/organization`, {
    method: 'POST',
    body: { organizationId: Number(organizationId) },
  });
}
