import { getIssue, getAllFields } from '../lib/atlassian/jira';
import { adfToText } from '../lib/text';
import { upsertTicket } from '../storage/db';

const SUPPORT_PROJECT_TYPES = ['service_desk', 'customer_service'];
const CSM_ORG_FIELD_TYPE = 'com.atlassian.servicedesk.customer-context:sd-csm-organization';

// The Organization field's id differs per site (customfield_100xx), so look it up once per warm function.
let orgFieldId;
async function findOrgFieldId() {
  if (orgFieldId === undefined) {
    const fields = await getAllFields({ asApp: true });
    const field = fields.find((f) => f.schema && f.schema.custom === CSM_ORG_FIELD_TYPE);
    orgFieldId = field ? field.id : null;
  }
  return orgFieldId;
}

/** Customer name from the CSM Organization field (single object or array), else from an org-* label. */
async function customerName(issue) {
  const fieldId = await findOrgFieldId();
  const value = fieldId ? issue.fields[fieldId] : null;
  const org = Array.isArray(value) ? value[0] : value;
  if (org && org.name) return org.name;
  const label = (issue.fields.labels || []).find((l) => l.startsWith('org-'));
  return label ? label.slice(4) : null;
}

/**
 * Runs whenever an issue is created or updated anywhere on the site.
 * Only customer tickets (service projects) are indexed; engineering issues are ignored.
 * This builds the searchable ticket history that signal 2 and the Watcher rely on.
 */
export async function ticketIndexer(event) {
  const issueKey = event?.issue?.key || event?.issue?.id;
  if (!issueKey) return;

  // Triggers have no logged-in user, so read the issue as the app.
  const issue = await getIssue(issueKey, { asApp: true });
  const project = issue.fields.project || {};
  // JSM spaces are 'service_desk'; Customer Service Management spaces (like SUP) are 'customer_service'.
  if (!SUPPORT_PROJECT_TYPES.includes(project.projectTypeKey)) return;

  const labels = issue.fields.labels || [];

  await upsertTicket({
    issueKey: issue.key,
    projectKey: project.key,
    orgName: await customerName(issue),
    summary: issue.fields.summary || '',
    body: adfToText(issue.fields.description).trim(),
    labels: labels.join(','),
    createdAt: Date.parse(issue.fields.created) || Date.now(),
  });
  console.log(`Ripple indexed ${issue.key}`);
}
