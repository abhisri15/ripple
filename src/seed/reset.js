import { deleteIssue, getVersion, updateVersion } from '../lib/atlassian/jira';
import { query } from '../storage/db';
import { RELEASE } from './demo-data';

/**
 * "Reset demo" in Ripple Lab: put the demo back to "before the release" so the video can be recorded again.
 *   - un-release v4.2 in Jira
 *   - delete the work items Ripple itself created during the demo (simulated post-release tickets,
 *     regression bugs) so they don't leak into the next analysis
 *   - clear Ripple's computed state: impact, notices, watch window, regression checks and alerts
 * The 8 original tickets, PAY-1..5 and the organizations are kept.
 */

const DERIVED_TABLES = [
  'release_impact', 'impact_snapshot', 'notice_draft', 'watch_window', 'watch_hit', 'regression_alert', 'ticket_cluster',
];

/** What a reset would do, so the UI can ask "are you sure?" with the exact list. */
export async function previewReset() {
  const seededTickets = await query(`SELECT value FROM seed_registry WHERE seed_key LIKE 'after:%'`);
  const alerts = await query(`SELECT alert_key FROM regression_alert WHERE alert_key NOT LIKE 'pending-%'`);
  const versionRow = await query(`SELECT value FROM seed_registry WHERE seed_key = ?`, `version:${RELEASE.name}`);
  return {
    release: RELEASE.name,
    versionId: versionRow[0]?.value || null,
    deleteIssues: [...seededTickets.map((r) => r.value), ...alerts.map((r) => r.alert_key)],
    clearTables: DERIVED_TABLES,
  };
}

export async function resetDemo() {
  const plan = await previewReset();
  const log = [];

  if (plan.versionId) {
    const version = await getVersion(plan.versionId);
    if (version.released) {
      await updateVersion(plan.versionId, { released: false });
      log.push(`Un-released ${plan.release}`);
    } else {
      log.push(`${plan.release} was not released`);
    }
  }

  for (const key of plan.deleteIssues) {
    const res = await deleteIssue(key);
    log.push(res.ok || res.status === 404 ? `Deleted ${key}` : `Could not delete ${key} (HTTP ${res.status})`);
    await query(`DELETE FROM ticket_index WHERE issue_key = ?`, key);
  }

  for (const table of DERIVED_TABLES) await query(`DELETE FROM ${table}`);
  await query(`DELETE FROM seed_registry WHERE seed_key LIKE 'after:%'`);
  log.push(`Cleared ${DERIVED_TABLES.join(', ')}`);
  log.push('Public replies already posted on SUP tickets stay in their history.');
  return { done: true, log };
}
