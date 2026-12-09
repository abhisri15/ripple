import { addComment, createIssue, editIssue, getProject, linkIssues } from '../lib/atlassian/jira';
import { loadChanges } from '../impact/engine';
import { shortlist } from '../impact/text-match';
import { askJson } from '../lib/llm';
import { textToAdf } from '../lib/text';
import { clusterUnexplained } from './clusters';
import {
  activeWatches, claimAlert, getAlert, getReleaseImpact, getTicket, getWatchHit, listOrgProducts, listOrgProfiles,
  listWatchHits, saveAlert, saveWatchHit, setAlertKey, dropAlertClaim,
} from '../storage/db';

/**
 * Phase 3, part 2: the regression watcher.
 * During a release's watch window, every NEW customer ticket is checked:
 * "is this probably caused by one of the changes we just shipped?"
 * One report is a note for the agent. Two customers (or one key account) with the same
 * suspected cause is a pattern: Ripple opens a "Possible regression" bug for engineering.
 */

const CONFIDENCE = 0.6;
const DATE = (ms) => new Date(ms).toISOString().slice(0, 10);

function regressionPrompt(ticket, products, changes) {
  return [
    'A payroll software release has just gone live. A NEW support ticket arrived after the release.',
    'Decide whether the problem is likely CAUSED by one of the changes below (a regression or side effect),',
    'not merely about the same topic. If none fits, say related=false and change=null.',
    '',
    'CHANGES IN THE RELEASE:',
    changes.map((c) => `- ${c.key} [${c.type}, ${c.product || 'no product'}]: ${c.summary}. ${String(c.description || '').slice(0, 300)}`).join('\n'),
    '',
    `NEW TICKET ${ticket.issue_key} from ${ticket.org_name} (uses: ${products.join(', ') || 'unknown'}):`,
    `${ticket.summary}. ${String(ticket.body || '').slice(0, 600)}`,
    '',
    'Reply with JSON only: {"change":"PAY-3","related":true,"confidence":0.8,"reason":"max 20 words"}',
  ].join('\n');
}

/** Ask the LLM which change (if any) caused this ticket. Keyword pre-filter avoids pointless LLM calls. */
async function judgeTicket(ticket, changes) {
  const candidates = changes.filter((c) => shortlist({ text: `${c.summary}. ${c.description}` }, [ticket], 1).length > 0);
  if (candidates.length === 0) return { change: null, related: false, confidence: 0, reason: 'No overlap with any change in the release' };
  const products = (await listOrgProducts()).filter((p) => p.org_name === ticket.org_name).map((p) => p.product);
  try {
    const verdict = await askJson(regressionPrompt(ticket, products, candidates));
    const change = candidates.find((c) => c.key === verdict.change) || null;
    return {
      change: change ? change.key : null,
      related: Boolean(verdict.related && change),
      confidence: Math.max(0, Math.min(1, Number(verdict.confidence) || 0)),
      reason: String(verdict.reason || '').slice(0, 300),
    };
  } catch (error) {
    console.warn(`Regression judge failed for ${ticket.issue_key}: ${error.message}`);
    return { change: null, related: false, confidence: 0, reason: 'AI unavailable, not checked' };
  }
}

const note = (key, text) => addComment(key, textToAdf(text), { internal: true, asApp: true });
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const alertSummary = (change, watch, orgs) =>
  `Possible regression from ${change.key} after ${watch.releaseName}: ${plural(orgs.length, 'customer')} affected`.slice(0, 250);

/** Open or grow the regression alert for one suspected change. */
async function raiseAlert(watch, change, hits, keyAccount = false) {
  const id = `${watch.releaseId}:${change.key}`.slice(0, 64);
  const tickets = hits.map((h) => h.issueKey);
  const orgs = [...new Set(hits.map((h) => h.org))];
  const lines = hits.map((h) => `- ${h.issueKey} (${h.org}): ${h.reason}`).join('\n');
  const existing = await getAlert(id);
  if (existing && existing.alertKey.startsWith('pending-')) return null; // another run is creating it

  if (!existing) {
    const token = `pending-${Math.random().toString(36).slice(2, 12)}`;
    const claim = await claimAlert({ id, releaseId: watch.releaseId, change: change.key, token, tickets, orgs });
    if (claim.alertKey !== token) return null; // lost the race: the other run raises the alert
    try {
      return await createAlertBug(id, watch, change, hits, orgs, lines, keyAccount);
    } catch (error) {
      await dropAlertClaim(id);
      throw error;
    }
  }

  // Alert already open: add only the new reports.
  for (const h of hits.filter((x) => !existing.tickets.includes(x.issueKey))) {
    await linkIssues(h.issueKey, existing.alertKey, 'Relates', { asApp: true });
    await note(existing.alertKey, `Ripple: another report, ${h.issueKey} from ${h.org}: ${h.reason}`);
    await note(h.issueKey, `Ripple: this matches open regression ${existing.alertKey} (likely ${change.key} in ${watch.releaseName}).`);
  }
  // Keep the bug's title in step with how many customers are now reporting it.
  if (orgs.length !== existing.orgs.length) {
    await editIssue(existing.alertKey, { fields: { summary: alertSummary(change, watch, orgs) } }, { asApp: true });
  }
  await saveAlert({ ...existing, tickets, orgs });
  return existing.alertKey;
}

/** Create the "Possible regression" bug in the engineering space and link everything to it. */
async function createAlertBug(id, watch, change, hits, orgs, lines, keyAccount) {
  const projectKey = change.key.split('-')[0];
  const project = await getProject(projectKey, { asApp: true });
  const type = project.issueTypes.find((t) => t.name === 'Bug') || project.issueTypes.find((t) => !t.subtask);
  const bug = await createIssue({
    project: { key: projectKey },
    issuetype: { id: type.id },
    summary: alertSummary(change, watch, orgs),
    description: textToAdf(
      `Ripple found ${plural(hits.length, 'new customer ticket')} since ${watch.releaseName} went live on ${DATE(watch.startsAt)}. ` +
      `The likely cause is ${change.key} (${change.summary}).\n\n${lines}\n\nCustomers: ${orgs.join(', ')}`
    ),
    labels: ['ripple-regression'],
  }, { asApp: true });
  // Route it: the person who owns the change, and High priority when a key account is hit.
  // Best effort, because not every space allows setting these.
  const routing = {
    ...(change.assigneeId ? { assignee: { accountId: change.assigneeId } } : {}),
    ...(keyAccount ? { priority: { name: 'High' } } : {}),
  };
  if (Object.keys(routing).length > 0) {
    const res = await editIssue(bug.key, { fields: routing }, { asApp: true });
    if (!res.ok) console.warn(`Could not set owner/priority on ${bug.key} (HTTP ${res.status})`);
  }
  await linkIssues(bug.key, change.key, 'Relates', { asApp: true });
  for (const h of hits) {
    await linkIssues(h.issueKey, bug.key, 'Relates', { asApp: true });
    await note(h.issueKey, `Ripple: engineering has been alerted in ${bug.key}. ${orgs.length === 1 ? 'A key account reports' : `${orgs.length} customers report`} a similar problem since ${watch.releaseName} (likely ${change.key}).`);
  }
  await setAlertKey(id, bug.key);
  console.log(`Ripple raised ${bug.key} for ${change.key}`);
  return bug.key;
}

/**
 * Check one customer ticket against every release currently being watched.
 * Called by the ticket trigger right after the ticket is indexed. Each ticket is judged once.
 */
export async function checkTicketForRegression(issueKey) {
  const ticket = await getTicket(issueKey);
  if (!ticket || !ticket.org_name) return null; // wait until we know the customer
  if (await getWatchHit(issueKey)) return null; // already judged

  const watches = (await activeWatches()).filter((w) => Number(ticket.created_at) >= w.startsAt);
  for (const watch of watches) {
    // Tickets this release was already expected to fix are not regressions.
    const impact = await getReleaseImpact(watch.releaseId);
    if (impact.some((c) => c.waiting.some((w) => w.ticket === issueKey))) continue;

    const { changes } = await loadChanges(watch.releaseId, true);
    const verdict = await judgeTicket(ticket, changes);
    await saveWatchHit({ issueKey, releaseId: watch.releaseId, org: ticket.org_name, ...verdict });
    if (!verdict.related || verdict.confidence < CONFIDENCE) {
      // Not caused by the release, but maybe the same new problem other customers report.
      const cluster = await clusterUnexplained(watch, ticket);
      if (cluster) return { issueKey, ...verdict, cluster: cluster.id };
      continue;
    }

    const change = changes.find((c) => c.key === verdict.change);
    const hits = (await listWatchHits(watch.releaseId))
      .filter((h) => h.related && h.confidence >= CONFIDENCE && h.change === change.key);
    const keyAccounts = new Set((await listOrgProfiles()).filter((p) => Number(p.key_account) === 1).map((p) => p.org_name));
    const orgs = new Set(hits.map((h) => h.org));
    const isPattern = orgs.size >= 2 || hits.some((h) => keyAccounts.has(h.org));

    if (isPattern) {
      const alertKey = await raiseAlert(watch, change, hits, hits.some((h) => keyAccounts.has(h.org)));
      return { issueKey, ...verdict, alertKey };
    }
    await note(issueKey, `Ripple: this may be caused by ${change.key} (${change.summary}), shipped in ${watch.releaseName} on ${DATE(watch.startsAt)}. ${verdict.reason} Watching for similar reports.`);
    return { issueKey, ...verdict };
  }
  return null;
}
