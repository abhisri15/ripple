// Fake Forge LLM. Deterministic answers per prompt type; `llm.down = true` simulates an outage.
export const llm = { down: false, calls: 0 };

// Which unlinked ticket "really" matches which change (what Claude found on the real site).
const MATCHES = { 'PAY-1': ['SUP-3'], 'PAY-2': ['SUP-5'], 'PAY-3': ['SUP-8'] };

export async function askJson(prompt) {
  llm.calls += 1;
  if (llm.down) throw new Error('LLM unavailable');
  if (prompt.includes('NEW TICKET')) {
    const unrelated = /CSV|export/i.test(prompt.split('NEW TICKET')[1]);
    return unrelated
      ? { change: null, related: false, confidence: 0.1, reason: 'A feature request, not caused by the release' }
      : { change: 'PAY-3', related: true, confidence: 0.85, reason: 'Cross-midnight hours split wrongly after the refactor' };
  }
  if (prompt.includes('brief customer support agents')) {
    return { summary: 'v4.2 fixes night overtime and changes rounding.', changes: [
      { key: 'PAY-1', plain: 'Night overtime at 1.5x', whatToSay: 'Fixed in v4.2.' },
      { key: 'PAY-2', plain: 'Overtime to the minute', whatToSay: 'Totals may differ slightly.' },
      { key: 'PAY-3', plain: 'Internal change', whatToSay: 'Watch for hours on the wrong day; escalate.' },
    ] };
  }
  const org = (prompt.match(/(?:Customer: |customer )([A-Z][^.\n]*?)(?:\.|\n)/) || [])[1] || 'Customer';
  if (prompt.includes('is now LIVE')) return { subject: 'v4.2 is live', text: `Hi ${org} team,\n\nIt is live.` };
  return { subject: `v4.2 update for ${org}`, text: `Hi ${org} team,\n\nGood news.\n\nAcme Payroll Support` };
}
export const askText = async (prompt) => JSON.stringify(await askJson(prompt));
export const parseJson = (text) => JSON.parse(text);

// Matcher stage 2 (llm-judge.js).
export async function judgeCandidates(change, candidates) {
  llm.calls += 1;
  if (llm.down) throw new Error('LLM unavailable');
  return candidates.map((c) => {
    const related = (MATCHES[change.key] || []).includes(c.ticket.issue_key);
    return { ticketKey: c.ticket.issue_key, related, confidence: related ? 0.9 : 0.2, reason: related ? 'Same problem' : 'Different problem' };
  });
}
