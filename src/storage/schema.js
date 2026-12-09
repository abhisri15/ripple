import { migrationRunner } from '@forge/sql';

/**
 * Ripple's database tables (Forge SQL, MySQL-compatible).
 * Migrations are append-only: never edit a shipped one, add a new vNNN entry instead.
 * Every statement uses IF NOT EXISTS so re-running is always safe.
 */
const MIGRATIONS = [
  // Every customer ticket Ripple has seen, flattened to text for matching.
  ['v001_ticket_index', `CREATE TABLE IF NOT EXISTS ticket_index (
    issue_key VARCHAR(32) PRIMARY KEY,
    project_key VARCHAR(32),
    org_name VARCHAR(255),
    summary VARCHAR(512),
    body TEXT,
    labels VARCHAR(1024),
    created_at BIGINT,
    indexed_at BIGINT
  )`],
  // Fallback for signal 3: which customer org uses which product.
  ['v002_org_products', `CREATE TABLE IF NOT EXISTS org_products (
    org_name VARCHAR(255) NOT NULL,
    product VARCHAR(255) NOT NULL,
    source VARCHAR(32),
    PRIMARY KEY (org_name, product)
  )`],
  // Remembers what the demo-data seeder already created, so it can be re-run safely.
  ['v003_seed_registry', `CREATE TABLE IF NOT EXISTS seed_registry (
    seed_key VARCHAR(128) PRIMARY KEY,
    value VARCHAR(255),
    created_at BIGINT
  )`],
  // Phase 1 output: which customer is affected by which release, and how.
  ['v004_release_impact', `CREATE TABLE IF NOT EXISTS release_impact (
    release_id VARCHAR(64) NOT NULL,
    org_name VARCHAR(255) NOT NULL,
    grp VARCHAR(32),
    score DOUBLE,
    signals TEXT,
    computed_at BIGINT,
    PRIMARY KEY (release_id, org_name)
  )`],
  // Phase 2 output: drafted customer notices and support briefings.
  ['v005_notice_draft', `CREATE TABLE IF NOT EXISTS notice_draft (
    id VARCHAR(64) PRIMARY KEY,
    release_id VARCHAR(64),
    org_name VARCHAR(255),
    kind VARCHAR(32),
    body TEXT,
    status VARCHAR(16),
    created_at BIGINT
  )`],
  // Phase 3: releases currently being watched after going live.
  ['v006_watch_window', `CREATE TABLE IF NOT EXISTS watch_window (
    release_id VARCHAR(64) PRIMARY KEY,
    release_name VARCHAR(128),
    starts_at BIGINT,
    ends_at BIGINT
  )`],
  // Phase 3: groups of similar unexpected tickets after a release.
  ['v007_ticket_cluster', `CREATE TABLE IF NOT EXISTS ticket_cluster (
    id VARCHAR(64) PRIMARY KEY,
    release_id VARCHAR(64),
    label VARCHAR(255),
    ticket_count INT,
    issue_keys TEXT,
    suspected_cause VARCHAR(64),
    updated_at BIGINT
  )`],
  // Deploy notifications from CI (fallback when deployment data isn't readable from Jira/TWG).
  ['v008_deploy_event', `CREATE TABLE IF NOT EXISTS deploy_event (
    id VARCHAR(64) PRIMARY KEY,
    release_name VARCHAR(128),
    environment VARCHAR(64),
    received_at BIGINT,
    payload TEXT
  )`],
  // Customer facts the impact engine weighs, e.g. key accounts.
  ['v009_org_profile', `CREATE TABLE IF NOT EXISTS org_profile (
    org_name VARCHAR(255) PRIMARY KEY,
    key_account BOOLEAN,
    updated_at BIGINT
  )`],
  // Phase 3: every new ticket checked during a watch window, and what the LLM decided.
  ['v010_watch_hit', `CREATE TABLE IF NOT EXISTS watch_hit (
    issue_key VARCHAR(32) PRIMARY KEY,
    release_id VARCHAR(64),
    org_name VARCHAR(255),
    change_key VARCHAR(32),
    related BOOLEAN,
    confidence DOUBLE,
    reason VARCHAR(512),
    checked_at BIGINT
  )`],
  // Phase 3: one regression alert (a bug in the engineering space) per suspected change.
  ['v011_regression_alert', `CREATE TABLE IF NOT EXISTS regression_alert (
    id VARCHAR(64) PRIMARY KEY,
    release_id VARCHAR(64),
    change_key VARCHAR(32),
    alert_key VARCHAR(32),
    ticket_keys TEXT,
    orgs TEXT,
    updated_at BIGINT
  )`],
  // The last full "Analyze impact" result per release, so the page opens instantly without new AI calls.
  ['v012_impact_snapshot', `CREATE TABLE IF NOT EXISTS impact_snapshot (
    release_id VARCHAR(64) PRIMARY KEY,
    body MEDIUMTEXT,
    computed_at BIGINT
  )`],
  // Small JSON documents the app keeps about itself, e.g. the first-run demo setup progress.
  ['v013_app_state', `CREATE TABLE IF NOT EXISTS app_state (
    state_key VARCHAR(64) PRIMARY KEY,
    body TEXT,
    updated_at BIGINT
  )`],
];

let runner = migrationRunner;
for (const [name, statement] of MIGRATIONS) {
  runner = runner.enqueue(name, statement);
}

export const TABLES = [
  'ticket_index', 'org_products', 'seed_registry', 'release_impact',
  'notice_draft', 'watch_window', 'ticket_cluster', 'deploy_event', 'org_profile',
  'watch_hit', 'regression_alert', 'impact_snapshot', 'app_state',
];

let schemaReady = false;

/** Apply any pending migrations. Cheap after the first call in a warm function. */
export async function ensureSchema() {
  if (schemaReady) return;
  await runner.run();
  schemaReady = true;
}
