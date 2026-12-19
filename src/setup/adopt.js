import { findProject, getProjectVersions, searchAllIssues } from '../lib/atlassian/jira';
import { AFTERSHOCK, ENGINEERING, RELEASE, TICKETS } from '../seed/demo-data';
import { getSeedValue, setSeedValue } from '../storage/db';

/**
 * Re-adopt demo data that is already in Jira.
 *
 * The seeder remembers what it created in Ripple's own SQL (seed_registry). If Ripple is uninstalled
 * and installed again, that SQL starts empty while PAY/SUP still hold the demo issues, and seeding
 * again would create a second copy of everything. So before seeding, we look for issues labelled
 * `ripple-seed` and write their keys back into seed_registry. The seeder then skips them.
 * Matching is by exact summary, which is unique within the fictional demo data.
 */
export async function adoptExistingDemoData() {
  // JQL fails on a project that doesn't exist, so only search the demo spaces that are there.
  const spaces = [];
  for (const key of ['PAY', 'SUP']) if (await findProject(key)) spaces.push(key);
  if (spaces.length === 0) return ['No existing demo data found; seeding fresh'];
  const issues = await searchAllIssues(`project in (${spaces.join(', ')}) AND labels = "ripple-seed" ORDER BY created ASC`, {
    fields: ['summary', 'issuelinks', 'project'],
    limit: 200,
  });
  if (issues.length === 0) return ['No existing demo data found; seeding fresh'];

  const bySummary = {};
  for (const issue of issues) {
    // Keep the first (oldest) issue for each summary, in case a duplicate ever slipped in.
    if (!bySummary[issue.fields.summary]) bySummary[issue.fields.summary] = issue;
  }

  let adopted = 0;
  const remember = async (seedKey, value) => {
    if (value && !(await getSeedValue(seedKey))) { await setSeedValue(seedKey, value); adopted += 1; }
  };

  // The release (Jira version) itself.
  const version = spaces.includes('PAY') ? (await getProjectVersions('PAY')).find((v) => v.name === RELEASE.name) : null;
  if (version) await remember(`version:${RELEASE.name}`, version.id);

  // Engineering issues, customer tickets, post-release tickets.
  for (const item of ENGINEERING) await remember(`pay:${item.id}`, bySummary[item.summary]?.key);
  for (const t of TICKETS) await remember(`sup:${t.id}`, bySummary[t.summary]?.key);
  for (const t of AFTERSHOCK) await remember(`after:${t.id}`, bySummary[t.summary]?.key);

  // Links that already exist between a ticket and its engineering issue.
  for (const t of TICKETS.filter((x) => x.linkTo)) {
    const ticket = bySummary[t.summary];
    const payKey = await getSeedValue(`pay:${t.linkTo}`);
    const linked = (ticket?.fields?.issuelinks || [])
      .some((l) => (l.outwardIssue || l.inwardIssue || {}).key === payKey);
    if (linked) await remember(`link:${t.id}:${t.linkTo}`, 'yes');
  }
  return [`Found ${issues.length} existing demo items in PAY/SUP; re-adopted ${adopted} so nothing is created twice`];
}

/**
 * Is Ripple's demo data already on this site? (PAY and SUP exist and every demo item is recorded.)
 * Ripple Lab uses this to disable "Load demo data", so nobody loads a second copy.
 */
export async function isDemoDataLoaded() {
  if (!(await findProject('PAY')) || !(await findProject('SUP'))) return false;
  const keys = [`version:${RELEASE.name}`, ...ENGINEERING.map((i) => `pay:${i.id}`), ...TICKETS.map((t) => `sup:${t.id}`)];
  for (const key of keys) {
    if (!(await getSeedValue(key))) return false;
  }
  return true;
}
