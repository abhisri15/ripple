// Fake Jira content built from the real demo data, so tests and the demo never drift apart.
import { ENGINEERING, ORGS, RELEASE, TICKETS } from '../../src/seed/demo-data';

const adf = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

export const RELEASE_ID = '10100';
export const payKey = Object.fromEntries(ENGINEERING.map((e, i) => [e.id, `PAY-${i + 1}`]));
export const supKey = Object.fromEntries(TICKETS.map((t, i) => [t.id, `SUP-${i + 1}`]));

export const version = { id: RELEASE_ID, name: RELEASE.name, releaseDate: '2026-12-08', released: false };

export const payIssues = () => ENGINEERING.filter((e) => e.inRelease).map((e) => ({
  id: String(66400 + Number(payKey[e.id].split('-')[1])),
  key: payKey[e.id],
  fields: {
    summary: e.summary,
    description: adf(e.description),
    labels: ['ripple-seed', `area-${e.area}`, `change-${e.change}`],
    status: { name: 'Backlog' },
    assignee: e.change === 'risky' ? { accountId: 'acc-shift-team' } : null,
    fixVersions: [{ id: RELEASE_ID, name: RELEASE.name }],
    issuelinks: TICKETS.filter((t) => t.linkTo === e.id).map((t) => ({ outwardIssue: { key: supKey[t.id] } })),
  },
}));

export const ticketRows = () => TICKETS.map((t) => ({
  issue_key: supKey[t.id], org_name: t.org, summary: t.summary, body: t.description, created_at: 1,
}));

export const orgProductRows = () => ORGS.flatMap((o) => o.products.map((product) => ({ org_name: o.name, product })));
export const orgProfileRows = () => ORGS.map((o) => ({ org_name: o.name, key_account: o.keyAccount ? 1 : 0 }));
