import { searchIssues } from '../lib/atlassian/jira';
import { query } from '../storage/db';

/**
 * Rovo actions: tools the Ripple agent (or any other Rovo agent) can call.
 * Rovo passes the inputs defined in manifest.yml inside `payload`.
 * Whatever we return (string or JSON) is turned into a natural-language answer by Rovo.
 */

/**
 * "Which customers are affected by release v4.2?"
 * Signal 1 only for now: engineering issues in the release -> linked support tickets -> customers.
 * The full impact engine (signals 2 and 3) replaces this next week.
 */
export async function getReleaseOverview(payload) {
  const release = String(payload?.release || '').trim();
  if (!release) return { error: 'Please tell me which release, e.g. "v4.2".' };

  // Read as the app so the action works the same for every user who asks.
  const issues = await searchIssues(`fixVersion = "${release.replace(/"/g, '')}" ORDER BY key ASC`, {
    fields: ['summary', 'issuelinks', 'labels', 'status'],
    maxResults: 50,
    asApp: true,
  });
  if (issues.length === 0) return { release, message: `No engineering issues found in release ${release}.` };

  const changes = [];
  for (const issue of issues) {
    const linkedKeys = (issue.fields.issuelinks || [])
      .map((l) => (l.outwardIssue || l.inwardIssue || {}).key)
      .filter(Boolean);
    let customers = [];
    if (linkedKeys.length > 0) {
      const placeholders = linkedKeys.map(() => '?').join(', ');
      const rows = await query(
        `SELECT issue_key, org_name, summary FROM ticket_index WHERE issue_key IN (${placeholders})`,
        ...linkedKeys
      );
      customers = rows.map((r) => ({ ticket: r.issue_key, customer: r.org_name, report: r.summary }));
    }
    changes.push({
      key: issue.key,
      summary: issue.fields.summary,
      status: issue.fields.status?.name,
      changeType: (issue.fields.labels || []).find((l) => l.startsWith('change-'))?.slice(7) || 'unknown',
      linkedCustomerTickets: customers,
    });
  }

  const affected = [...new Set(changes.flatMap((c) => c.linkedCustomerTickets.map((t) => t.customer)).filter(Boolean))];
  return {
    release,
    affectedCustomersFromLinkedTickets: affected,
    changes,
    note: 'Based on tickets already linked to these issues. Ripple will also find unlinked tickets by meaning (coming soon).',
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
  return {
    customer,
    productsUsed: products.map((p) => p.product),
    tickets: rows.map((r) => ({ key: r.issue_key, summary: r.summary, details: (r.body || '').slice(0, 300) })),
  };
}
