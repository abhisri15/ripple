import { addComment, getIssue, getVersion } from '../lib/atlassian/jira';
import { draftFixedNotices } from '../notices/writer';
import { textToAdf } from '../lib/text';
import { getAlertByKey, listWatchHits } from '../storage/db';

/**
 * Closing the loop: when engineering resolves a regression bug Ripple raised,
 * draft "it's fixed" notes for every customer who reported it, and tell their agents.
 * Runs from the issue-updated trigger for non-support issues; cheap when the issue isn't one of ours.
 */
export async function onEngineeringIssueUpdated(issueKey) {
  const alert = await getAlertByKey(issueKey);
  if (!alert) return null; // not a Ripple regression bug

  const issue = await getIssue(issueKey, { asApp: true });
  if (issue.fields.status?.statusCategory?.key !== 'done') return null;

  // Which customer reported which ticket.
  const hits = (await listWatchHits(alert.releaseId)).filter((h) => alert.tickets.includes(h.issueKey));
  const ticketsByOrg = {};
  for (const h of hits) (ticketsByOrg[h.org] = ticketsByOrg[h.org] || []).push(h.issueKey);

  const version = await getVersion(alert.releaseId, { asApp: true });
  const drafted = await draftFixedNotices({ alert, ticketsByOrg, releaseName: version.name });
  if (drafted === 0) return { issueKey, drafted }; // already handled on an earlier update

  for (const h of hits) {
    await addComment(h.issueKey, textToAdf(
      `Ripple: engineering resolved ${issueKey}. An "it's fixed" update for ${h.org} is drafted and waiting for approval on the Ripple impact page.`
    ), { internal: true, asApp: true });
  }
  console.log(`Ripple: ${issueKey} resolved, drafted ${drafted} it's-fixed notices`);
  return { issueKey, drafted };
}
