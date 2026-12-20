import Resolver from '@forge/resolver';
import { runCheck, CHECKS } from '../spikes/checks';
import { runSeedStep, TICKET_COUNT } from '../seed/seeder';
import { previewReset, resetDemo } from '../seed/reset';
import { listCustomers, saveCustomer } from '../customers/profiles';
import { getSetupState, queueDemoSetup } from '../setup/demo-setup';
import { adoptExistingDemoData, isDemoDataLoaded } from '../setup/adopt';
import { getTicket, recentTickets, listOrgProducts, tableCounts } from '../storage/db';
import { getIssue, getProjectVersions } from '../lib/atlassian/jira';
import { analyzeRelease } from '../impact/engine';
import { reindexSupportTickets } from '../indexing/tickets';
import { draftNotices } from '../notices/writer';
import { sendNotice, updateNoticeText } from '../notices/sender';
import { issueBriefing } from '../notices/issue-briefing';
import { listNotices, getWatch, listWatchHits, listAlerts, getImpactSnapshot, listClusters } from '../storage/db';
import { pageMode, supportHome } from '../notices/support-home';
import { withBugStatus } from '../watch/alert-status';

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

/**
 * Admin-only actions (seed data, reset, demo setup, customer settings, checks) live in Ripple Lab,
 * a jira:adminPage that only Jira admins can open. Every Ripple screen shares this one resolver,
 * so we also check WHICH screen is calling: anything else (issue panel, project page) is refused.
 */
const LAB_MODULE = 'ripple-lab';
const adminOnly = (fn) => safe(async (req) => {
  if (req.context?.moduleKey !== LAB_MODULE) throw new Error('This action is only available in Ripple Lab (Jira admins).');
  return fn(req);
});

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

resolver.define('listChecks', adminOnly(async () => ({
  checks: Object.entries(CHECKS).map(([name, c]) => ({ name, question: c.question })),
})));

resolver.define('runCheck', adminOnly(async ({ payload, context }) => ({
  result: await runCheck(payload.name, payload.input || {}, context),
})));

// While the automatic demo setup is busy it is seeding too; two seeders at once could create duplicates.
const SETUP_BUSY = ['queued', 'running', 'retrying'];

resolver.define('runSeedStep', adminOnly(async ({ payload }) => {
  const { status } = await getSetupState();
  if (SETUP_BUSY.includes(status)) {
    throw new Error(`Demo setup is ${status} and loads the demo data itself. Wait until it says Done (click Refresh), then try again.`);
  }
  // First step of "Load demo data": re-adopt demo issues already in Jira, so nothing is created twice.
  const adopted = payload.step === 'engineering' && !payload.from ? await adoptExistingDemoData() : [];
  const result = await runSeedStep(payload.step, payload);
  return { result: { ...result, log: [...adopted, ...result.log] }, ticketCount: TICKET_COUNT };
}));

resolver.define('getDataStatus', adminOnly(async () => ({
  demoLoaded: await isDemoDataLoaded(),
  counts: await tableCounts(),
  recent: await recentTickets(8),
  orgProducts: await listOrgProducts(),
})));

// ----- First-run demo setup -----

/** Progress of the automatic demo setup (shown in Ripple Lab and as a banner on the Ripple page). */
resolver.define('getSetupStatus', safe(async () => ({ setup: await getSetupState() })));

/** "Run demo setup" in Ripple Lab: for sites that installed Ripple before auto-setup, or to retry. */
resolver.define('startDemoSetup', adminOnly(async ({ context }) => ({
  ...(await queueDemoSetup({ leadAccountId: context.accountId, reason: 'manual', force: true })),
})));

resolver.define('listCustomers', adminOnly(async () => listCustomers()));
resolver.define('saveCustomer', adminOnly(async ({ payload }) => ({ customer: await saveCustomer(payload) })));

resolver.define('previewReset', adminOnly(async () => ({ plan: await previewReset() })));
resolver.define('resetDemo', adminOnly(async () => ({ result: await resetDemo() })));

resolver.define('reindexTickets', adminOnly(async ({ payload }) => ({
  result: await reindexSupportTickets(payload?.projectKey || 'SUP'),
})));

// ----- Release impact page (jira:projectPage) -----

/** Which face the Ripple page shows: engineering (release impact) or support (briefing home). */
resolver.define('getPageMode', safe(async ({ context }) => ({
  mode: await pageMode(context.extension.project.key),
  projectKey: context.extension.project.key,
})));

resolver.define('getSupportHome', safe(async () => supportHome()));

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

/** The last stored analysis for a release (null if it was never analysed). No AI calls. */
resolver.define('getLastImpact', safe(async ({ payload }) => ({
  impact: await getImpactSnapshot(payload.versionId),
})));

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
  const [watch, hits, alerts, clusters] = await Promise.all([
    getWatch(payload.releaseId), listWatchHits(payload.releaseId), listAlerts(payload.releaseId), listClusters(payload.releaseId),
  ]);
  return {
    watch, hits, now: Date.now(),
    // Fixed or still open: read from the bug itself, so it is right the moment engineering closes it.
    alerts: await withBugStatus(alerts.filter((a) => !a.alertKey.startsWith('pending-'))),
    clusters: clusters.filter((c) => c.issueKeys.length >= 2),
  };
}));

export const handler = resolver.getDefinitions();
