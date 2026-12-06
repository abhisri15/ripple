import { AFTERSHOCK, ENGINEERING, ORGS, RELEASE, TICKETS } from './demo-data';
import {
  getProject, getProjectVersions, createVersion, createIssue, editIssue, linkIssues, getAllFields,
} from '../lib/atlassian/jira';
import {
  findServiceDesk, listRequestTypes, getRequestTypeFields, createRequest,
  listOrganizations, createOrganization, addOrganizationToServiceDesk,
} from '../lib/atlassian/jsm';
import { getSeedValue, setSeedValue, setOrgProducts, setOrgProfile } from '../storage/db';
import { slugify } from '../lib/text';

const ENGINEERING_PROJECT = 'PAY';
const SUPPORT_PROJECT = 'SUP';

/** Wrap plain text as ADF, the rich-text format Jira's v3 API expects for descriptions. */
const adf = (text) => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

/**
 * The seeder runs in small steps so each call stays well inside Forge's time limit.
 * Every step is idempotent: it checks seed_registry and skips anything already created.
 */
export async function runSeedStep(step, options = {}) {
  switch (step) {
    case 'engineering': return seedEngineering();
    case 'customers': return seedCustomers();
    case 'tickets': return seedTickets(options.from || 0, options.count || 3);
    case 'links': return seedLinks();
    case 'aftershock': return seedAftershock(options.from || 0);
    default: throw new Error(`Unknown seed step: ${step}`);
  }
}

export const TICKET_COUNT = TICKETS.length;
export const AFTERSHOCK_COUNT = AFTERSHOCK.length;

// ---------- Step 1: release v4.2 + engineering issues in PAY ----------

async function seedEngineering() {
  const log = [];
  const project = await getProject(ENGINEERING_PROJECT);
  const issueType =
    project.issueTypes.find((t) => t.name === 'Task') ||
    project.issueTypes.find((t) => !t.subtask);

  // Release (Jira "version").
  let versionId = await getSeedValue(`version:${RELEASE.name}`);
  if (!versionId) {
    const existing = (await getProjectVersions(ENGINEERING_PROJECT)).find((v) => v.name === RELEASE.name);
    const releaseDate = new Date(Date.now() + RELEASE.daysFromNow * 86400000).toISOString().slice(0, 10);
    const version = existing || (await createVersion({
      name: RELEASE.name, projectId: project.id, releaseDate, description: RELEASE.description,
    }));
    versionId = version.id;
    await setSeedValue(`version:${RELEASE.name}`, versionId);
    log.push(`${existing ? 'Found' : 'Created'} release ${RELEASE.name}`);
  } else {
    log.push(`Release ${RELEASE.name} already seeded`);
  }

  // Engineering issues.
  for (const item of ENGINEERING) {
    const already = await getSeedValue(`pay:${item.id}`);
    if (already) { log.push(`${already} already seeded`); continue; }
    const created = await createIssue({
      project: { key: ENGINEERING_PROJECT },
      issuetype: { id: issueType.id },
      summary: item.summary,
      description: adf(item.description),
      labels: ['ripple-seed', `area-${item.area}`, `change-${item.change}`],
      ...(item.inRelease ? { fixVersions: [{ id: String(versionId) }] } : {}),
    });
    await setSeedValue(`pay:${item.id}`, created.key);
    log.push(`Created ${created.key}: ${item.summary}`);
  }
  return { done: true, log };
}

// ---------- Step 2: customer organizations ----------

async function seedCustomers() {
  const log = [];
  const serviceDesk = await findServiceDesk(SUPPORT_PROJECT);
  if (!serviceDesk) throw new Error(`No service space found for project ${SUPPORT_PROJECT}`);
  await setSeedValue('servicedesk:id', serviceDesk.id);

  let existing = await listOrganizations();
  for (const org of ORGS) {
    let found = existing.find((o) => o.name === org.name);
    if (!found) {
      const res = await createOrganization(org.name);
      if (res.ok) {
        found = res.data;
        log.push(`Created organization ${org.name}`);
      } else {
        existing = await listOrganizations();
        found = existing.find((o) => o.name === org.name);
        if (!found) throw new Error(`Could not create organization ${org.name} (HTTP ${res.status})`);
      }
    } else {
      log.push(`Organization ${org.name} already exists`);
    }
    await setSeedValue(`org:${slugify(org.name)}`, found.id);
    // Make the organization usable in the SUP space (ignore "already added" errors).
    await addOrganizationToServiceDesk(serviceDesk.id, found.id);
    // Signal 3 fallback: record which products this customer uses.
    await setOrgProducts(org.name, org.products, 'seed');
    await setOrgProfile(org.name, { keyAccount: org.keyAccount });
  }
  log.push('Recorded products and key accounts per organization');
  return { done: true, log };
}

// ---------- Step 3: customer tickets in SUP (in small batches) ----------

/** Pick a request type whose only required fields are summary/description. */
async function pickRequestType(serviceDeskId) {
  const cached = await getSeedValue('requesttype:id');
  if (cached) return cached;
  const types = await listRequestTypes(serviceDeskId);
  for (const type of types) {
    const { requestTypeFields = [] } = await getRequestTypeFields(serviceDeskId, type.id);
    const blocking = requestTypeFields.filter((f) => f.required && !['summary', 'description'].includes(f.fieldId));
    if (blocking.length === 0) {
      await setSeedValue('requesttype:id', type.id);
      return type.id;
    }
  }
  throw new Error('No request type in SUP can be created with just a summary and description');
}

/** Find the field that stores a ticket's customer organization (JSM "Organizations" / CSM "Organization"). */
async function findOrganizationField() {
  const fields = await getAllFields();
  return (
    // Customer Service Management spaces (like SUP) use this field...
    fields.find((f) => f.schema && f.schema.custom === 'com.atlassian.servicedesk.customer-context:sd-csm-organization') ||
    // ...classic JSM spaces use this one.
    fields.find((f) => f.schema && f.schema.custom === 'com.atlassian.servicedesk:sd-customer-organizations') ||
    fields.find((f) => /^organi[sz]ations?$/i.test(f.name)) ||
    null
  );
}

/** Try the value shapes Jira accepts for an organization field; report which one worked. */
async function setOrganization(issueKey, field, orgId) {
  if (!field) return 'no organization field found';
  const shapes = [[Number(orgId)], Number(orgId), [{ id: String(orgId) }], { id: String(orgId) }];
  for (const value of shapes) {
    const res = await editIssue(issueKey, { fields: { [field.id]: value } });
    if (res.ok) return `set via ${field.name} (${JSON.stringify(value)})`;
  }
  return `could not set ${field.name}; org kept as a label`;
}

/**
 * Create one customer ticket and return its key.
 * - Customer Service Management spaces ('customer_service', like SUP) don't use JSM request types;
 *   their tickets are normal Jira work items (Question / Problem / Suggestion), so we create one directly.
 * - Classic JSM spaces ('service_desk') go through the JSM request API.
 */
async function createSupportTicket(ticket, { serviceDeskId, supportProject }) {
  if (supportProject.projectTypeKey === 'customer_service') {
    const issueType =
      supportProject.issueTypes.find((t) => t.name === 'Problem') ||
      supportProject.issueTypes.find((t) => !t.subtask);
    const created = await createIssue({
      project: { key: SUPPORT_PROJECT },
      issuetype: { id: issueType.id },
      summary: ticket.summary,
      description: adf(ticket.description),
    });
    return created.key;
  }
  const requestTypeId = await pickRequestType(serviceDeskId);
  const created = await createRequest({
    serviceDeskId, requestTypeId, summary: ticket.summary, description: ticket.description,
  });
  return created.issueKey;
}

async function seedTickets(from, count) {
  const log = [];
  const serviceDeskId = await getSeedValue('servicedesk:id');
  if (!serviceDeskId) throw new Error('Run the "customers" step first');
  const supportProject = await getProject(SUPPORT_PROJECT);
  const orgField = await findOrganizationField();

  const batch = TICKETS.slice(from, from + count);
  for (const ticket of batch) {
    const already = await getSeedValue(`sup:${ticket.id}`);
    if (already) { log.push(`${already} already seeded`); continue; }

    const key = await createSupportTicket(ticket, { serviceDeskId, supportProject });
    await setSeedValue(`sup:${ticket.id}`, key);

    // Labels make the org visible even if the organization field can't be set.
    await editIssue(key, { update: { labels: [{ add: 'ripple-seed' }, { add: `org-${slugify(ticket.org)}` }] } });
    const orgId = await getSeedValue(`org:${slugify(ticket.org)}`);
    const orgResult = await setOrganization(key, orgField, orgId);
    log.push(`Created ${key} for ${ticket.org}: ${orgResult}`);
  }
  const next = from + count;
  return { done: next >= TICKETS.length, next, log };
}

// ---------- Step 4: link tickets to engineering work (signal 1) ----------

async function seedLinks() {
  const log = [];
  for (const ticket of TICKETS.filter((t) => t.linkTo)) {
    const linkKey = `link:${ticket.id}:${ticket.linkTo}`;
    if (await getSeedValue(linkKey)) { log.push(`${ticket.id} link already seeded`); continue; }
    const supKey = await getSeedValue(`sup:${ticket.id}`);
    const payKey = await getSeedValue(`pay:${ticket.linkTo}`);
    if (!supKey || !payKey) { log.push(`Skipped ${ticket.id}: run earlier steps first`); continue; }
    await linkIssues(supKey, payKey, 'Relates');
    await setSeedValue(linkKey, 'yes');
    log.push(`Linked ${supKey} relates to ${payKey}`);
  }
  return { done: true, log };
}

// ---------- Phase 3 demo: post-release tickets (one per call) ----------

/**
 * Creates one "after the release" ticket. The organization is set BEFORE labels,
 * so the ticket trigger sees the real customer name when it checks for regressions.
 */
async function seedAftershock(from) {
  const ticket = AFTERSHOCK[from];
  if (!ticket) return { done: true, log: [] };
  const already = await getSeedValue(`after:${ticket.id}`);
  if (already) return { done: from + 1 >= AFTERSHOCK.length, next: from + 1, log: [`${already} already created`] };

  const supportProject = await getProject(SUPPORT_PROJECT);
  const serviceDeskId = await getSeedValue('servicedesk:id');
  const key = await createSupportTicket(ticket, { serviceDeskId, supportProject });
  await setSeedValue(`after:${ticket.id}`, key);
  const orgResult = await setOrganization(key, await findOrganizationField(), await getSeedValue(`org:${slugify(ticket.org)}`));
  await editIssue(key, { update: { labels: [{ add: 'ripple-seed' }, { add: `org-${slugify(ticket.org)}` }] } });
  return { done: from + 1 >= AFTERSHOCK.length, next: from + 1, log: [`Created ${key} for ${ticket.org}: ${ticket.summary} (${orgResult})`] };
}
