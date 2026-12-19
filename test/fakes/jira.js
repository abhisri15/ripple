// Fake Jira REST client: records every write so tests can assert on it.
import { payIssues, version } from './data';

export const calls = { comments: [], created: [], links: [], edits: [], deleted: [] };
export const reset = () => Object.values(calls).forEach((list) => list.splice(0));

export const getVersion = async () => ({ ...version });
export const searchIssues = async () => payIssues();
// Demo issues "already in Jira" for the adoption test (empty unless a test fills it).
export const existingDemoIssues = [];
export const searchAllIssues = async (jql) => (/ripple-seed/.test(jql) ? existingDemoIssues : payIssues());
// Issues whose status category is "done" (tests mark a regression bug resolved by adding its key).
export const resolved = new Set();
export const getIssue = async (key) => ({
  key, id: '1',
  fields: { summary: key, issuelinks: [], status: { statusCategory: { key: resolved.has(key) ? 'done' : 'new' } } },
});
// Tickets that fail when commented on: { 'SUP-17': 404 } (deleted) or { 'SUP-9': 500 } (Jira hiccup).
export const commentFailures = {};
export const addComment = async (key, body, opts) => {
  if (commentFailures[key]) throw new Error(`Comment on ${key} failed (HTTP ${commentFailures[key]}): {}`);
  calls.comments.push({ key, body, opts });
  return { id: `c${calls.comments.length}` };
};
export const createIssue = async (fields) => { calls.created.push(fields); return { key: `${fields.project.key}-${100 + calls.created.length}` }; };
export const editIssue = async (key, body) => { calls.edits.push({ key, body }); return { ok: true }; };
export const linkIssues = async (a, b) => { calls.links.push(`${a}->${b}`); };
export const getProject = async (key) => ({
  projectTypeKey: key === 'SUP' ? 'customer_service' : 'software',
  issueTypes: [{ id: '1', name: 'Task' }, { id: '2', name: 'Bug' }, { id: '3', name: 'Question' }],
});
export const deleteIssue = async (key) => { calls.deleted.push(key); return { ok: true, status: 204 }; };
export const updateVersion = async (id, body) => { Object.assign(version, body); return version; };
export const getProjectVersions = async () => [version];
export const getAllFields = async () => [];

// Projects on the fake site (demo setup). Tests add/remove entries.
export const projects = {};
export const findProject = async (key) => (projects[key] ? { key, ...projects[key] } : null);
// Jira refusals for project creation: [{ when: (spec) => bool, message }]. Tests add/remove entries.
export const refusals = [];
export const projectAttempts = [];
export const createProject = async (spec) => {
  projectAttempts.push(`${spec.key}:${spec.projectTypeKey}`);
  const refusal = refusals.find((r) => r.when(spec));
  if (refusal) throw new Error(`Create project ${spec.key} failed (HTTP 400): ${refusal.message}`);
  calls.created.push({ project: { key: spec.key }, kind: 'project', ...spec });
  projects[spec.key] = { name: spec.name, projectTypeKey: spec.projectTypeKey };
  return { id: '1', key: spec.key };
};
