import { addComment } from '../lib/atlassian/jira';
import { shortlist } from '../impact/text-match';
import { textToAdf } from '../lib/text';
import { getTicket, listClusters, listWatchHits, saveCluster } from '../storage/db';

/**
 * Emerging issues: after a release, new tickets that none of its changes explain, but that look
 * like each other across customers ("payslip CSV export is missing columns" x 2 customers).
 * Ripple groups them so support sees a pattern early, without blaming the release.
 */

const MIN_SHARED_TERMS = 3; // words in common (after synonyms and stemming) to count as "the same problem"

const unique = (items) => [...new Set(items)];

/**
 * Called for a ticket the watcher judged NOT caused by the release.
 * Returns the cluster it joined or started, or null when nothing else looks like it.
 */
export async function clusterUnexplained(watch, ticket) {
  const others = (await listWatchHits(watch.releaseId))
    .filter((h) => !h.related && h.issueKey !== ticket.issue_key && h.org !== ticket.org_name);
  if (others.length === 0) return null;

  const rows = (await Promise.all(others.map((h) => getTicket(h.issueKey)))).filter(Boolean);
  const similar = shortlist({ text: `${ticket.summary}. ${ticket.body}` }, rows, 10)
    .filter((r) => r.sharedTerms.length >= MIN_SHARED_TERMS);
  if (similar.length === 0) return null;

  // Join the cluster that already holds one of the look-alikes, or start a new one.
  const keys = [ticket.issue_key, ...similar.map((s) => s.ticket.issue_key)];
  const existing = (await listClusters(watch.releaseId)).find((c) => c.issueKeys.some((k) => keys.includes(k)));
  const issueKeys = unique([...(existing ? existing.issueKeys : []), ...keys]);
  const cluster = {
    id: existing ? existing.id : `${watch.releaseId}:c:${ticket.issue_key}`.slice(0, 64),
    releaseId: watch.releaseId,
    label: existing ? existing.label : ticket.summary,
    issueKeys,
  };
  await saveCluster(cluster);

  // Tell agents on every ticket that just joined the group.
  const added = issueKeys.filter((k) => !(existing ? existing.issueKeys : []).includes(k));
  const orgs = unique([ticket.org_name, ...similar.map((s) => s.ticket.org_name)]);
  for (const key of added) {
    const othersText = issueKeys.filter((k) => k !== key).join(', ');
    await addComment(key, textToAdf(
      `Ripple: ${issueKeys.length} tickets from different customers describe something similar since ${watch.releaseName} went live ` +
      `(${othersText}). None of the release's changes explains it, so it may be a new issue: worth a look as a group.`
    ), { internal: true, asApp: true });
  }
  return { ...cluster, orgs };
}
