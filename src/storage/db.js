import { sql } from '@forge/sql';
import { ensureSchema, TABLES } from './schema';

/** Run one parameterised SQL statement and return its rows. Always use `?` placeholders. */
export async function query(statement, ...params) {
  await ensureSchema();
  let prepared = sql.prepare(statement);
  if (params.length > 0) prepared = prepared.bindParams(...params);
  const result = await prepared.execute();
  return result.rows;
}

// ---------- ticket_index ----------

export async function upsertTicket(t) {
  await query(
    `INSERT INTO ticket_index (issue_key, project_key, org_name, summary, body, labels, created_at, indexed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE project_key = VALUES(project_key), org_name = VALUES(org_name),
       summary = VALUES(summary), body = VALUES(body), labels = VALUES(labels), indexed_at = VALUES(indexed_at)`,
    t.issueKey, t.projectKey, t.orgName, t.summary.slice(0, 512), t.body, t.labels.slice(0, 1024), t.createdAt, Date.now()
  );
}

export const recentTickets = (limit = 10) =>
  query(`SELECT issue_key, org_name, summary FROM ticket_index ORDER BY indexed_at DESC LIMIT ${Number(limit)}`);

/** Forget a ticket that no longer exists in Jira, so Ripple never matches or replies to it again. */
export async function deleteTicket(issueKey) {
  await query(`DELETE FROM ticket_index WHERE issue_key = ?`, issueKey);
}

/** Keys of every indexed ticket in one support space (to find tickets deleted from Jira). */
export async function listTicketKeys(projectKey) {
  const rows = await query(`SELECT issue_key FROM ticket_index WHERE project_key = ?`, projectKey);
  return rows.map((r) => r.issue_key);
}

export async function getTicket(issueKey) {
  const rows = await query(`SELECT * FROM ticket_index WHERE issue_key = ?`, issueKey);
  return rows[0] || null;
}

// ---------- org_products ----------

export async function setOrgProducts(orgName, products, source = 'seed') {
  for (const product of products) {
    await query(
      `INSERT INTO org_products (org_name, product, source) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE source = VALUES(source)`,
      orgName, product, source
    );
  }
}

/** Replace everything a customer uses with exactly `products` (the Customers editor saves this way). */
export async function replaceOrgProducts(orgName, products, source = 'manual') {
  await query(`DELETE FROM org_products WHERE org_name = ?`, orgName);
  await setOrgProducts(orgName, products, source);
}

export const listOrgProducts = () => query(`SELECT org_name, product, source FROM org_products ORDER BY org_name`);

// ---------- org_profile ----------

export async function setOrgProfile(orgName, { keyAccount = false } = {}) {
  await query(
    `INSERT INTO org_profile (org_name, key_account, updated_at) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE key_account = VALUES(key_account), updated_at = VALUES(updated_at)`,
    orgName, keyAccount ? 1 : 0, Date.now()
  );
}

export const listOrgProfiles = () => query(`SELECT org_name, key_account FROM org_profile`);

// ---------- matching input ----------

/** Every indexed customer ticket, as the Matcher's search corpus. */
export const listTicketsForMatching = () =>
  query(`SELECT issue_key, org_name, summary, body, created_at FROM ticket_index ORDER BY created_at DESC LIMIT 2000`);

// ---------- release_impact ----------

/** Replace the stored impact for one release with a fresh analysis. */
export async function saveReleaseImpact(releaseId, customers) {
  await query(`DELETE FROM release_impact WHERE release_id = ?`, String(releaseId));
  const now = Date.now();
  for (const c of customers) {
    await query(
      `INSERT INTO release_impact (release_id, org_name, grp, score, signals, computed_at) VALUES (?, ?, ?, ?, ?, ?)`,
      String(releaseId), c.org, c.group, c.score, JSON.stringify(c), now
    );
  }
}

export async function saveImpactSnapshot(releaseId, impact) {
  await query(
    `INSERT INTO impact_snapshot (release_id, body, computed_at) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE body = VALUES(body), computed_at = VALUES(computed_at)`,
    String(releaseId), JSON.stringify(impact), Date.now()
  );
}

export async function getImpactSnapshot(releaseId) {
  const rows = await query(`SELECT body FROM impact_snapshot WHERE release_id = ?`, String(releaseId));
  return rows[0] ? JSON.parse(rows[0].body) : null;
}

export async function getReleaseImpact(releaseId) {
  const rows = await query(
    `SELECT org_name, grp, score, signals, computed_at FROM release_impact WHERE release_id = ? ORDER BY score DESC`,
    String(releaseId)
  );
  return rows.map((r) => ({ ...JSON.parse(r.signals), computedAt: Number(r.computed_at) }));
}

/** Stored impact rows that mention a ticket or change key, e.g. '"ticket":"SUP-3"' (for the issue panel). */
export async function findImpactsMentioning(fragment) {
  const rows = await query(
    `SELECT release_id, signals FROM release_impact WHERE signals LIKE ? ORDER BY computed_at DESC LIMIT 20`,
    `%${fragment}%`
  );
  return rows.map((r) => ({ releaseId: r.release_id, ...JSON.parse(r.signals) }));
}

// ---------- notice_draft ----------
// One row per customer notice (kind 'customer') plus one support briefing per release (kind 'briefing').
// `body` holds JSON: the text plus who it's for and where it was sent.

const toNotice = (r) => ({
  id: r.id, releaseId: r.release_id, org: r.org_name, kind: r.kind, status: r.status,
  createdAt: Number(r.created_at), ...JSON.parse(r.body || '{}'),
});

export async function saveNotice({ id, releaseId, org, kind, status, content }) {
  await query(
    `INSERT INTO notice_draft (id, release_id, org_name, kind, body, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE body = VALUES(body), status = VALUES(status)`,
    id, String(releaseId), org, kind, JSON.stringify(content), status, Date.now()
  );
}

export async function getNotice(id) {
  const rows = await query(`SELECT * FROM notice_draft WHERE id = ?`, id);
  return rows[0] ? toNotice(rows[0]) : null;
}

export async function listNotices(releaseId) {
  const rows = await query(`SELECT * FROM notice_draft WHERE release_id = ? ORDER BY kind, org_name`, String(releaseId));
  return rows.map(toNotice);
}

// ---------- watch_window (Phase 3) ----------

const DAY = 86400000;

/** Start watching a released release for `days` days. Does nothing if already watching. */
export async function startWatch(releaseId, releaseName, days = 7) {
  const now = Date.now();
  await query(
    `INSERT IGNORE INTO watch_window (release_id, release_name, starts_at, ends_at) VALUES (?, ?, ?, ?)`,
    String(releaseId), releaseName, now, now + days * DAY
  );
}

export async function getWatch(releaseId) {
  const rows = await query(`SELECT * FROM watch_window WHERE release_id = ?`, String(releaseId));
  const r = rows[0];
  return r ? { releaseId: r.release_id, releaseName: r.release_name, startsAt: Number(r.starts_at), endsAt: Number(r.ends_at) } : null;
}

export async function activeWatches(now = Date.now()) {
  const rows = await query(`SELECT * FROM watch_window WHERE starts_at <= ? AND ends_at >= ?`, now, now);
  return rows.map((r) => ({ releaseId: r.release_id, releaseName: r.release_name, startsAt: Number(r.starts_at), endsAt: Number(r.ends_at) }));
}

/** Release ids that have an impact analysis (the ones worth watching). */
export async function analysedReleaseIds() {
  const rows = await query(`SELECT DISTINCT release_id FROM release_impact`);
  return rows.map((r) => r.release_id);
}

// ---------- watch_hit (Phase 3) ----------

const toHit = (r) => ({
  issueKey: r.issue_key, releaseId: r.release_id, org: r.org_name, change: r.change_key,
  related: Number(r.related) === 1, confidence: Number(r.confidence), reason: r.reason, checkedAt: Number(r.checked_at),
});

export async function getWatchHit(issueKey) {
  const rows = await query(`SELECT * FROM watch_hit WHERE issue_key = ?`, issueKey);
  return rows[0] ? toHit(rows[0]) : null;
}

export async function saveWatchHit(h) {
  await query(
    `INSERT INTO watch_hit (issue_key, release_id, org_name, change_key, related, confidence, reason, checked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE change_key = VALUES(change_key), related = VALUES(related),
       confidence = VALUES(confidence), reason = VALUES(reason), checked_at = VALUES(checked_at)`,
    h.issueKey, String(h.releaseId), h.org, h.change || null, h.related ? 1 : 0, h.confidence || 0,
    String(h.reason || '').slice(0, 500), Date.now()
  );
}

export async function listWatchHits(releaseId) {
  const rows = await query(`SELECT * FROM watch_hit WHERE release_id = ? ORDER BY checked_at DESC`, String(releaseId));
  return rows.map(toHit);
}

// ---------- regression_alert (Phase 3) ----------

const toAlert = (r) => ({
  id: r.id, releaseId: r.release_id, change: r.change_key, alertKey: r.alert_key,
  tickets: JSON.parse(r.ticket_keys || '[]'), orgs: JSON.parse(r.orgs || '[]'), updatedAt: Number(r.updated_at),
});

export async function getAlert(id) {
  const rows = await query(`SELECT * FROM regression_alert WHERE id = ?`, id);
  return rows[0] ? toAlert(rows[0]) : null;
}

export async function saveAlert(a) {
  await query(
    `INSERT INTO regression_alert (id, release_id, change_key, alert_key, ticket_keys, orgs, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE ticket_keys = VALUES(ticket_keys), orgs = VALUES(orgs), updated_at = VALUES(updated_at)`,
    a.id, String(a.releaseId), a.change, a.alertKey, JSON.stringify(a.tickets), JSON.stringify(a.orgs), Date.now()
  );
}

/**
 * Two tickets can arrive at the same moment. Only the run whose claim lands creates the bug:
 * INSERT IGNORE a row holding a random token, then read it back and compare.
 */
export async function claimAlert({ id, releaseId, change, token, tickets, orgs }) {
  await query(
    `INSERT IGNORE INTO regression_alert (id, release_id, change_key, alert_key, ticket_keys, orgs, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    id, String(releaseId), change, token, JSON.stringify(tickets), JSON.stringify(orgs), Date.now()
  );
  return getAlert(id);
}

export async function setAlertKey(id, alertKey) {
  await query(`UPDATE regression_alert SET alert_key = ?, updated_at = ? WHERE id = ?`, alertKey, Date.now(), id);
}

/** Undo a claim whose bug could not be created, so the next report can try again. */
export const dropAlertClaim = (id) => query(`DELETE FROM regression_alert WHERE id = ? AND alert_key LIKE 'pending-%'`, id);

/** The alert whose bug is `alertKey` (e.g. PAY-6), if Ripple raised it. */
export async function getAlertByKey(alertKey) {
  const rows = await query(`SELECT * FROM regression_alert WHERE alert_key = ?`, alertKey);
  return rows[0] ? toAlert(rows[0]) : null;
}

export async function listAlerts(releaseId) {
  const rows = await query(`SELECT * FROM regression_alert WHERE release_id = ?`, String(releaseId));
  return rows.map(toAlert);
}

// ---------- ticket_cluster (Phase 3: emerging issues not tied to any change) ----------

const toCluster = (r) => ({
  id: r.id, releaseId: r.release_id, label: r.label, issueKeys: JSON.parse(r.issue_keys || '[]'),
  ticketCount: Number(r.ticket_count), updatedAt: Number(r.updated_at),
});

export async function listClusters(releaseId) {
  const rows = await query(`SELECT * FROM ticket_cluster WHERE release_id = ? ORDER BY ticket_count DESC`, String(releaseId));
  return rows.map(toCluster);
}

export async function saveCluster({ id, releaseId, label, issueKeys }) {
  await query(
    `INSERT INTO ticket_cluster (id, release_id, label, ticket_count, issue_keys, suspected_cause, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE ticket_count = VALUES(ticket_count), issue_keys = VALUES(issue_keys), updated_at = VALUES(updated_at)`,
    id, String(releaseId), String(label).slice(0, 250), issueKeys.length, JSON.stringify(issueKeys), 'unknown', Date.now()
  );
}

export async function findClusterForTicket(issueKey) {
  const rows = await query(`SELECT * FROM ticket_cluster WHERE issue_keys LIKE ? LIMIT 1`, `%"${issueKey}"%`);
  return rows[0] ? toCluster(rows[0]) : null;
}

/** Every stored release analysis that affects one customer (for "Get customer tickets"). */
export async function findImpactsForOrg(orgFragment) {
  const rows = await query(
    `SELECT release_id, signals FROM release_impact WHERE LOWER(org_name) LIKE ? ORDER BY computed_at DESC LIMIT 10`,
    `%${String(orgFragment).toLowerCase()}%`
  );
  return rows.map((r) => ({ releaseId: r.release_id, ...JSON.parse(r.signals) }));
}

// ---------- app_state (small JSON documents, e.g. demo setup progress) ----------

export async function getAppState(stateKey) {
  const rows = await query(`SELECT body FROM app_state WHERE state_key = ?`, stateKey);
  return rows[0] ? JSON.parse(rows[0].body) : null;
}

export async function setAppState(stateKey, body) {
  await query(
    `INSERT INTO app_state (state_key, body, updated_at) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE body = VALUES(body), updated_at = VALUES(updated_at)`,
    stateKey, JSON.stringify(body), Date.now()
  );
}

// ---------- seed_registry ----------

export async function getSeedValue(seedKey) {
  const rows = await query(`SELECT value FROM seed_registry WHERE seed_key = ?`, seedKey);
  return rows[0] ? rows[0].value : null;
}

export async function setSeedValue(seedKey, value) {
  await query(
    `INSERT INTO seed_registry (seed_key, value, created_at) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE value = VALUES(value)`,
    seedKey, String(value), Date.now()
  );
}

// ---------- diagnostics ----------

/** Row count per table: proves the schema exists and shows what's been stored. */
export async function tableCounts() {
  const counts = {};
  for (const table of TABLES) {
    const rows = await query(`SELECT COUNT(*) AS n FROM ${table}`);
    counts[table] = Number(rows[0].n);
  }
  return counts;
}
