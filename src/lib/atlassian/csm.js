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
