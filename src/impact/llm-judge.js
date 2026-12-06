import { chat } from '@forge/llm';
import { RIPPLE_MODEL } from '../spikes/llm-check';

/**
 * Matcher stage 2: the LLM reads the change and the shortlisted tickets and decides,
 * for each ticket, whether the customer's problem is really about this change.
 * Similar words are not enough: "overtime rounding" and "night overtime rate" are different problems.
 */

function buildPrompt(change, candidates) {
  const ticketLines = candidates
    .map((c) => `- ${c.ticket.issue_key}: ${c.ticket.summary}. ${String(c.ticket.body || '').slice(0, 400)}`)
    .join('\n');
  return [
    'You match customer support tickets to an engineering change in payroll software.',
    'A ticket is RELATED only if the customer is describing the same behaviour this change fixes, adds or alters.',
    'Sharing a topic word (like "overtime") is NOT enough if the actual problem is different.',
    '',
    `ENGINEERING CHANGE ${change.key}: ${change.summary}`,
    `Details: ${String(change.description || '').slice(0, 800)}`,
    '',
    'CUSTOMER TICKETS:',
    ticketLines,
    '',
    'Reply with JSON only, no other text, in exactly this shape:',
    '{"matches":[{"ticket":"SUP-1","related":true,"confidence":0.9,"reason":"max 15 words"}]}',
    'Include every ticket listed above exactly once. confidence is between 0 and 1.',
  ].join('\n');
}

/** Pull the first {...} JSON object out of the model's reply (models sometimes add prose or ``` fences). */
function parseJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('No JSON in model reply');
  return JSON.parse(text.slice(start, end + 1));
}

/**
 * @returns [{ ticketKey, related, confidence, reason }] for the given candidates.
 * Throws on LLM/parse failure so the caller can fall back to keyword scores.
 */
export async function judgeCandidates(change, candidates) {
  if (candidates.length === 0) return [];
  const response = await chat({
    model: RIPPLE_MODEL,
    messages: [{ role: 'user', content: buildPrompt(change, candidates) }],
  });
  const content = response?.choices?.[0]?.message?.content;
  const text = Array.isArray(content) ? content.map((c) => c.text || '').join('') : String(content || '');
  const parsed = parseJson(text);
  const known = new Set(candidates.map((c) => c.ticket.issue_key));
  return (parsed.matches || [])
    .filter((m) => known.has(m.ticket))
    .map((m) => ({
      ticketKey: m.ticket,
      related: Boolean(m.related),
      confidence: Math.max(0, Math.min(1, Number(m.confidence) || 0)),
      reason: String(m.reason || '').slice(0, 160),
    }));
}
