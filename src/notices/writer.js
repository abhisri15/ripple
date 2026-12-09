import { loadChanges } from '../impact/engine';
import { askJson } from '../lib/llm';
import { slugify } from '../lib/text';
import { getReleaseImpact, listNotices, saveNotice } from '../storage/db';

/**
 * Notice writer: turns a stored impact analysis into words.
 *   - one customer notice per affected customer (good news + heads-ups, in their language)
 *   - one support briefing per release (what changed, what to say, who to expect)
 * "At risk" is internal: it goes into the briefing, never into a customer notice.
 * Drafts are only drafts: a human edits and approves them before anything is sent.
 */

const COMPANY = 'Acme Payroll';

export const noticeId = (releaseId, org) => `${releaseId}:${slugify(org)}`.slice(0, 64);
export const briefingId = (releaseId) => `${releaseId}:briefing`;

const unique = (items) => [...new Set(items)];

// ---------- customer notice ----------

function customerPrompt(customer, release, changeByKey) {
  const good = customer.waiting.map((w) => {
    const ch = changeByKey[w.change] || {};
    return `- Their ticket ${w.ticket} is addressed by: ${ch.summary}. ${String(ch.description || '').slice(0, 300)}`;
  });
  const heads = customer.behaviour.map((b) => {
    const ch = changeByKey[b.change] || {};
    return `- ${b.product}: ${ch.summary}. ${String(ch.description || '').slice(0, 300)}`;
  });
  return [
    `You write short, warm, plain-English release notices from ${COMPANY} (payroll software) to a business customer.`,
    `Customer: ${customer.org}`,
    `Release: ${release.name}, going live on ${release.releaseDate || 'the next release date'}.`,
    '',
    'GOOD NEWS (problems they reported that this release fixes, with their ticket numbers):',
    good.length ? good.join('\n') : '- none',
    'HEADS-UP (things that will work differently for them):',
    heads.length ? heads.join('\n') : '- none',
    '',
    'Rules:',
    `- At most 150 words. Start with "Hi ${customer.org} team," and end with "${COMPANY} Support".`,
    '- Mention their ticket numbers (like SUP-3) so they recognise them.',
    '- NEVER mention internal keys like PAY-1, labels, or words like "refactor" or "risky".',
    '- For heads-ups, say what changes and what they may notice (for example totals differing slightly).',
    '- Do not promise anything that is not stated above.',
    'Reply with JSON only: {"subject":"at most 10 words","text":"the message, paragraphs separated by blank lines"}',
  ].join('\n');
}

/** Used when the LLM is unavailable: a plain but correct notice. */
function customerTemplate(customer, release, changeByKey) {
  const parts = [`Hi ${customer.org} team,`];
  if (customer.waiting.length) {
    parts.push(
      `Good news: release ${release.name} (going live ${release.releaseDate || 'soon'}) fixes what you reported:\n` +
      customer.waiting.map((w) => `- ${w.ticket}: ${changeByKey[w.change]?.summary || 'fixed'}`).join('\n')
    );
  }
  if (customer.behaviour.length) {
    parts.push(
      'Heads-up, these will work a little differently:\n' +
      customer.behaviour.map((b) => `- ${b.product}: ${changeByKey[b.change]?.summary || 'updated'}`).join('\n')
    );
  }
  parts.push(`${COMPANY} Support`);
  return { subject: `What release ${release.name} means for you`, text: parts.join('\n\n') };
}

async function draftCustomerNotice(customer, release, changeByKey) {
  let draft;
  let method = 'llm';
  try {
    const reply = await askJson(customerPrompt(customer, release, changeByKey));
    if (!reply.subject || !reply.text) throw new Error('Missing subject or text');
    draft = { subject: String(reply.subject).slice(0, 120), text: String(reply.text).slice(0, 3000) };
  } catch (error) {
    console.warn(`Notice LLM failed for ${customer.org}: ${error.message}`);
    draft = customerTemplate(customer, release, changeByKey);
    method = 'template';
  }
  return {
    ...draft,
    method,
    keyAccount: customer.keyAccount,
    groups: customer.groups,
    tickets: unique(customer.waiting.map((w) => w.ticket)), // where "Send" will post it
    sentTo: [],
    sentAt: null,
  };
}

// ---------- support briefing ----------

function briefingPrompt(release, changes) {
  const lines = changes.map((c) =>
    `- ${c.key} [${c.type}, ${c.product || 'no product'}]: ${c.summary}. ${String(c.description || '').slice(0, 300)}`);
  return [
    `You brief customer support agents about release ${release.name} of ${COMPANY}, going live ${release.releaseDate || 'soon'}.`,
    'CHANGES:',
    lines.join('\n'),
    '',
    'Reply with JSON only:',
    '{"summary":"2 short sentences for agents","changes":[{"key":"PAY-1","plain":"what changes, in customer words, max 20 words","whatToSay":"what to tell a customer who asks, max 30 words"}]}',
    'Include every change exactly once. For a "risky" internal change, "plain" should say it is an internal change',
    'and "whatToSay" should list the symptoms to watch for and say to escalate to engineering.',
  ].join('\n');
}

/** Deterministic part of the briefing: who to expect, and what to do about them. */
function expectList(customers) {
  return customers.map((c) => {
    const actions = [];
    if (c.atRisk.length) actions.push(c.keyAccount ? 'Check in proactively after release' : 'Watch for new tickets after release');
    if (c.behaviour.length) actions.push('Expect questions; explain the change');
    if (c.waiting.length) actions.push('Confirm the fix with them once live');
    return {
      org: c.org, keyAccount: c.keyAccount, groups: c.groups,
      tickets: unique(c.waiting.map((w) => w.ticket)), actions,
    };
  });
}

async function draftBriefing(release, changes, customers) {
  let ai = {};
  let method = 'llm';
  try {
    ai = await askJson(briefingPrompt(release, changes));
  } catch (error) {
    console.warn(`Briefing LLM failed: ${error.message}`);
    method = 'template';
  }
  const aiByKey = Object.fromEntries((ai.changes || []).map((c) => [c.key, c]));
  return {
    method,
    releaseName: release.name,
    releaseDate: release.releaseDate || null,
    summary: ai.summary || `${release.name} ships ${changes.length} changes affecting ${customers.length} customers.`,
    changes: changes.map((c) => ({
      key: c.key, summary: c.summary, type: c.type, product: c.product,
      plain: aiByKey[c.key]?.plain || c.summary,
      whatToSay: aiByKey[c.key]?.whatToSay || '',
    })),
    expect: expectList(customers),
  };
}

// ---------- entry point ----------

/**
 * Draft (or re-draft) every notice for a release from its latest stored impact analysis.
 * Notices already sent are kept as they are.
 */
export async function draftNotices({ versionId, asApp = false }) {
  const customers = await getReleaseImpact(versionId);
  if (customers.length === 0) throw new Error('No impact analysis stored for this release yet. Run "Analyze impact" first.');
  const { version, changes } = await loadChanges(versionId, asApp);
  const release = { id: version.id, name: version.name, releaseDate: version.releaseDate };
  const changeByKey = Object.fromEntries(changes.map((c) => [c.key, c]));

  const existing = await listNotices(release.id);
  const alreadySent = new Set(existing.filter((n) => n.status === 'sent').map((n) => n.id));

  // Customers who need a notice: anything to tell them (at_risk alone stays internal).
  const toWrite = customers.filter((c) => (c.waiting.length || c.behaviour.length) && !alreadySent.has(noticeId(release.id, c.org)));

  // All LLM calls in parallel: one per customer + the briefing.
  const [briefing, ...notices] = await Promise.all([
    draftBriefing(release, changes, customers),
    ...toWrite.map((c) => draftCustomerNotice(c, release, changeByKey)),
  ]);

  await saveNotice({ id: briefingId(release.id), releaseId: release.id, org: '*', kind: 'briefing', status: 'draft', content: briefing });
  for (let i = 0; i < toWrite.length; i += 1) {
    await saveNotice({
      id: noticeId(release.id, toWrite[i].org), releaseId: release.id, org: toWrite[i].org,
      kind: 'customer', status: 'draft', content: notices[i],
    });
  }
  return listNotices(release.id);
}

// ---------- "it's live" notices (Phase 3) ----------

export const liveNoticeId = (releaseId, org) => `${releaseId}:live:${slugify(org)}`.slice(0, 64);

function livePrompt(customer, release, changeByKey) {
  const fixes = customer.waiting.map((w) => `- Their ticket ${w.ticket}: ${changeByKey[w.change]?.summary || ''}`);
  return [
    `Write a very short message from ${COMPANY} Support to the business customer ${customer.org}.`,
    `Release ${release.name} is now LIVE. It includes the fixes for what they reported:`,
    fixes.join('\n'),
    'Rules: at most 80 words, warm and plain. Mention their ticket numbers. Ask them to reply if anything still looks wrong.',
    'NEVER mention internal keys like PAY-1. No promises beyond what is stated.',
    'Reply with JSON only: {"subject":"at most 8 words","text":"the message, paragraphs separated by blank lines"}',
  ].join('\n');
}

/**
 * When a release goes live: draft a short "it's live" note for every customer who was waiting for it.
 * Still drafts: a human sends them from the Ripple impact page.
 */
export async function draftLiveNotices({ versionId, asApp = true }) {
  const customers = (await getReleaseImpact(versionId)).filter((c) => c.waiting.length > 0);
  const { version, changes } = await loadChanges(versionId, asApp);
  const release = { id: version.id, name: version.name };
  const changeByKey = Object.fromEntries(changes.map((c) => [c.key, c]));
  const existing = new Set((await listNotices(release.id)).map((n) => n.id));
  const todo = customers.filter((c) => !existing.has(liveNoticeId(release.id, c.org)));

  const drafts = await Promise.all(todo.map(async (c) => {
    try {
      const reply = await askJson(livePrompt(c, release, changeByKey));
      if (!reply.subject || !reply.text) throw new Error('Missing subject or text');
      return { subject: String(reply.subject).slice(0, 120), text: String(reply.text).slice(0, 2000), method: 'llm' };
    } catch (error) {
      console.warn(`Live notice LLM failed for ${c.org}: ${error.message}`);
      const tickets = unique(c.waiting.map((w) => w.ticket)).join(', ');
      return {
        subject: `${release.name} is live`,
        text: `Hi ${c.org} team,\n\n${release.name} is now live, including the fixes for ${tickets}. If anything still looks wrong, just reply here.\n\n${COMPANY} Support`,
        method: 'template',
      };
    }
  }));

  for (let i = 0; i < todo.length; i += 1) {
    await saveNotice({
      id: liveNoticeId(release.id, todo[i].org), releaseId: release.id, org: todo[i].org, kind: 'live', status: 'draft',
      content: {
        ...drafts[i], keyAccount: todo[i].keyAccount, groups: ['live'],
        tickets: unique(todo[i].waiting.map((w) => w.ticket)), sentTo: [], sentAt: null,
      },
    });
  }
  return todo.length;
}

// ---------- "it's fixed" notices (closing the loop on a regression) ----------

export const fixedNoticeId = (releaseId, org) => `${releaseId}:fixed:${slugify(org)}`.slice(0, 64);

function fixedPrompt(org, tickets, releaseName) {
  return [
    `Write a very short message from ${COMPANY} Support to the business customer ${org}.`,
    `After release ${releaseName}, they reported a problem in ticket(s) ${tickets.join(', ')}.`,
    'Our engineering team has now fixed the cause.',
    'Rules: at most 80 words, warm and plain. Apologise once, briefly. Mention their ticket numbers.',
    'Say support will confirm on the ticket once the fix is live for them. Give NO dates and NO internal keys like PAY-6.',
    'Reply with JSON only: {"subject":"at most 8 words","text":"the message, paragraphs separated by blank lines"}',
  ].join('\n');
}

/**
 * A regression bug Ripple raised was resolved: draft an "it's fixed" note for each customer who reported it.
 * Drafts only, like every other notice. Returns how many were drafted.
 */
export async function draftFixedNotices({ alert, ticketsByOrg, releaseName }) {
  const existing = new Set((await listNotices(alert.releaseId)).map((n) => n.id));
  const todo = Object.entries(ticketsByOrg).filter(([org]) => !existing.has(fixedNoticeId(alert.releaseId, org)));
  const drafts = await Promise.all(todo.map(async ([org, tickets]) => {
    try {
      const reply = await askJson(fixedPrompt(org, tickets, releaseName));
      if (!reply.subject || !reply.text) throw new Error('Missing subject or text');
      return { subject: String(reply.subject).slice(0, 120), text: String(reply.text).slice(0, 2000), method: 'llm' };
    } catch (error) {
      console.warn(`Fixed notice LLM failed for ${org}: ${error.message}`);
      return {
        subject: `Update on ${tickets.join(', ')}`,
        text: `Hi ${org} team,\n\nSorry for the trouble with ${tickets.join(', ')}. Our engineers have fixed the cause, and we will confirm here once the fix is live for you.\n\n${COMPANY} Support`,
        method: 'template',
      };
    }
  }));
  for (let i = 0; i < todo.length; i += 1) {
    const [org, tickets] = todo[i];
    await saveNotice({
      id: fixedNoticeId(alert.releaseId, org), releaseId: alert.releaseId, org, kind: 'fixed', status: 'draft',
      content: { ...drafts[i], keyAccount: false, groups: ['fixed'], tickets, sentTo: [], sentAt: null, alertKey: alert.alertKey },
    });
  }
  return todo.length;
}
