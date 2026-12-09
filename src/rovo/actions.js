import { searchIssues } from '../lib/atlassian/jira';
import { analyzeRelease } from '../impact/engine';
import {
  query, getReleaseImpact, listNotices, getWatch, listAlerts, listWatchHits, listClusters, findImpactsForOrg, getImpactSnapshot,
} from '../storage/db';
import { getIssue, getVersion } from '../lib/atlassian/jira';
import { draftNotices } from '../notices/writer';

/**
 * Rovo actions: tools the Ripple agent (or any other Rovo agent) can call.
 * Rovo passes the inputs defined in manifest.yml inside `payload`.
 * Whatever we return (string or JSON) is turned into a natural-language answer by Rovo.
 */

/** Find a release (Jira version) by name via any issue that carries it. */
async function findRelease(name) {
  const issues = await searchIssues(`fixVersion = "${name}"`, { fields: ['fixVersions'], maxResults: 1, asApp: true });
  return issues[0]?.fields?.fixVersions?.find((v) => v.name === name) || null;
}

const REUSE_FOR_MS = 15 * 60 * 1000;

/**
 * The release's analysis, reusing one from the last 15 minutes: follow-up questions in Rovo
 * answer in about a second instead of re-running the AI matcher every time.
 */
async function freshImpact(versionId) {
  const snapshot = await getImpactSnapshot(versionId);
  if (snapshot && Date.now() - Date.parse(snapshot.generatedAt) < REUSE_FOR_MS) return snapshot;
  return analyzeRelease({ versionId, useLlm: true, asApp: true });
}

/**
 * "Which customers are affected by release v4.2?"
 * Runs the full Impact engine (linked tickets + tickets found by meaning + product usage)
 * and returns a compact summary that Rovo turns into a natural-language answer.
 */
export async function getReleaseOverview(payload) {
  const release = String(payload?.release || '').trim().replace(/"/g, '');
  if (!release) return { error: 'Please tell me which release, e.g. "v4.2".' };

  const version = await findRelease(release);
  if (!version) return { release, message: `I couldn't find a release called ${release} with any work in it.` };

  const impact = await freshImpact(version.id);
  const [watch, alerts, hits] = await Promise.all([getWatch(version.id), listAlerts(version.id), listWatchHits(version.id)]);
  return {
    afterRelease: watch
      ? {
        liveSince: new Date(watch.startsAt).toISOString().slice(0, 10),
        watchingUntil: new Date(watch.endsAt).toISOString().slice(0, 10),
        newTicketsChecked: hits.length,
        possibleRegressions: hits.filter((h) => h.related).map((h) => `${h.issueKey} (${h.org}) likely caused by ${h.change}: ${h.reason}`),
        regressionAlerts: await Promise.all(alerts.filter((a) => !a.alertKey.startsWith('pending-')).map(async (a) => {
          const bug = await getIssue(a.alertKey, { asApp: true }).catch(() => null);
          const done = bug?.fields?.status?.statusCategory?.key === 'done';
          return `${a.alertKey} (${done ? "RESOLVED: it's-fixed notes drafted for the customers" : 'open'}): `
            + `${a.change} suspected, reported by ${a.orgs.join(', ')} (${a.tickets.join(', ')})`;
        })),
        emergingIssues: (await listClusters(version.id)).filter((c) => c.issueKeys.length >= 2)
          .map((c) => `"${c.label}": ${c.issueKeys.join(', ')} (not explained by this release)`),
      }
      : 'Not released yet',
    release: impact.release.name,
    releaseDate: impact.release.releaseDate,
    totals: impact.totals,
    customers: impact.customers.map((c) => ({
      customer: c.org,
      keyAccount: c.keyAccount,
      groups: c.groups,
      waitingFor: c.waiting.map((w) => `${w.change} via ${w.ticket} (${w.via === 'linked' ? 'linked' : `found by meaning: ${w.reason}`})`),
      behaviourChanges: c.behaviour.map((b) => `${b.change}: ${b.summary} (${b.product})`),
      risks: c.atRisk.map((r) => `${r.change}: ${r.summary} (${r.product})`),
    })),
    changes: impact.changes.map((ch) => ({
      key: ch.key, summary: ch.summary, type: ch.type, product: ch.product,
      linkedTickets: ch.linked.map((l) => l.ticket),
      ticketsFoundByMeaning: ch.matched.map((m) => m.ticket),
    })),
    groupMeanings: {
      waiting: 'reported something this release fixes or delivers (send good news)',
      behaviour: 'uses a product that will behave differently (send a heads-up)',
      at_risk: 'uses a product getting a risky internal change (watch closely after release)',
    },
  };
}

/** "What has Brightline Logistics reported recently?" */
export async function getCustomerTickets(payload) {
  const customer = String(payload?.customer || '').trim();
  if (!customer) {
    const rows = await query(
      `SELECT org_name, COUNT(*) AS tickets FROM ticket_index GROUP BY org_name ORDER BY tickets DESC LIMIT 20`
    );
    return { message: 'Ticket counts per customer', customers: rows };
  }
  const rows = await query(
    `SELECT issue_key, summary, body FROM ticket_index WHERE LOWER(org_name) LIKE ? ORDER BY created_at DESC LIMIT 20`,
    `%${customer.toLowerCase()}%`
  );
  const products = await query(
    `SELECT product FROM org_products WHERE LOWER(org_name) LIKE ?`,
    `%${customer.toLowerCase()}%`
  );
  // Which releases affect this customer, and what they've been told.
  const releases = [];
  for (const row of await findImpactsForOrg(customer)) {
    const version = await getVersion(row.releaseId, { asApp: true }).catch(() => null);
    const notices = (await listNotices(row.releaseId)).filter((n) => n.org === row.org && n.kind !== 'briefing');
    releases.push({
      release: version ? version.name : row.releaseId,
      released: version ? version.released : null,
      groups: row.groups,
      waitingFor: row.waiting.map((w) => `${w.change} via ${w.ticket}`),
      notices: notices.map((n) => `${n.kind}: ${n.status}${n.sentAt ? ` on ${n.sentAt.slice(0, 10)}` : ''}`),
    });
  }
  return {
    customer,
    releases,
    productsUsed: products.map((p) => p.product),
    tickets: rows.map((r) => ({ key: r.issue_key, summary: r.summary, details: (r.body || '').slice(0, 300) })),
  };
}

/**
 * "What should I tell Kestrel Retail about v4.2?" / "Brief me on v4.2."
 * Returns the support briefing (and the customer's notice), drafting them first if nobody has yet.
 */
export async function getSupportBriefing(payload) {
  const release = String(payload?.release || '').trim().replace(/"/g, '');
  const customer = String(payload?.customer || '').trim().toLowerCase();
  if (!release) return { error: 'Please tell me which release, e.g. "v4.2".' };
  const version = await findRelease(release);
  if (!version) return { release, message: `I couldn't find a release called ${release} with any work in it.` };

  let notices = await listNotices(version.id);
  if (!notices.some((n) => n.kind === 'briefing')) {
    if ((await getReleaseImpact(version.id)).length === 0) {
      await analyzeRelease({ versionId: version.id, useLlm: true, asApp: true });
    }
    notices = await draftNotices({ versionId: version.id, asApp: true });
  }
  const briefing = notices.find((n) => n.kind === 'briefing');
  const base = {
    release: briefing.releaseName,
    releaseDate: briefing.releaseDate,
    summary: briefing.summary,
    changes: briefing.changes.map((c) => ({ key: c.key, type: c.type, whatChanges: c.plain, whatToSay: c.whatToSay })),
  };
  if (!customer) return { ...base, customersToExpect: briefing.expect };

  const expect = briefing.expect.find((e) => e.org.toLowerCase().includes(customer));
  const notice = notices.find((n) => n.kind === 'customer' && n.org.toLowerCase().includes(customer));
  if (!expect) return { ...base, message: `${payload.customer} is not affected by ${release}.` };
  return {
    ...base,
    customer: expect,
    customerNotice: notice
      ? { status: notice.status, subject: notice.subject, text: notice.text, sentTo: notice.sentTo, sentAt: notice.sentAt }
      : 'No customer notice (only internal watching needed).',
  };
}

/**
 * "Draft the customer notices for v4.2." (a CREATE action: Rovo asks the user to confirm first)
 * Drafts only. Nothing is sent: a person approves each notice on the Ripple impact page.
 */
export async function draftReleaseNotices(payload) {
  const release = String(payload?.release || '').trim().replace(/"/g, '');
  if (!release) return { error: 'Please tell me which release, e.g. "v4.2".' };
  const version = await findRelease(release);
  if (!version) return { release, message: `I couldn't find a release called ${release} with any work in it.` };

  if ((await getReleaseImpact(version.id)).length === 0) {
    await analyzeRelease({ versionId: version.id, useLlm: true, asApp: true });
  }
  const notices = await draftNotices({ versionId: version.id, asApp: true });
  const briefing = notices.find((n) => n.kind === 'briefing');
  return {
    release,
    message: 'Drafted. Nothing was sent: review and approve each notice on the Ripple impact page of the release space.',
    briefingSummary: briefing ? briefing.summary : null,
    notices: notices.filter((n) => n.kind !== 'briefing').map((n) => ({
      customer: n.org, kind: n.kind, status: n.status, subject: n.subject, willPostOn: n.tickets,
    })),
  };
}
