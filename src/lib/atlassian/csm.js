import { jiraRequest, route } from './http';
import { getIssue, getAllFields } from './jira';

const CUSTOMER_FIELD_PATTERN = /organi[sz]ation|entitlement|customer|product/i;

/**
 * Signal 3 discovery: on a support ticket, find the fields that hold the customer's
 * organization / entitlement (CSM shows these under "Customer details").
 * Returns each matching field's id, name, schema type and current value,
 * so we learn exactly how CSM stores this data on work items.
 */
export async function discoverCustomerFields(issueKey) {
  const issue = await getIssue(issueKey, { expandNames: true });
  const allFields = await getAllFields();
  const schemaById = Object.fromEntries(allFields.map((f) => [f.id, f.schema || null]));

  const matches = Object.entries(issue.names || {})
    .filter(([, name]) => CUSTOMER_FIELD_PATTERN.test(name))
    .map(([id, name]) => ({
      id,
      name,
      schema: schemaById[id],
      value: issue.fields[id] === undefined ? '(not on this issue)' : issue.fields[id],
    }));

  return { issueKey, matchingFields: matches };
}

/**
 * Try the Customer Service Management REST API through the site gateway.
 * If this works, Ripple can read products/entitlements directly; if not, we use
 * the work-item fields above or Ripple's own settings (the planned fallback).
 */
export async function tryCsmApi(cloudId) {
  const result = await jiraRequest(route`/gateway/api/jsm/csm/cloudid/${cloudId}/api/v1/product`);
  return { status: result.status, ok: result.ok, sample: JSON.stringify(result.data).slice(0, 1500) };
}
