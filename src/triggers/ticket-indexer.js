import { indexIssueByKey } from '../indexing/tickets';
import { checkTicketForRegression } from '../watch/regression';

/**
 * Runs whenever an issue is created or updated anywhere on the site.
 * Only customer tickets (service / customer-service spaces) are indexed; engineering issues are skipped.
 * This builds the searchable ticket history that the Matcher (signal 2) and the Watcher rely on.
 * If a release is being watched, the ticket is then checked for a possible regression.
 */
export async function ticketIndexer(event) {
  const issueKey = event?.issue?.key || event?.issue?.id;
  if (!issueKey) return;
  const indexed = await indexIssueByKey(issueKey);
  if (!indexed) return;
  console.log(`Ripple indexed ${issueKey}`);
  try {
    const result = await checkTicketForRegression(issueKey);
    if (result) console.log(`Ripple watch: ${JSON.stringify(result)}`);
  } catch (error) {
    console.error(`Regression check failed for ${issueKey}: ${error.message}`);
  }
}
