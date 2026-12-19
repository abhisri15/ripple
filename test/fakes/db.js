// In-memory stand-in for src/storage/db.js (same exports the tested modules use).
import { orgProductRows, orgProfileRows, ticketRows } from './data';

const clone = (x) => JSON.parse(JSON.stringify(x));
const state = {};
export function resetDb() {
  Object.assign(state, {
    tickets: ticketRows(), products: orgProductRows(), profiles: orgProfileRows(),
    impact: {}, snapshots: {}, notices: {}, watches: {}, hits: {}, alerts: {}, clusters: {}, appState: {}, seeds: {},
  });
}
resetDb();

export const addTicket = (row) => state.tickets.push(row);
export const query = async () => [];

// tickets + customers
export const deleteTicket = async (key) => { state.tickets = state.tickets.filter((t) => t.issue_key !== key); };
export const listTicketKeys = async (projectKey) => state.tickets.filter((t) => t.project_key === projectKey).map((t) => t.issue_key);
export const getTicket = async (key) => clone(state.tickets.find((t) => t.issue_key === key) || null);
export const listTicketsForMatching = async () => clone(state.tickets);
export const listOrgProducts = async () => clone(state.products);
export const listOrgProfiles = async () => clone(state.profiles);
export const setOrgProducts = async (org, products) => { products.forEach((product) => state.products.push({ org_name: org, product })); };
export const replaceOrgProducts = async (org, products) => {
  state.products = state.products.filter((p) => p.org_name !== org);
  products.forEach((product) => state.products.push({ org_name: org, product }));
};
export const setOrgProfile = async (org, { keyAccount }) => {
  state.profiles = state.profiles.filter((p) => p.org_name !== org).concat({ org_name: org, key_account: keyAccount ? 1 : 0 });
};

// impact
export const saveReleaseImpact = async (id, rows) => { state.impact[String(id)] = clone(rows); };
export const getReleaseImpact = async (id) => clone(state.impact[String(id)] || []);
export const saveImpactSnapshot = async (id, body) => { state.snapshots[String(id)] = clone(body); };
export const getImpactSnapshot = async (id) => clone(state.snapshots[String(id)] || null);
export const analysedReleaseIds = async () => Object.keys(state.impact);
export const findImpactsMentioning = async (fragment) => Object.entries(state.impact).flatMap(([releaseId, rows]) =>
  rows.filter((r) => JSON.stringify(r).includes(fragment)).map((r) => ({ releaseId, ...clone(r) })));

// notices
export const saveNotice = async ({ id, releaseId, org, kind, status, content }) => {
  state.notices[id] = { id, releaseId: String(releaseId), org, kind, status, createdAt: 1, ...clone(content) };
};
export const getNotice = async (id) => clone(state.notices[id] || null);
export const listNotices = async (releaseId) => clone(Object.values(state.notices).filter((n) => n.releaseId === String(releaseId)));

// watch window, checks, alerts
export const startWatch = async (id, name, days) => {
  if (!state.watches[id]) state.watches[id] = { releaseId: String(id), releaseName: name, startsAt: Date.now() - 1000, endsAt: Date.now() + days * 864e5 };
};
export const getWatch = async (id) => clone(state.watches[String(id)] || null);
export const activeWatches = async () => clone(Object.values(state.watches));
export const getWatchHit = async (key) => clone(state.hits[key] || null);
export const saveWatchHit = async (h) => { state.hits[h.issueKey] = { ...clone(h), releaseId: String(h.releaseId) }; };
export const listWatchHits = async (id) => clone(Object.values(state.hits).filter((h) => h.releaseId === String(id)));
export const getAlert = async (id) => clone(state.alerts[id] || null);
export const claimAlert = async ({ id, releaseId, change, token, tickets, orgs }) => {
  await new Promise((resolve) => setTimeout(resolve, 5)); // let concurrent runs interleave
  if (!state.alerts[id]) state.alerts[id] = { id, releaseId: String(releaseId), change, alertKey: token, tickets, orgs };
  return clone(state.alerts[id]);
};
export const setAlertKey = async (id, key) => { state.alerts[id].alertKey = key; };
export const dropAlertClaim = async (id) => { delete state.alerts[id]; };
export const saveAlert = async (a) => { state.alerts[a.id] = { ...state.alerts[a.id], ...clone(a) }; };
export const listAlerts = async (id) => clone(Object.values(state.alerts).filter((a) => a.releaseId === String(id)));
export const getAlertByKey = async (key) => clone(Object.values(state.alerts).find((a) => a.alertKey === key) || null);

// emerging-issue clusters
export const listClusters = async (id) => clone(Object.values(state.clusters).filter((c) => c.releaseId === String(id)));
export const saveCluster = async (c) => { state.clusters[c.id] = { ...clone(c), releaseId: String(c.releaseId), ticketCount: c.issueKeys.length }; };
export const findClusterForTicket = async (key) => clone(Object.values(state.clusters).find((c) => c.issueKeys.includes(key)) || null);
export const findImpactsForOrg = async (fragment) => Object.entries(state.impact).flatMap(([releaseId, rows]) =>
  rows.filter((r) => r.org.toLowerCase().includes(fragment.toLowerCase())).map((r) => ({ releaseId, ...clone(r) })));

// app_state + seed_registry (demo setup)
export const getAppState = async (key) => clone(state.appState[key] || null);
export const setAppState = async (key, body) => { state.appState[key] = clone(body); };
export const getSeedValue = async (key) => state.seeds[key] || null;
export const setSeedValue = async (key, value) => { state.seeds[key] = String(value); };
