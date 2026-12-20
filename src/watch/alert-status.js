import { getIssue } from '../lib/atlassian/jira';

/**
 * Add each regression bug's live Jira status to Ripple's alerts.
 * Ripple stores an alert when it opens the bug; whether engineering has fixed it lives in Jira,
 * so every screen that shows alerts reads it from there (fixed = status category "done").
 */
export async function withBugStatus(alerts) {
  return Promise.all(alerts.map(async (alert) => {
    try {
      const bug = await getIssue(alert.alertKey);
      const status = bug.fields.status || {};
      return { ...alert, bugStatus: status.name || 'Unknown', fixed: status.statusCategory?.key === 'done' };
    } catch {
      return { ...alert, bugStatus: 'Not found', fixed: false }; // bug deleted or not visible to this user
    }
  }));
}
