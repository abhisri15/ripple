import { Queue, InvocationError, InvocationErrorCode } from '@forge/events';
import { createProject, findProject } from '../lib/atlassian/jira';
import { runAsApp } from '../lib/atlassian/app-context';
import { runSeedStep } from '../seed/seeder';
import { RELEASE } from '../seed/demo-data';
import { reindexSupportTickets } from '../indexing/tickets';
import { analyzeRelease } from '../impact/engine';
import { draftNotices } from '../notices/writer';
import { getAppState, getSeedValue, setAppState } from '../storage/db';
import { ensureSchema } from '../storage/schema';
import { adoptExistingDemoData } from './adopt';

/**
 * First-run demo setup.
 *
 * When Ripple is installed on a fresh site (for example a judge's hackathon site), nobody should
 * have to create Jira spaces or click "Load demo data". The install trigger queues this job, and
 * the job prepares everything so Ripple's pages are full when someone opens them:
 *
 *   projects  -> create PAY (company-managed Kanban software) and SUP (Customer Service Management,
 *                or Jira Service Management on a site without CSM)
 *   seed      -> Ripple's fictional demo data (release v4.2, PAY issues, 5 customers, 8 tickets, links);
 *                demo issues already in Jira (e.g. after a reinstall) are re-adopted, never duplicated
 *   index     -> index the seeded customer tickets
 *   analyze   -> analyse release v4.2 (who it affects and why)
 *   notices   -> draft the support briefing and the customer notices (NEVER sent automatically)
 *
 * Why a queue (Forge async events) and not the install trigger itself: the trigger must finish
 * quickly, and right after install the app may not have its permissions yet. A queued job can wait,
 * run for up to 15 minutes, and retry.
 *
 * Safety:
 *  - Existing projects are never changed. If PAY or SUP is taken by a different project, setup
 *    stops with a clear error instead of touching it.
 *  - Every step is idempotent (the seeder records what it created), and progress is saved after
 *    each step, so a retry resumes where it stopped and never duplicates data.
 *  - Once setup is "done", it never runs again (upgrades don't trigger it).
 */

export const SETUP_QUEUE = 'ripple-demo-setup';
const STATE_KEY = 'demo-setup';
const STEPS = ['projects', 'seed', 'index', 'analyze', 'notices'];
const MAX_RETRIES = 8; // with the 60-120 s waits below, roughly 15 minutes of retrying

/** The two demo spaces. `name` + `projectTypeKey` decide whether an existing project is "ours". */
const PROJECTS = [
  {
    key: 'PAY',
    name: 'Payroll Engine',
    description: 'Ripple demo: fictional engineering space for the Acme Payroll product.',
    projectTypeKey: 'software',
    projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic', // company-managed Kanban
  },
  {
    key: 'SUP',
    name: 'Acme Support',
    description: 'Ripple demo: fictional customer support space (Customer Service Management).',
    projectTypeKey: 'customer_service',
    projectTemplateKey: 'com.atlassian.jcs:customer-service-management',
    // A site without Customer Service Management can't create that type. Ripple works with a classic
    // Jira Service Management space too, so setup falls back to JSM's customer service template.
    fallback: { projectTypeKey: 'service_desk', projectTemplateKey: 'com.atlassian.servicedesk:simplified-external-service-desk' },
  },
];

/** A problem a retry can't fix (for example a project key that belongs to someone else). */
class SetupError extends Error {}

// ---------- state ----------

export const getSetupState = async () => (await getAppState(STATE_KEY)) || { status: 'not_started' };

async function saveState(changes) {
  const next = { ...(await getSetupState()), ...changes, updatedAt: new Date().toISOString() };
  await setAppState(STATE_KEY, next);
  return next;
}

// ---------- starting the job ----------

/**
 * Queue the setup job. Called by the install trigger, or by "Run demo setup" in Ripple Lab.
 * @param leadAccountId  who becomes project lead of PAY/SUP (Jira requires a lead): the installer
 * @param force          run again even after a failure (a finished setup is never re-run)
 */
export async function queueDemoSetup({ leadAccountId, reason, force = false }) {
  const state = await getSetupState();
  if (state.status === 'done') return { queued: false, state };
  if (['queued', 'running'].includes(state.status) && !force) return { queued: false, state };

  const next = await saveState({
    status: 'queued',
    reason,
    leadAccountId: leadAccountId || state.leadAccountId || null,
    error: null,
    queuedAt: new Date().toISOString(),
  });
  // A short delay gives Jira time to finish granting the app's permissions after install.
  // Concurrency limit 1: an install-time run and a manual "Run demo setup" can never seed at the same time.
  await new Queue({ key: SETUP_QUEUE }).push({
    body: { reason },
    delayInSeconds: reason === 'install' ? 30 : 0,
    concurrency: { key: 'demo-setup', limit: 1 },
  });
  return { queued: true, state: next };
}

// ---------- the steps ----------

/** The project types Ripple accepts for a demo space (its own type, plus the fallback type if any). */
const allowedTypes = (spec) => [spec.projectTypeKey, spec.fallback?.projectTypeKey].filter(Boolean);

/** Is an existing project the one Ripple's demo would have created? (same name, an accepted type) */
const isOurs = (existing, spec) => existing.name === spec.name && allowedTypes(spec).includes(existing.projectTypeKey);

/** Jira's 400 says the key or name is taken (another template won't help with that). */
const isClash = (message) => /projectKey|project key|projectName|name already/i.test(message);

/** Turn Jira's refusal into a message a person can act on. */
function explainCreateError(spec, message) {
  if (/projectKey|project key/i.test(message)) {
    return `Jira won't create ${spec.key}: the key is taken (${message}). A deleted project keeps its key while it ` +
      'sits in Jira\'s trash: delete it permanently (Jira settings > Spaces > Trash), then click "Run demo setup" in Ripple Lab.';
  }
  if (isClash(message)) {
    return `Jira won't create ${spec.key}: a project named "${spec.name}" already exists under another key (${message}). ` +
      'Rename or permanently delete it, then click "Run demo setup" in Ripple Lab.';
  }
  return `Could not create ${spec.key}: ${message}. Ripple needs Jira Software plus Customer Service Management ` +
    'or Jira Service Management on the site (a Forge demo site has all of them).';
}

/**
 * Create one demo space. Tries the main template, then the fallback template (SUP only) if Jira
 * refuses the first one for a reason other than a key/name clash. Returns the spec that worked.
 */
async function createDemoProject(spec, leadAccountId) {
  const attempts = [spec, ...(spec.fallback ? [{ ...spec, ...spec.fallback }] : [])];
  let refusal = '';
  for (const attempt of attempts) {
    try {
      await createProject({ ...attempt, leadAccountId });
      return attempt;
    } catch (error) {
      if (!/HTTP 400/.test(error.message)) throw error; // 401/403 right after install, 429, 5xx: worth a retry
      refusal = error.message;
      if (isClash(refusal)) break;
    }
  }
  throw new SetupError(explainCreateError(spec, refusal));
}

/**
 * Make sure PAY and SUP exist.
 * All keys are checked BEFORE anything is created: if either key belongs to a different project,
 * setup stops without creating or changing anything.
 */
async function ensureProjects(leadAccountId) {
  const found = await Promise.all(PROJECTS.map((spec) => findProject(spec.key)));

  PROJECTS.forEach((spec, i) => {
    const existing = found[i];
    if (existing && !isOurs(existing, spec)) {
      throw new SetupError(
        `Project key ${spec.key} is already used by "${existing.name}" (${existing.projectTypeKey}). ` +
        `Ripple's demo needs ${spec.key} to be "${spec.name}" (${allowedTypes(spec).join(' or ')}), and it never changes ` +
        'existing projects. Use a fresh site, or free the key and click "Run demo setup" in Ripple Lab.'
      );
    }
  });

  const log = [];
  for (let i = 0; i < PROJECTS.length; i += 1) {
    const spec = PROJECTS[i];
    if (found[i]) { log.push(`${spec.key} already exists ("${found[i].name}"), using it`); continue; }
    if (!leadAccountId) {
      throw new SetupError('No project lead known. Click "Run demo setup" in Ripple Lab (you become the lead).');
    }
    const used = await createDemoProject(spec, leadAccountId);
    log.push(`Created ${spec.key} "${spec.name}"` +
      (used.projectTypeKey !== spec.projectTypeKey ? ' as a Jira Service Management space (no Customer Service Management on this site)' : ''));
  }
  return log;
}

/** Run one seeder step until it reports done (the ticket step works in batches). */
async function seedStep(step, log) {
  for (let from = 0, done = false; !done;) {
    const result = await runSeedStep(step, { from, count: 3 });
    log.push(...result.log);
    done = result.done;
    from = result.next || 0;
  }
}

async function releaseId() {
  const id = await getSeedValue(`version:${RELEASE.name}`);
  if (!id) throw new Error(`Release ${RELEASE.name} was not seeded yet`);
  return id;
}

const STEP_RUNNERS = {
  projects: async (state) => ensureProjects(state.leadAccountId),
  seed: async () => {
    // Reinstall-safe: adopt demo issues already in Jira so the seeder never duplicates them.
    const log = await adoptExistingDemoData();
    for (const step of ['engineering', 'customers', 'tickets', 'links']) await seedStep(step, log);
    return [log[0], ...log.slice(-2)];
  },
  index: async () => {
    const r = await reindexSupportTickets('SUP');
    return [`Indexed ${r.indexed} of ${r.found} SUP tickets`];
  },
  analyze: async () => {
    const impact = await analyzeRelease({ versionId: await releaseId(), useLlm: true, asApp: true });
    return [`${impact.release.name}: ${impact.totals.customers} customers affected`];
  },
  notices: async () => {
    const notices = await draftNotices({ versionId: await releaseId(), asApp: true });
    const drafts = notices.filter((n) => n.status === 'draft').length;
    const sentEarlier = notices.filter((n) => n.status === 'sent').length;
    return [`${drafts} drafts ready for review${sentEarlier ? ` (${sentEarlier} sent earlier, kept)` : ''}; nothing was sent`];
  },
};

/** Run every step not finished yet, saving progress after each one. */
async function runRemainingSteps() {
  let state = await saveState({ status: 'running', startedAt: (await getSetupState()).startedAt || new Date().toISOString() });
  const completed = new Set(state.completed || []);
  for (const step of STEPS) {
    if (completed.has(step)) continue;
    state = await saveState({ step });
    const log = await STEP_RUNNERS[step](state);
    completed.add(step);
    state = await saveState({ completed: [...completed], log: [...(state.log || []), ...log.map((l) => `${step}: ${l}`)].slice(-20) });
  }
  return saveState({ status: 'done', step: null, error: null, finishedAt: new Date().toISOString() });
}

// ---------- the queue consumer ----------

/**
 * Forge async-events consumer for the setup queue (see `consumer` in manifest.yml).
 * Transient failures are retried by returning an InvocationError; permanent ones stop with a message.
 */
export async function setupWorker(event) {
  await ensureSchema();
  const state = await getSetupState();
  if (state.status === 'done') return; // never redo a finished setup

  try {
    const final = await runAsApp(() => runRemainingSteps());
    console.log(`Ripple demo setup done: ${JSON.stringify(final.log || [])}`);
  } catch (error) {
    const retries = event?.retryContext?.retryCount || 0;
    const permanent = error instanceof SetupError || retries >= MAX_RETRIES;
    console.error(`Ripple demo setup failed at ${state.step || 'start'} (attempt ${retries + 1}): ${error.message}`);
    await saveState({ status: permanent ? 'failed' : 'retrying', error: error.message, attempts: retries + 1 });
    if (permanent) return;
    return new InvocationError({
      retryAfter: retries < 2 ? 60 : 120,
      retryReason: /HTTP 429/.test(error.message)
        ? InvocationErrorCode.FUNCTION_UPSTREAM_RATE_LIMITED
        : InvocationErrorCode.FUNCTION_RETRY_REQUEST,
      retryData: { step: state.step || null },
    });
  }
}
