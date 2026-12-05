import Resolver from '@forge/resolver';
import { runCheck, CHECKS } from '../spikes/checks';
import { runSeedStep, TICKET_COUNT } from '../seed/seeder';
import { getTicket, recentTickets, listOrgProducts, tableCounts } from '../storage/db';
import { getIssue } from '../lib/atlassian/jira';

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
  return { issueKey, links, indexed: Boolean(indexed), orgName: indexed ? indexed.org_name : null };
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

export const handler = resolver.getDefinitions();
