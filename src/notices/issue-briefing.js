import { getVersion } from '../lib/atlassian/jira';
import { findImpactsMentioning, getNotice, getWatchHit, getAlert, getAlertByKey, findClusterForTicket } from '../storage/db';
import { briefingId, noticeId } from './writer';

/**
 * What the Ripple issue panel shows a support agent or engineer about one work item,
 * built from stored impact analyses and notices:
 *   - on a customer ticket (SUP-3): which release fixes it, what to tell the customer, notice status
 *   - on an engineering change (PAY-1): which customers are waiting on it or affected by it
 */

async function releaseNames(releaseIds) {
  const names = {};
  for (const id of [...new Set(releaseIds)]) {
    try {
      const v = await getVersion(id);
      names[id] = { name: v.name, releaseDate: v.releaseDate || null, released: v.released };
    } catch {
      names[id] = { name: `release ${id}`, releaseDate: null };
    }
  }
  return names;
}

export async function issueBriefing(issueKey) {
  const [asTicketRows, asChangeRows] = await Promise.all([
    findImpactsMentioning(`"ticket":"${issueKey}"`),
    findImpactsMentioning(`"change":"${issueKey}"`),
  ]);
  const releases = await releaseNames([...asTicketRows, ...asChangeRows].map((r) => r.releaseId));

  // This issue is a customer ticket that a release fixes.
  const asTicket = [];
  for (const row of asTicketRows) {
    const notice = await getNotice(noticeId(row.releaseId, row.org));
    const briefing = await getNotice(briefingId(row.releaseId));
    for (const w of row.waiting.filter((x) => x.ticket === issueKey)) {
      const point = briefing?.changes?.find((c) => c.key === w.change);
      asTicket.push({
        release: releases[row.releaseId], org: row.org, keyAccount: row.keyAccount,
        change: w.change, changeSummary: point?.summary || null, via: w.via, confidence: w.confidence || null, reason: w.reason,
        plain: point?.plain || null, whatToSay: point?.whatToSay || null,
        notice: notice ? { status: notice.status, subject: notice.subject, sentAt: notice.sentAt, sentTo: notice.sentTo } : null,
      });
    }
  }

  // This issue is an engineering change: who does it reach?
  const asChange = asChangeRows.map((row) => ({
    release: releases[row.releaseId], org: row.org, keyAccount: row.keyAccount,
    tickets: row.waiting.filter((w) => w.change === issueKey).map((w) => ({ ticket: w.ticket, via: w.via, confidence: w.confidence || null })),
    behaviour: row.behaviour.some((b) => b.change === issueKey),
    atRisk: row.atRisk.some((r) => r.change === issueKey),
  })).sort((a, b) => Number(b.keyAccount) - Number(a.keyAccount)); // key accounts first

  // Phase 3: was this ticket flagged as a possible regression after a release went live?
  const hit = await getWatchHit(issueKey);
  let watch = null;
  if (hit && hit.related) {
    const alert = await getAlert(`${hit.releaseId}:${hit.change}`.slice(0, 64));
    watch = { ...hit, alertKey: alert && !alert.alertKey.startsWith('pending-') ? alert.alertKey : null };
  }

  // Emerging issue: grouped with look-alike tickets from other customers.
  const cluster = await findClusterForTicket(issueKey);
  // On a regression bug Ripple raised: who reported it.
  const alert = await getAlertByKey(issueKey);

  return {
    asTicket, asChange, watch,
    cluster: cluster && cluster.issueKeys.length >= 2 ? { label: cluster.label, issueKeys: cluster.issueKeys } : null,
    alert: alert ? { change: alert.change, orgs: alert.orgs, tickets: alert.tickets } : null,
  };
}
