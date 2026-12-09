import { getVersion, searchIssues } from '../lib/atlassian/jira';
import { twgWorkItemDeployments, workItemAri } from '../lib/atlassian/twg';
import { adfToText } from '../lib/text';
import {
  listTicketsForMatching, listOrgProducts, listOrgProfiles, saveReleaseImpact, saveImpactSnapshot, getWatch,
} from '../storage/db';
import { shortlist } from './text-match';
import { judgeCandidates } from './llm-judge';
import { AREA_TO_PRODUCT, labelValue } from './areas';

/**
 * The Impact engine: "which customers will this release affect, and how?"
 *
 * Three signals per customer:
 *   1. Linked   - their support ticket is already linked to a change in the release.
 *   2. Matched  - their ticket is about a change, found by meaning (Matcher: keywords + LLM).
 *   3. Product  - they use the product area a change touches (CSM / org_products).
 *
 * Three groups (a customer can be in several):
 *   waiting   - they reported something this release fixes or delivers  -> good news to send
 *   behaviour - a product they use will behave differently              -> heads-up to send
 *   at_risk   - a product they use gets a risky internal change          -> watch closely / key accounts first
 */

const MATCH_CONFIDENCE = 0.6; // LLM confidence needed to count a ticket as matched
const KEYWORD_FALLBACK_SCORE = 6; // keyword score needed if the LLM is unavailable

/** Load the release and its changes (Jira issues with this fix version). */
export async function loadChanges(versionId, asApp) {
  const version = await getVersion(versionId, { asApp });
  const issues = await searchIssues(`fixVersion = ${Number(versionId)} ORDER BY key ASC`, {
    fields: ['summary', 'description', 'labels', 'issuelinks', 'status', 'assignee'],
    maxResults: 30,
    asApp,
  });
  const changes = issues.map((issue) => {
    const labels = issue.fields.labels || [];
    const area = labelValue(labels, 'area-');
    return {
      id: issue.id,
      key: issue.key,
      summary: issue.fields.summary,
      description: adfToText(issue.fields.description).trim(),
      status: issue.fields.status?.name,
      assigneeId: issue.fields.assignee?.accountId || null,
      type: labelValue(labels, 'change-') || 'unknown',
      area,
      product: area ? AREA_TO_PRODUCT[area] || null : null,
      linkedKeys: (issue.fields.issuelinks || [])
        .map((l) => (l.outwardIssue || l.inwardIssue || {}).key)
        .filter(Boolean),
    };
  });
  return { version, changes };
}

/** Signal 2 for one change: shortlist by keywords, then let the LLM judge. */
async function matchChange(change, tickets, useLlm) {
  const pool = tickets.filter((t) => !change.linkedKeys.includes(t.issue_key));
  const candidates = shortlist({ text: `${change.summary}. ${change.description}` }, pool, 6);
  if (candidates.length === 0) return { matched: [], method: 'none' };

  if (useLlm) {
    try {
      const verdicts = await judgeCandidates(change, candidates);
      const matched = verdicts
        .filter((v) => v.related && v.confidence >= MATCH_CONFIDENCE)
        .map((v) => ({ ...v, ticket: candidates.find((c) => c.ticket.issue_key === v.ticketKey).ticket }));
      const rejected = verdicts.filter((v) => !(v.related && v.confidence >= MATCH_CONFIDENCE)).map((v) => v.ticketKey);
      return { matched, rejected, method: 'llm' };
    } catch (error) {
      console.warn(`LLM judge failed for ${change.key}, using keyword fallback: ${error.message}`);
    }
  }
  const matched = candidates
    .filter((c) => c.score >= KEYWORD_FALLBACK_SCORE)
    .map((c) => ({
      ticketKey: c.ticket.issue_key, ticket: c.ticket, related: true,
      confidence: Math.min(1, c.score / 12), reason: `Shares: ${c.sharedTerms.join(', ')}`,
    }));
  return { matched, rejected: [], method: 'keywords' };
}

/** "Done" is not "live": ask the Teamwork Graph whether each change has a linked deployment. */
async function deploymentStatus(change, cloudId) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await twgWorkItemDeployments(workItemAri(cloudId, change.id), cloudId);
      if (res.errors) throw new Error(JSON.stringify(res.errors).slice(0, 300));
      const edges = res?.data?.jiraWorkItemLinkedExternalDeployments?.edges || [];
      return edges.length > 0 ? `deployed (${edges.length})` : 'not deployed';
    } catch (error) {
      console.warn(`Teamwork Graph deployment check for ${change.key}, attempt ${attempt}: ${error.message}`);
    }
  }
  return 'unknown';
}

/**
 * Analyse a release end to end and store the result.
 * @param options.versionId  Jira version (release) id
 * @param options.cloudId    site id, needed for Teamwork Graph calls (omit to skip them)
 * @param options.useLlm     use the LLM judge (default true)
 * @param options.asApp      call Jira as the app (Rovo actions) instead of as the user
 */
export async function analyzeRelease({ versionId, cloudId, useLlm = true, asApp = false }) {
  const started = Date.now();
  const { version, changes } = await loadChanges(versionId, asApp);
  const [allTickets, orgProducts, profiles, watch] = await Promise.all([
    listTicketsForMatching(), listOrgProducts(), listOrgProfiles(), getWatch(versionId),
  ]);
  // Once a release is live, tickets raised after it went live are about the release (possible
  // regressions, handled by the watcher), not problems it fixes. Only earlier tickets count here.
  const tickets = watch ? allTickets.filter((t) => Number(t.created_at) < watch.startsAt) : allTickets;
  const ticketByKey = Object.fromEntries(tickets.map((t) => [t.issue_key, t]));
  const keyAccounts = new Set(profiles.filter((p) => Number(p.key_account) === 1).map((p) => p.org_name));

  // Signal 2 for every change, in parallel (keeps us inside the time limit).
  const perChange = await Promise.all(
    changes.map(async (change) => ({ change, match: await matchChange(change, tickets, useLlm) }))
  );
  // Live status: Teamwork Graph calls one at a time (parallel calls were sometimes refused).
  // No deployment data but the release is marked released in Jira -> say so.
  for (const item of perChange) {
    item.deployed = cloudId && !asApp ? await deploymentStatus(item.change, cloudId) : 'unknown';
    if (!item.deployed.startsWith('deployed') && version.released) item.deployed = 'released in Jira';
  }

  // Build the per-customer picture.
  const customers = {};
  const customer = (org) => {
    if (!customers[org]) {
      customers[org] = { org, keyAccount: keyAccounts.has(org), waiting: [], behaviour: [], atRisk: [], signals: new Set() };
    }
    return customers[org];
  };

  const changeSummaries = [];
  for (const { change, match, deployed } of perChange) {
    // Signal 1: already-linked tickets.
    const linked = change.linkedKeys
      .map((key) => ticketByKey[key])
      .filter(Boolean)
      .map((t) => ({ ticket: t.issue_key, org: t.org_name, summary: t.summary }));
    for (const l of linked) {
      if (!l.org) continue;
      const c = customer(l.org);
      c.waiting.push({ change: change.key, ticket: l.ticket, via: 'linked', reason: l.summary });
      c.signals.add('linked');
    }

    // Signal 2: tickets found by meaning.
    const matched = match.matched.map((m) => ({
      ticket: m.ticketKey, org: m.ticket.org_name, summary: m.ticket.summary,
      confidence: Number(m.confidence.toFixed(2)), reason: m.reason,
    }));
    for (const m of matched) {
      if (!m.org) continue;
      const c = customer(m.org);
      c.waiting.push({ change: change.key, ticket: m.ticket, via: 'matched', confidence: m.confidence, reason: m.reason });
      c.signals.add('matched');
    }

    // Signal 3: customers using the product this change touches.
    const productOrgs = change.product
      ? orgProducts.filter((op) => op.product === change.product).map((op) => op.org_name)
      : [];
    for (const org of productOrgs) {
      const c = customer(org);
      if (change.type === 'behaviour') c.behaviour.push({ change: change.key, product: change.product, summary: change.summary });
      if (change.type === 'risky') c.atRisk.push({ change: change.key, product: change.product, summary: change.summary });
      c.signals.add('product');
    }

    changeSummaries.push({
      key: change.key, summary: change.summary, type: change.type, product: change.product,
      status: change.status, deployed, matchMethod: match.method,
      linked, matched, rejected: match.rejected || [], productOrgs,
    });
  }

  // Score and pick each customer's headline group (most urgent first).
  const result = Object.values(customers)
    .filter((c) => c.waiting.length || c.behaviour.length || c.atRisk.length)
    .map((c) => {
      const score =
        c.waiting.reduce((s, w) => s + (w.via === 'linked' ? 3 : 2 * (w.confidence || 0.5)), 0) +
        c.behaviour.length * 1 +
        c.atRisk.length * 2 +
        (c.keyAccount ? 2 : 0);
      const groups = [
        ...(c.atRisk.length ? ['at_risk'] : []),
        ...(c.behaviour.length ? ['behaviour'] : []),
        ...(c.waiting.length ? ['waiting'] : []),
      ];
      return { ...c, signals: [...c.signals], groups, group: groups[0], score: Number(score.toFixed(2)) };
    })
    .sort((a, b) => b.score - a.score);

  await saveReleaseImpact(version.id, result);

  const count = (g) => result.filter((c) => c.groups.includes(g)).length;
  const impact = {
    release: { id: version.id, name: version.name, releaseDate: version.releaseDate, released: version.released },
    totals: {
      customers: result.length, waiting: count('waiting'), behaviour: count('behaviour'),
      atRisk: count('at_risk'), keyAccounts: result.filter((c) => c.keyAccount).length,
      ticketsSearched: tickets.length,
    },
    customers: result,
    changes: changeSummaries,
    usedLlm: changeSummaries.some((c) => c.matchMethod === 'llm'),
    ms: Date.now() - started,
    generatedAt: new Date().toISOString(),
  };
  await saveImpactSnapshot(version.id, impact);
  return impact;
}
