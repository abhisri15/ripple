import { indexIssueByKey } from '../indexing/tickets';

/**
 * Runs whenever an issue is created or updated anywhere on the site.
 * Only customer tickets (service / customer-service spaces) are indexed; engineering issues are skipped.
 * This builds the searchable ticket history that the Matcher (signal 2) and the Watcher rely on.
 */
export async function ticketIndexer(event) {
  const issueKey = event?.issue?.key || event?.issue?.id;
  if (!issueKey) return;
  const indexed = await indexIssueByKey(issueKey);
  if (indexed) console.log(`Ripple indexed ${issueKey}`);
}
