import { getProject, getVersion } from '../lib/atlassian/jira';
import { SUPPORT_PROJECT_TYPES } from '../indexing/tickets';
import { withBugStatus } from '../watch/alert-status';
import {
  activeWatches, analysedReleaseIds, getImpactSnapshot, getWatch, listAlerts, listClusters, listNotices, listWatchHits,
} from '../storage/db';

/**
 * The support side of the Ripple page. Opened from a service space (like SUP), the page becomes the
 * agents' home: every release Ripple knows about, what to say, who to expect, and what broke.
 */

/** 'support' in service / customer-service spaces, 'engineering' everywhere else. */
export async function pageMode(projectKey) {
  const project = await getProject(projectKey);
  return SUPPORT_PROJECT_TYPES.includes(project.projectTypeKey) ? 'support' : 'engineering';
}

const counts = (notices, kind) => {
  const list = notices.filter((n) => n.kind === kind);
  return { total: list.length, sent: list.filter((n) => n.status === 'sent').length };
};

async function releaseCard(releaseId) {
  let version;
  try {
    version = await getVersion(releaseId);
  } catch {
    return null; // release deleted or not visible to this user
  }
  const [snapshot, notices, watch, alerts, clusters, hits] = await Promise.all([
    getImpactSnapshot(releaseId), listNotices(releaseId), getWatch(releaseId),
    listAlerts(releaseId), listClusters(releaseId), listWatchHits(releaseId),
  ]);
  const briefing = notices.find((n) => n.kind === 'briefing') || null;
  const alerted = new Set(alerts.flatMap((a) => a.tickets));
  return {
    id: String(version.id),
    name: version.name,
    releaseDate: version.releaseDate || null,
    released: Boolean(version.released),
    watch: watch ? { startsAt: watch.startsAt, endsAt: watch.endsAt, active: Date.now() <= watch.endsAt } : null,
    totals: snapshot ? snapshot.totals : null,
    briefing: briefing && { summary: briefing.summary, changes: briefing.changes, expect: briefing.expect },
    notices: { customer: counts(notices, 'customer'), live: counts(notices, 'live'), fixed: counts(notices, 'fixed') },
    alerts: await withBugStatus(alerts.filter((a) => !a.alertKey.startsWith('pending-'))),
    clusters: clusters.filter((c) => c.issueKeys.length >= 2),
    // Single reports that may be caused by the release but haven't become an alert yet.
    possible: hits.filter((h) => h.related && !alerted.has(h.issueKey)),
  };
}

export async function supportHome() {
  const ids = [...new Set([...(await analysedReleaseIds()), ...(await activeWatches()).map((w) => w.releaseId)])];
  const cards = (await Promise.all(ids.map(releaseCard))).filter(Boolean);
  // Live and watched first (that's where the calls come from), then upcoming by date.
  const rank = (c) => (c.watch && c.watch.active ? 0 : c.released ? 2 : 1);
  cards.sort((a, b) => rank(a) - rank(b) || String(a.releaseDate || '').localeCompare(String(b.releaseDate || '')));
  return { releases: cards };
}
