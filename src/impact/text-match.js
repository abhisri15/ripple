/**
 * Matcher stage 1: a fast keyword shortlist (BM25-style scoring).
 * It is deliberately generous: its job is to pick ~6 plausible tickets per change
 * out of hundreds, so the (slower, smarter) LLM judge only looks at a few.
 */

const STOPWORDS = new Set(
  ('a an and are as at be been but by can could did do does for from has have how i in into is it its ' +
    'last look looks me my no not of on or our out so than that the their them they this to too was ' +
    'we were what when where which while who why will with you your since yesterday run instead after ' +
    'before staff employees people get got getting want wants seems')
    .split(' ')
);

// Different words customers and engineers use for the same thing -> one canonical token.
const SYNONYMS = {
  overnight: 'night', nights: 'night', nightshift: 'night', nocturnal: 'night',
  ot: 'overtime',
  minutes: 'minute', min: 'minute', mins: 'minute',
  rounding: 'round', rounded: 'round', rounds: 'round',
  crossing: 'cross', crosses: 'cross', crossed: 'cross',
  shifts: 'shift',
  payslips: 'payslip', slip: 'payslip', slips: 'payslip',
  vacation: 'holiday', leave: 'holiday',
  lower: 'low', less: 'low', underpaid: 'low', short: 'low',
  slow: 'speed', forever: 'speed', faster: 'speed', timeout: 'speed', times: 'speed',
  premium: 'multiplier', rate: 'multiplier',
  split: 'split', splitting: 'split', splits: 'split',
  // Website words: the same action written different ways.
  approved: 'approve', approving: 'approve', approval: 'approve', approves: 'approve',
  clicking: 'click', clicked: 'click', clicks: 'click',
  buttons: 'button', pages: 'page', days: 'day',
};

/** Lower-case, split into words, drop filler words, crude stemming, map synonyms. */
export function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w))
    .map((w) => SYNONYMS[w] || w)
    .map((w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
    .map((w) => SYNONYMS[w] || w);
}

/**
 * Rank tickets for one change.
 * @param change  { text }               the engineering change (summary + description)
 * @param tickets [{ issue_key, summary, body }]
 * @returns       [{ ticket, score, sharedTerms }] best first, only score > 0
 */
export function shortlist(change, tickets, limit = 6) {
  const docs = tickets.map((t) => ({ ticket: t, terms: tokenize(`${t.summary} ${t.summary} ${t.body}`) }));
  const n = docs.length || 1;
  const avgLen = docs.reduce((sum, d) => sum + d.terms.length, 0) / n || 1;

  // Inverse document frequency: rare words count more.
  const df = {};
  for (const d of docs) for (const term of new Set(d.terms)) df[term] = (df[term] || 0) + 1;
  const idf = (term) => Math.log(1 + (n - (df[term] || 0) + 0.5) / ((df[term] || 0) + 0.5));

  const queryTerms = [...new Set(tokenize(change.text))];
  const k1 = 1.2;
  const b = 0.75;

  return docs
    .map((d) => {
      let score = 0;
      const shared = [];
      for (const term of queryTerms) {
        const tf = d.terms.filter((t) => t === term).length;
        if (tf === 0) continue;
        shared.push(term);
        score += idf(term) * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * d.terms.length) / avgLen)));
      }
      return { ticket: d.ticket, score: Number(score.toFixed(3)), sharedTerms: shared };
    })
    .filter((r) => r.score > 0)
    .sort((a, b2) => b2.score - a.score)
    .slice(0, limit);
}
