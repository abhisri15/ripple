import { tableCounts } from '../storage/db';
import { llmHello } from './llm-check';
import { getReleaseOverview } from '../rovo/actions';
import { getIssue } from '../lib/atlassian/jira';
import { discoverCustomerFields, tryCsmApi } from '../lib/atlassian/csm';
import {
  twgEcho, twgAssignedWorkItems, twgWorkItemDeployments, workItemAri,
} from '../lib/atlassian/twg';

/**
 * Day-1 feasibility checks ("spikes"). Each one answers a single yes/no question
 * the Ripple design depends on, and returns raw evidence so we can see why.
 */
export const CHECKS = {
  sql: {
    question: 'Can Ripple create and query its Forge SQL tables?',
    run: async () => ({ tables: await tableCounts() }),
  },
  twgEcho: {
    question: 'Can Ripple reach the Teamwork Graph at all?',
    run: async () => twgEcho(),
  },
  twgWorkItems: {
    question: 'Can Ripple read Jira work items from the Teamwork Graph? (assign yourself an issue first)',
    run: async (input, context) => twgAssignedWorkItems(context.accountId, context.cloudId),
  },
  twgDeployments: {
    question: 'Can Ripple see deployments linked to an engineering issue? (signal for "live", not just "Done"; load demo data first)',
    run: async (input, context) => {
      const issue = await getIssue(input.issueKey || 'PAY-1');
      const ari = workItemAri(context.cloudId, issue.id);
      const response = await twgWorkItemDeployments(ari, context.cloudId);
      return { issueKey: issue.key, ari, ...response };
    },
  },
  customerFields: {
    question: 'Where does CSM store organization / entitlement on a ticket? (signal 3)',
    run: async (input) => discoverCustomerFields(input.issueKey || 'SUP-1'),
  },
  llm: {
    question: 'Can Ripple call a Forge-hosted LLM? (needed for the Matcher and notice drafts)',
    run: async () => llmHello(),
  },
  rovoAction: {
    question: 'Does the Ripple agent\'s "Get release overview" action return the right customers for v4.2? (runs the full impact engine, no Rovo needed)',
    run: async () => getReleaseOverview({ release: 'v4.2' }),
  },
  csmApi: {
    question: 'Can Ripple call the Customer Service Management API directly? (optional: a "fail" is fine, customerFields covers signal 3)',
    run: async (input, context) => tryCsmApi(context.cloudId),
  },
};

/** Run one check and always return a uniform result the UI can display. */
export async function runCheck(name, input = {}, context = {}) {
  const check = CHECKS[name];
  if (!check) return { name, ok: false, error: `Unknown check ${name}` };
  const started = Date.now();
  try {
    const evidence = await check.run(input, context);
    // GraphQL reports failures inside a 200 response, so treat `errors` as a failure.
    const graphErrors = evidence && evidence.errors;
    return { name, question: check.question, ok: !graphErrors, ms: Date.now() - started, evidence };
  } catch (error) {
    return { name, question: check.question, ok: false, ms: Date.now() - started, error: String(error.message || error) };
  }
}
