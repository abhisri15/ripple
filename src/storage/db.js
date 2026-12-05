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
