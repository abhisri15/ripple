import { getIssue, getAllFields, searchAllIssues } from '../lib/atlassian/jira';
import { adfToText } from '../lib/text';
import { deleteTicket, listTicketKeys, upsertTicket } from '../storage/db';

/**
 * Turning Jira support tickets into rows in Ripple's ticket_index.
 * Used by the ticket-created trigger (one ticket) and by "Re-index tickets" (all of them).
 */

export const SUPPORT_PROJECT_TYPES = ['service_desk', 'customer_service'];
const CSM_ORG_FIELD_TYPE = 'com.atlassian.servicedesk.customer-context:sd-csm-organization';

// The Organization field's id differs per site (customfield_100xx), so look it up once per warm function.
let orgFieldId;
export async function findOrgFieldId({ asApp = false } = {}) {
  if (orgFieldId === undefined) {
    const fields = await getAllFields({ asApp });
    const field = fields.find((f) => f.schema && f.schema.custom === CSM_ORG_FIELD_TYPE);
    orgFieldId = field ? field.id : null;
  }
  return orgFieldId;
}

/** Customer name from the CSM Organization field (single object or array), else from an org-* label. */
function customerName(fields, fieldId) {
  const value = fieldId ? fields[fieldId] : null;
  const org = Array.isArray(value) ? value[0] : value;
  if (org && org.name) return org.name;
  const label = (fields.labels || []).find((l) => l.startsWith('org-'));
  return label ? label.slice(4) : null;
}

/** Save one Jira issue (already fetched with its fields) into ticket_index. Returns true if indexed. */
export async function indexIssue(issue, fieldId) {
  const project = issue.fields.project || {};
  if (!SUPPORT_PROJECT_TYPES.includes(project.projectTypeKey)) return false;
  const labels = issue.fields.labels || [];
  await upsertTicket({
    issueKey: issue.key,
    projectKey: project.key,
    orgName: customerName(issue.fields, fieldId),
    summary: issue.fields.summary || '',
    body: adfToText(issue.fields.description).trim(),
    labels: labels.join(','),
    createdAt: Date.parse(issue.fields.created) || Date.now(),
  });
  return true;
}

/** Trigger path: index a single ticket by key, as the app (triggers have no user). */
export async function indexIssueByKey(issueKey) {
  const fieldId = await findOrgFieldId({ asApp: true });
  const issue = await getIssue(issueKey, { asApp: true });
  return indexIssue(issue, fieldId);
}

/** Re-index button: rebuild the index for every ticket in a support space (default SUP). */
export async function reindexSupportTickets(projectKey = 'SUP') {
  const fieldId = await findOrgFieldId();
  const fields = ['summary', 'description', 'labels', 'project', 'created', ...(fieldId ? [fieldId] : [])];
  const limit = 2000;
  const issues = await searchAllIssues(`project = "${projectKey}" ORDER BY created DESC`, { fields, limit });
  let indexed = 0;
  for (const issue of issues) {
    if (await indexIssue(issue, fieldId)) indexed += 1;
  }
  // Drop tickets deleted from Jira since they were indexed (only when we saw the whole space).
  let removed = 0;
  if (issues.length < limit) {
    const live = new Set(issues.map((i) => i.key));
    for (const key of await listTicketKeys(projectKey)) {
      if (!live.has(key)) { await deleteTicket(key); removed += 1; }
    }
  }
  return { projectKey, found: issues.length, indexed, removed };
}
