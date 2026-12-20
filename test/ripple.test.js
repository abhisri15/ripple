// End-to-end scenario on fake Jira + fake LLM: Find -> Tell -> Watch, with the real Ripple code.
import assert from 'node:assert/strict';
import { analyzeRelease } from '../src/impact/engine';
import { draftNotices } from '../src/notices/writer';
import { sendNotice, updateNoticeText } from '../src/notices/sender';
import { issueBriefing } from '../src/notices/issue-briefing';
import { onReleaseLive } from '../src/watch/release';
import { checkTicketForRegression } from '../src/watch/regression';
import { listCustomers, saveCustomer } from '../src/customers/profiles';
import { onEngineeringIssueUpdated } from '../src/watch/resolution';
import { pageMode, supportHome } from '../src/notices/support-home';
import { draftReleaseNotices, getCustomerTickets, getReleaseOverview } from '../src/rovo/actions';
import { getSetupState, queueDemoSetup, setupWorker } from '../src/setup/demo-setup';
import { onInstall } from '../src/triggers/lifecycle';
import { pushed } from './fakes/events';
import { seeder } from './fakes/seeder';
import { textToAdf } from '../src/lib/text';
import { calls, resolved, projects, existingDemoIssues, refusals, projectAttempts, commentFailures } from './fakes/jira';
import { ticketIndexer } from '../src/triggers/ticket-indexer';
import { withBugStatus } from '../src/watch/alert-status';
import { isDemoDataLoaded } from '../src/setup/adopt';
import { ENGINEERING, TICKETS } from '../src/seed/demo-data';
import { saveNotice, getNotice, getTicket, setSeedValue } from './fakes/db';
import { adoptExistingDemoData } from '../src/setup/adopt';
import { getSeedValue } from './fakes/db';
import { llm } from './fakes/llm';
import { version, RELEASE_ID } from './fakes/data';
import { addTicket, listAlerts, listNotices, resetDb } from './fakes/db';

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const byOrg = (impact) => Object.fromEntries(impact.customers.map((c) => [c.org, c]));

// ---------- Phase 1: Find ----------

test('impact groups match the demo story', async () => {
  const impact = await analyzeRelease({ versionId: RELEASE_ID, cloudId: 'cloud-1' });
  const c = byOrg(impact);
  assert.deepEqual(impact.totals, { customers: 4, waiting: 4, behaviour: 4, atRisk: 2, keyAccounts: 2, ticketsSearched: 8 });
  assert.deepEqual(c['Brightline Logistics'].groups, ['at_risk', 'behaviour', 'waiting']);
  assert.deepEqual(c['Kestrel Retail'].waiting.map((w) => w.ticket).sort(), ['SUP-3', 'SUP-8']);
  assert.equal(c['Harbor Health Clinics'].waiting[0].via, 'matched');
  assert.equal(c['Orchid Hotels'], undefined, 'Orchid uses nothing in v4.2');
  assert.equal(impact.customers[0].org, 'Brightline Logistics', 'key account with most signals ranks first');
});

test('live status says "released in Jira" when there is no deployment data', async () => {
  version.released = true;
  const impact = await analyzeRelease({ versionId: RELEASE_ID, cloudId: 'cloud-1' });
  version.released = false;
  assert.ok(impact.changes.every((ch) => ch.deployed === 'released in Jira'));
});

test('keyword fallback still finds the unlinked tickets when the LLM is down', async () => {
  llm.down = true;
  const impact = await analyzeRelease({ versionId: RELEASE_ID });
  llm.down = false;
  assert.equal(impact.usedLlm, false);
  assert.ok(impact.totals.customers >= 3);
});

test('customers editor changes who is affected', async () => {
  await saveCustomer({ name: 'Orchid Hotels', products: ['Overtime Module'], keyAccount: false });
  const { customers } = await listCustomers();
  assert.deepEqual(customers.find((x) => x.name === 'Orchid Hotels').products, ['Overtime Module']);
  const impact = await analyzeRelease({ versionId: RELEASE_ID });
  assert.ok(byOrg(impact)['Orchid Hotels'].groups.includes('behaviour'));
  await saveCustomer({ name: 'Orchid Hotels', products: ['Holiday Pay', 'Payslips'], keyAccount: false });
  await analyzeRelease({ versionId: RELEASE_ID });
});

// ---------- Phase 2: Tell ----------

test('one notice per affected customer plus a briefing; at-risk never reaches customers', async () => {
  const notices = await draftNotices({ versionId: RELEASE_ID });
  assert.equal(notices.filter((n) => n.kind === 'customer').length, 4);
  const briefing = notices.find((n) => n.kind === 'briefing');
  assert.equal(briefing.changes.length, 3);
  const kestrel = notices.find((n) => n.org === 'Kestrel Retail');
  assert.deepEqual(kestrel.tickets, ['SUP-3', 'SUP-8']);
  assert.ok(!kestrel.text.includes('PAY-'), 'no internal keys in customer text');
});

test('approve and send posts public replies once, and locks the notice', async () => {
  const id = (await listNotices(RELEASE_ID)).find((n) => n.org === 'Kestrel Retail').id;
  await updateNoticeText(id, { subject: 'Edited', text: 'Line 1\n\nLine 2' });
  const sent = await sendNotice(id, { accountId: 'me' });
  assert.equal(sent.status, 'sent');
  assert.deepEqual(calls.comments.map((c) => [c.key, c.opts.internal]), [['SUP-3', false], ['SUP-8', false]]);
  await sendNotice(id);
  assert.equal(calls.comments.length, 2, 'never sent twice');
  await assert.rejects(() => updateNoticeText(id, { subject: 'x', text: 'y' }), /already sent/);
  const redraft = await draftNotices({ versionId: RELEASE_ID });
  assert.equal(redraft.find((n) => n.id === id).status, 'sent', 're-draft keeps sent notices');
});

test('issue panel data for a ticket and for a change', async () => {
  const ticket = await issueBriefing('SUP-3');
  assert.equal(ticket.asTicket[0].change, 'PAY-1');
  assert.equal(ticket.asTicket[0].notice.status, 'sent');
  const change = await issueBriefing('PAY-1');
  assert.equal(change.asChange[0].org, 'Brightline Logistics', 'key accounts first');
});

// ---------- Phase 3: Watch ----------

test('release starts one watch and drafts it\'s-live notes for waiting customers', async () => {
  assert.equal((await onReleaseLive(RELEASE_ID)).started, false, 'not released yet');
  version.released = true;
  const first = await onReleaseLive(RELEASE_ID);
  assert.equal(first.started, true);
  assert.equal(first.liveNotices, 4);
  assert.equal((await onReleaseLive(RELEASE_ID)).reason, 'already watching');
});

test('regressions: key account alerts at once, unrelated ignored, later reports join, title grows', async () => {
  const now = Date.now();
  addTicket({ issue_key: 'SUP-9', org_name: 'Brightline Logistics', summary: 'Holiday hours lost on overnight shift since the update', body: 'Night shift after midnight loses holiday hours.', created_at: now });
  addTicket({ issue_key: 'SUP-10', org_name: 'Kestrel Retail', summary: 'Saturday night hours now counted on Sunday after update', body: 'Shift crossing midnight on the wrong day.', created_at: now });
  addTicket({ issue_key: 'SUP-11', org_name: 'Orchid Hotels', summary: 'Can we export payslips to CSV?', body: 'Finance wants a CSV export.', created_at: now });

  const a = await checkTicketForRegression('SUP-9');
  assert.ok(a.alertKey, 'a key account raises the alert on its first report');
  const [b, c] = await Promise.all([checkTicketForRegression('SUP-10'), checkTicketForRegression('SUP-11')]);
  assert.equal(b.alertKey, a.alertKey);
  assert.equal(c, null, 'CSV request is not a regression');
  assert.equal(await checkTicketForRegression('SUP-9'), null, 'each ticket is judged once');
  assert.equal(await checkTicketForRegression('SUP-3'), null, 'pre-release tickets are ignored');

  const bugs = calls.created.filter((f) => f.project.key === 'PAY');
  assert.equal(bugs.length, 1, 'exactly one regression bug');
  assert.match(bugs[0].summary, /1 customer affected/);
  assert.ok(calls.edits.some((e) => /2 customers affected/.test(e.body.fields?.summary || '')), 'title updated to 2 customers');
  const [alert] = await listAlerts(RELEASE_ID);
  assert.deepEqual(alert.orgs, ['Brightline Logistics', 'Kestrel Retail']);
  assert.ok((await issueBriefing('SUP-10')).watch.alertKey, 'panel shows the regression');
});

test('re-analysing a live release never counts its regressions as "waiting for a fix"', async () => {
  const impact = await analyzeRelease({ versionId: RELEASE_ID });
  const waitingTickets = impact.customers.flatMap((c) => c.waiting.map((w) => w.ticket));
  assert.ok(!waitingTickets.includes('SUP-9') && !waitingTickets.includes('SUP-10'));
  assert.equal(impact.totals.ticketsSearched, 8, 'only tickets from before the release went live');
});

test('regression bug is routed to the change owner, High priority for a key account', async () => {
  const [alert] = await listAlerts(RELEASE_ID);
  const routing = calls.edits.find((e) => e.key === alert.alertKey && e.body.fields?.assignee);
  assert.deepEqual(routing.body.fields, { assignee: { accountId: 'acc-shift-team' }, priority: { name: 'High' } });
});

test('emerging issue: look-alike tickets the release does not explain are grouped', async () => {
  const now = Date.now();
  addTicket({ issue_key: 'SUP-12', org_name: 'Harbor Health Clinics', summary: 'Payslip CSV export is missing columns', body: 'The monthly payslip CSV export no longer includes the cost centre and employee ID columns.', created_at: now });
  addTicket({ issue_key: 'SUP-13', org_name: 'Summit Staffing', summary: 'Cost centre column gone from payslip CSV export', body: 'Our payslip CSV export is missing the cost centre column this month.', created_at: now });
  // SUP-11 (Orchid, "export payslips to CSV", judged unrelated earlier) is the first look-alike.
  const first = await checkTicketForRegression('SUP-12');
  assert.ok(first.cluster, 'a second customer with the same problem forms an emerging issue');
  const second = await checkTicketForRegression('SUP-13');
  assert.equal(second.cluster, first.cluster, 'a third report joins the same group');
  const panel = await issueBriefing('SUP-12');
  assert.deepEqual(panel.cluster.issueKeys.sort(), ['SUP-11', 'SUP-12', 'SUP-13']);
  assert.equal((await issueBriefing('SUP-9')).cluster, null, 'regressions are not emerging issues');
  assert.ok(calls.comments.some((c) => c.key === 'SUP-12' && c.opts.internal && /similar/.test(JSON.stringify(c.body))));
});

test('closing the loop: resolving the regression bug drafts it\'s-fixed notes once', async () => {
  const [alert] = await listAlerts(RELEASE_ID);
  assert.equal(await onEngineeringIssueUpdated('PAY-1'), null, 'ordinary issues are ignored');
  assert.equal(await onEngineeringIssueUpdated(alert.alertKey), null, 'not resolved yet');
  resolved.add(alert.alertKey);
  const first = await onEngineeringIssueUpdated(alert.alertKey);
  assert.equal(first.drafted, 2);
  const fixed = (await listNotices(RELEASE_ID)).filter((n) => n.kind === 'fixed');
  assert.deepEqual(fixed.map((n) => n.org).sort(), ['Brightline Logistics', 'Kestrel Retail']);
  assert.equal((await onEngineeringIssueUpdated(alert.alertKey)).drafted, 0, 'never drafted twice');
  const kestrel = fixed.find((n) => n.org === 'Kestrel Retail');
  assert.ok(kestrel.tickets.includes('SUP-10'));
  assert.equal((await sendNotice(kestrel.id)).status, 'sent', 'it\'s-fixed notes go through the same approve and send');
});

test('support home: service spaces get the briefing view with alerts and emerging issues', async () => {
  assert.equal(await pageMode('SUP'), 'support');
  assert.equal(await pageMode('PAY'), 'engineering');
  const { releases } = await supportHome();
  const r = releases[0];
  assert.equal(r.name, 'v4.2');
  assert.ok(r.watch.active);
  assert.equal(r.alerts.length, 1);
  assert.equal(r.clusters.length, 1);
  assert.equal(r.briefing.changes.length, 3);
  assert.deepEqual(r.notices.customer, { total: 4, sent: 1 });
});

test('Rovo: draft notices action and customer release history', async () => {
  const drafted = await draftReleaseNotices({ release: 'v4.2' });
  assert.match(drafted.message, /Nothing was sent/);
  assert.ok(drafted.notices.length >= 4);
  const kestrel = await getCustomerTickets({ customer: 'Kestrel' });
  assert.equal(kestrel.releases[0].release, 'v4.2');
  assert.ok(kestrel.releases[0].notices.some((n) => n.startsWith('customer: sent')));
});

test('Rovo reuses a fresh analysis instead of calling the AI again', async () => {
  await analyzeRelease({ versionId: RELEASE_ID });
  const before = llm.calls;
  const overview = await getReleaseOverview({ release: 'v4.2' });
  assert.equal(llm.calls, before, 'no new LLM calls within 15 minutes');
  assert.equal(overview.customers.length, 4);
  assert.match(overview.afterRelease.regressionAlerts[0], /RESOLVED/);
});

test('text to ADF keeps paragraphs and line breaks', () => {
  const doc = textToAdf('a\nb\n\nc');
  assert.equal(doc.content.length, 2);
  assert.equal(doc.content[0].content[1].type, 'hardBreak');
});

// ---------- First-run demo setup ----------

test('demo setup: install queues one job; the job creates PAY + SUP, seeds and indexes (analysis and drafts wait for a click)', async () => {
  resetDb();
  await onInstall({ installerAccountId: 'acc-installer' });
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].queue, 'ripple-demo-setup');
  assert.equal((await getSetupState()).status, 'queued');

  const sentBefore = calls.comments.length;
  await setupWorker({ body: pushed[0].body });
  const state = await getSetupState();
  assert.equal(state.status, 'done');
  assert.deepEqual(state.completed, ['projects', 'seed', 'index']);
  const made = calls.created.filter((c) => c.kind === 'project');
  assert.deepEqual(made.map((p) => [p.key, p.projectTypeKey, p.projectTemplateKey, p.leadAccountId]), [
    ['PAY', 'software', 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic', 'acc-installer'],
    ['SUP', 'customer_service', 'com.atlassian.jcs:customer-service-management', 'acc-installer'],
  ]);
  assert.equal((await listNotices(RELEASE_ID)).length, 0, 'no notices drafted until someone clicks Draft notices with AI');
  assert.equal(calls.comments.length, sentBefore, 'no replies posted to customers');
});

test('demo setup: never runs again once done (upgrades, repeated clicks)', async () => {
  const before = { ...seeder.runs };
  const again = await queueDemoSetup({ leadAccountId: 'x', reason: 'manual', force: true });
  assert.equal(again.queued, false);
  await setupWorker({ body: {} });
  assert.deepEqual(seeder.runs, before);
});

test('demo setup: refuses a PAY/SUP key that belongs to a different project, without touching it', async () => {
  resetDb();
  delete projects.SUP;
  projects.PAY = { name: 'Payments Team', projectTypeKey: 'software' };
  const createdBefore = calls.created.length;
  await queueDemoSetup({ leadAccountId: 'acc-1', reason: 'manual' });
  const result = await setupWorker({ body: {} });
  const state = await getSetupState();
  assert.equal(result, undefined, 'a permanent problem is not retried');
  assert.equal(state.status, 'failed');
  assert.match(state.error, /PAY is already used by "Payments Team"/);
  assert.equal(calls.created.length, createdBefore, 'nothing created or changed');
});

test('demo setup: reuses existing demo spaces and resumes after a transient failure', async () => {
  resetDb();
  projects.PAY = { name: 'Payroll Engine', projectTypeKey: 'software' };
  projects.SUP = { name: 'Acme Support', projectTypeKey: 'customer_service' };
  const createdBefore = calls.created.length;
  seeder.runs = {};
  seeder.failOnce = 'customers';
  await queueDemoSetup({ leadAccountId: 'acc-1', reason: 'manual' });
  const retry = await setupWorker({ body: {} });
  assert.ok(retry && retry.retryOptions.retryAfter >= 60, 'a transient failure asks Forge to retry');
  assert.equal((await getSetupState()).status, 'retrying');
  await setupWorker({ body: {}, retryContext: { retryCount: 1 } });
  assert.equal((await getSetupState()).status, 'done');
  assert.equal(calls.created.length, createdBefore, 'existing demo spaces reused, not recreated');
  assert.equal(seeder.runs.engineering, 2, 'the seed step re-ran from its start (seeder steps are idempotent)');
  assert.equal(seeder.runs.customers, 1);
});

test('demo setup: after a reinstall, demo issues already in Jira are re-adopted (no duplicates)', async () => {
  resetDb();
  existingDemoIssues.push(
    { key: 'PAY-1', fields: { summary: ENGINEERING[0].summary, issuelinks: [] } },
    { key: 'SUP-1', fields: { summary: TICKETS[0].summary, issuelinks: [{ outwardIssue: { key: 'PAY-1' } }] } },
  );
  const log = await adoptExistingDemoData();
  assert.match(log[0], /Found 2 existing demo items/);
  assert.equal(await getSeedValue('pay:night-ot'), 'PAY-1');
  assert.equal(await getSeedValue('sup:t1'), 'SUP-1');
  assert.equal(await getSeedValue('link:t1:night-ot'), 'yes', 'existing link is not created again');
  assert.equal(await getSeedValue('version:v4.2'), '10100');
  existingDemoIssues.splice(0);
});

test('demo setup: a site without Customer Service Management gets SUP as a Jira Service Management space', async () => {
  resetDb();
  delete projects.PAY; delete projects.SUP;
  refusals.push({ when: (spec) => spec.projectTypeKey === 'customer_service', message: '{"errors":{"projectTypeKey":"You do not have a license for this project type."}}' });
  await queueDemoSetup({ leadAccountId: 'acc-1', reason: 'manual' });
  await setupWorker({ body: {} });
  const state = await getSetupState();
  refusals.splice(0);
  assert.equal(state.status, 'done');
  assert.equal(projects.SUP.projectTypeKey, 'service_desk');
  assert.ok(state.log.some((l) => /SUP "Acme Support" as a Jira Service Management space/.test(l)));
});

test('demo setup: a key still held by a deleted project (Jira trash) stops with a clear hint, no fallback', async () => {
  resetDb();
  delete projects.PAY; delete projects.SUP;
  refusals.push({ when: (spec) => spec.key === 'SUP', message: '{"errors":{"projectKey":"Project \'Acme Support\' uses this project key."}}' });
  projectAttempts.splice(0);
  await queueDemoSetup({ leadAccountId: 'acc-1', reason: 'manual' });
  const result = await setupWorker({ body: {} });
  const state = await getSetupState();
  refusals.splice(0);
  assert.equal(result, undefined, 'not retried');
  assert.equal(state.status, 'failed');
  assert.match(state.error, /key is taken.*trash/);
  assert.deepEqual(projectAttempts, ['PAY:software', 'SUP:customer_service'], 'a key clash is not retried with another template');
});

test('approve and send: a deleted ticket is skipped, and a half-finished send never posts twice', async () => {
  await saveNotice({ id: 'n-dup', releaseId: RELEASE_ID, org: 'Brightline Logistics', kind: 'customer', status: 'draft',
    content: { subject: 'v4.2', text: 'Hello', tickets: ['SUP-1', 'SUP-17', 'SUP-9', 'SUP-4'] } });
  commentFailures['SUP-17'] = 404; // deleted after the analysis
  commentFailures['SUP-4'] = 500;  // a Jira hiccup
  const before = calls.comments.length;
  await assert.rejects(() => sendNotice('n-dup'), /HTTP 500/);
  let notice = await getNotice('n-dup');
  assert.equal(notice.status, 'draft');
  assert.deepEqual(notice.sentTo, ['SUP-1', 'SUP-9'], 'progress is kept');
  delete commentFailures['SUP-4'];
  notice = await sendNotice('n-dup');
  delete commentFailures['SUP-17'];
  assert.equal(notice.status, 'sent');
  assert.deepEqual(notice.sentTo, ['SUP-1', 'SUP-9', 'SUP-4']);
  assert.deepEqual(notice.skipped, ['SUP-17']);
  assert.deepEqual(calls.comments.slice(before).map((c) => c.key), ['SUP-1', 'SUP-9', 'SUP-4'], 'exactly one reply per ticket');
});

test('a ticket deleted in Jira leaves Ripple\'s index', async () => {
  addTicket({ issue_key: 'SUP-99', project_key: 'SUP', org_name: 'Brightline Logistics', summary: 'x', body: 'y', labels: '', created_at: 1 });
  await ticketIndexer({ eventType: 'avi:jira:deleted:issue', issue: { key: 'SUP-99' } });
  assert.equal(await getTicket('SUP-99'), null);
});

test('Ripple Lab knows when the demo data is loaded (Load demo data switches off)', async () => {
  resetDb();
  projects.PAY = { name: 'Payroll Engine', projectTypeKey: 'software' };
  projects.SUP = { name: 'Acme Support', projectTypeKey: 'customer_service' };
  assert.equal(await isDemoDataLoaded(), false);
  await setSeedValue('version:v4.2', '10100');
  for (const item of ENGINEERING) await setSeedValue(`pay:${item.id}`, 'PAY-x');
  for (const t of TICKETS) await setSeedValue(`sup:${t.id}`, 'SUP-x');
  assert.equal(await isDemoDataLoaded(), true);
  delete projects.SUP;
  assert.equal(await isDemoDataLoaded(), false, 'a deleted demo space means the data is gone');
});

test('regression watch shows the bug\'s live status from Jira: open, then fixed', async () => {
  const [open] = await withBugStatus([{ alertKey: 'PAY-555', tickets: ['SUP-9'], orgs: ['Brightline Logistics'] }]);
  assert.equal(open.fixed, false);
  resolved.add('PAY-555');
  const [fixed] = await withBugStatus([{ alertKey: 'PAY-555', tickets: ['SUP-9'], orgs: ['Brightline Logistics'] }]);
  assert.equal(fixed.fixed, true, 'closing the bug in Jira is enough; nothing in Ripple has to be updated');
});

// ---------- run ----------

resetDb();
let failed = 0;
for (const { name, fn } of tests) {
  try {
    await fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  FAIL ${name}\n       ${error.message}`);
  }
}
console.log(`\n${tests.length - failed}/${tests.length} passed`);
process.exitCode = failed ? 1 : 0;
