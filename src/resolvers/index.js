import Resolver from '@forge/resolver';
import { runCheck, CHECKS } from '../spikes/checks';
import { runSeedStep, TICKET_COUNT } from '../seed/seeder';
import { getTicket, recentTickets, listOrgProducts, tableCounts } from '../storage/db';
import { getIssue, getProjectVersions } from '../lib/atlassian/jira';
import { analyzeRelease } from '../impact/engine';
import { reindexSupportTickets } from '../indexing/tickets';
import { draftNotices } from '../notices/writer';
import { sendNotice, updateNoticeText } from '../notices/sender';
import { issueBriefing } from '../notices/issue-briefing';
import { listNotices, getWatch, listWatchHits, listAlerts } from '../storage/db';

const resolver = new Resolver();

/** Run a function and turn any error into { ok:false, error } so the UI never hangs. */
const safe = (fn) => async (req) => {
  try {
    return { ok: true, ...(await fn(req)) };
  } catch (error) {
    console.error(error);
    return { ok: false, error: String(error.message || error) };
  }
};

// ----- Issue panel -----

resolver.define('getPanelInfo', safe(async ({ context }) => {
  const issueKey = context.extension.issue.key;
  const issue = await getIssue(issueKey);
  const links = (issue.fields.issuelinks || []).map((l) => {
    const other = l.outwardIssue || l.inwardIssue;
    return { key: other.key, summary: other.fields.summary, type: l.type.name };
  });
  const indexed = await getTicket(issueKey);
  const ripple = await issueBriefing(issueKey);
  return { issueKey, links, indexed: Boolean(indexed), orgName: indexed ? indexed.org_name : null, ...ripple };
}));

// ----- Ripple Lab (admin page) -----

resolver.define('listChecks', safe(async () => ({
  checks: Object.entries(CHECKS).map(([name, c]) => ({ name, question: c.question })),
})));

resolver.define('runCheck', safe(async ({ payload, context }) => ({
  result: await runCheck(payload.name, payload.input || {}, context),
})));

resolver.define('runSeedStep', safe(async ({ payload }) => ({
  result: await runSeedStep(payload.step, payload),
  ticketCount: TICKET_COUNT,
})));

resolver.define('getDataStatus', safe(async () => ({
  counts: await tableCounts(),
  recent: await recentTickets(8),
  orgProducts: await listOrgProducts(),
})));

resolver.define('reindexTickets', safe(async ({ payload }) => ({
  result: await reindexSupportTickets(payload?.projectKey || 'SUP'),
})));

// ----- Release impact page (jira:projectPage) -----

/** Releases of the current project, unreleased first (those are the ones about to ship). */
resolver.define('listReleases', safe(async ({ context }) => {
  const projectKey = context.extension.project.key;
  const versions = await getProjectVersions(projectKey);
  const releases = versions
    .filter((v) => !v.archived)
    .sort((a, b) => Number(a.released) - Number(b.released) || String(a.releaseDate || '').localeCompare(String(b.releaseDate || '')))
    .map((v) => ({ id: v.id, name: v.name, released: v.released, releaseDate: v.releaseDate || null }));
  return { projectKey, releases };
}));

/** Run the full impact analysis for one release (signals 1-3, LLM matcher, TWG deployment status). */
resolver.define('analyzeRelease', safe(async ({ payload, context }) => ({
  impact: await analyzeRelease({ versionId: payload.versionId, cloudId: context.cloudId }),
})));

// ----- Notices (Phase 2): draft -> edit -> approve & send -----

resolver.define('listNotices', safe(async ({ payload }) => ({
  notices: await listNotices(payload.releaseId),
})));

/** LLM drafts a notice per affected customer plus a support briefing, from the stored analysis. */
resolver.define('draftNotices', safe(async ({ payload }) => ({
  notices: await draftNotices({ versionId: payload.releaseId }),
})));

resolver.define('updateNotice', safe(async ({ payload }) => ({
  notice: await updateNoticeText(payload.id, { subject: payload.subject, text: payload.text }),
})));

/** A human clicked "Approve & send": post it to the customer's tickets. */
resolver.define('sendNotice', safe(async ({ payload, context }) => ({
  notice: await sendNotice(payload.id, { accountId: context.accountId }),
})));

// ----- After release (Phase 3): watch window, checked tickets, regression alerts -----

resolver.define('getWatchStatus', safe(async ({ payload }) => {
  const [watch, hits, alerts] = await Promise.all([
    getWatch(payload.releaseId), listWatchHits(payload.releaseId), listAlerts(payload.releaseId),
  ]);
  return { watch, hits, alerts: alerts.filter((a) => !a.alertKey.startsWith('pending-')), now: Date.now() };
}));

export const handler = resolver.getDefinitions();
