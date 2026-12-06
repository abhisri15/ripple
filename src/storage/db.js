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
  query(`SELECT issue_key, org_name, summary, body FROM ticket_index ORDER BY created_at DESC LIMIT 2000`);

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

// ---------- deploy_event ----------

export async function insertDeployEvent({ releaseName, environment, payload }) {
  await query(
    `INSERT INTO deploy_event (id, release_name, environment, received_at, payload) VALUES (?, ?, ?, ?, ?)`,
    crypto.randomUUID(), releaseName, environment, Date.now(), JSON.stringify(payload).slice(0, 60000)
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
