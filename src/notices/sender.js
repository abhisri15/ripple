import { addComment, createIssue, editIssue, getProject } from '../lib/atlassian/jira';
import { listOrganizations } from '../lib/atlassian/jsm';
import { findOrgFieldId } from '../indexing/tickets';
import { slugify, textToAdf } from '../lib/text';
import { getNotice, saveNotice } from '../storage/db';

/**
 * Sending an approved customer notice through Jira Service Management / CSM:
 *   - the customer has open tickets -> post the notice as a public reply on each of them
 *   - no tickets                    -> open a new ticket for their organization with the notice
 * Either way the customer gets it through the normal support portal / email notifications.
 */

const SUPPORT_PROJECT = 'SUP';

/** Save a human's edits to a draft. Sent notices can't be edited. */
export async function updateNoticeText(id, { subject, text }) {
  const notice = await getNotice(id);
  if (!notice) throw new Error('Notice not found');
  if (notice.status === 'sent') throw new Error('This notice was already sent');
  const { id: _id, releaseId, org, kind, status, createdAt, ...content } = notice;
  await saveNotice({
    id, releaseId, org, kind, status: 'draft',
    content: { ...content, subject: String(subject || '').slice(0, 120), text: String(text || '').slice(0, 3000), edited: true },
  });
  return getNotice(id);
}

/** New ticket for a customer with no open tickets, tagged with their organization. */
async function openTicketForOrg(org, subject, text) {
  const project = await getProject(SUPPORT_PROJECT);
  const issueType = project.issueTypes.find((t) => t.name === 'Question') || project.issueTypes.find((t) => !t.subtask);
  const created = await createIssue({
    project: { key: SUPPORT_PROJECT },
    issuetype: { id: issueType.id },
    summary: subject,
    description: textToAdf(text),
    labels: ['ripple-notice', `org-${slugify(org)}`],
  });
  // Best effort: also set the real Organization field so the customer sees it in their portal.
  const fieldId = await findOrgFieldId();
  const orgRecord = (await listOrganizations()).find((o) => o.name === org);
  if (fieldId && orgRecord) {
    for (const value of [[Number(orgRecord.id)], Number(orgRecord.id), { id: String(orgRecord.id) }]) {
      if ((await editIssue(created.key, { fields: { [fieldId]: value } })).ok) break;
    }
  }
  return created.key;
}

/** Approve and send one customer notice. Returns the updated notice. */
export async function sendNotice(id, { accountId } = {}) {
  const notice = await getNotice(id);
  if (!notice) throw new Error('Notice not found');
  if (notice.kind === 'briefing') throw new Error('The support briefing is internal and is never sent');
  if (notice.status === 'sent') return notice; // never send twice

  const message = `${notice.subject}\n\n${notice.text}`;
  const { id: _id, releaseId, org, kind, status, createdAt, ...content } = notice;
  // Tickets already replied to by an earlier attempt that stopped half-way: never post on them twice.
  const sentTo = [...(notice.sentTo || [])];
  const skipped = [];
  for (const key of notice.tickets) {
    if (sentTo.includes(key)) continue;
    try {
      await addComment(key, textToAdf(message), { internal: false });
      sentTo.push(key);
    } catch (error) {
      // 404: the ticket was deleted (or moved) after the analysis. Skip it and reply on the others.
      if (/HTTP 404/.test(error.message)) { skipped.push(key); continue; }
      // Anything else: remember what was already posted, so "Approve & send" again only does the rest.
      await saveNotice({ id, releaseId, org, kind, status: 'draft', content: { ...content, sentTo } });
      throw error;
    }
  }
  // No ticket left to reply on (none, or all deleted): open a new ticket for the customer instead.
  if (sentTo.length === 0) sentTo.push(await openTicketForOrg(notice.org, notice.subject, notice.text));

  await saveNotice({
    id, releaseId, org, kind, status: 'sent',
    content: { ...content, sentTo, skipped, sentAt: new Date().toISOString(), sentBy: accountId || null },
  });
  return getNotice(id);
}
