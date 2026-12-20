import React, { useEffect, useState } from 'react';
import {
  Heading, Text, Strong, Em, Stack, Inline, Box, Lozenge, SectionMessage, DynamicTable, List, ListItem, Spinner, Button, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

/**
 * Ripple page inside a service space (SUP): the support team's home.
 * For every release Ripple knows: is it live, what to tell customers, who to expect, and what broke.
 */

const card = xcss({
  borderColor: 'color.border', borderWidth: 'border.width', borderStyle: 'solid', borderRadius: 'border.radius', padding: 'space.200',
});
const day = (ms) => new Date(ms).toLocaleDateString();

function status(r) {
  if (r.watch && r.watch.active) return { text: `Live · watching until ${day(r.watch.endsAt)}`, appearance: 'inprogress' };
  if (r.released) return { text: 'Released', appearance: 'success' };
  return { text: r.releaseDate ? `Ships ${r.releaseDate}` : 'Upcoming', appearance: 'new' };
}

const progress = ({ total, sent }, label) => (total ? `${label}: ${sent} of ${total} sent` : null);

const ReleaseCard = ({ r }) => {
  const s = status(r);
  const notices = [
    progress(r.notices.customer, 'Release notices'),
    progress(r.notices.live, "It's-live notes"),
    progress(r.notices.fixed, "It's-fixed notes"),
  ].filter(Boolean);

  return (
    <Box xcss={card}>
      <Stack space="space.200">
        <Inline space="space.100" alignBlock="center">
          <Heading as="h3">{r.name}</Heading>
          <Lozenge appearance={s.appearance}>{s.text}</Lozenge>
          {r.totals && <Text>{r.totals.customers} customers affected · {r.totals.keyAccounts} key accounts</Text>}
        </Inline>

        {r.alerts.map((a) => (a.fixed ? (
          <SectionMessage key={a.id} appearance="success" title={`Fixed: ${a.alertKey} (regression from ${a.change})`}>
            <Text>Engineering closed it. It was reported by {a.orgs.join(', ')} on {a.tickets.join(', ')}; "It's fixed" replies for them are drafted, waiting for approval.</Text>
          </SectionMessage>
        ) : (
          <SectionMessage key={a.id} appearance="error" title={`Regression: ${a.alertKey} (likely ${a.change}) · ${a.bugStatus}`}>
            <Text>Reported by {a.orgs.join(', ')} on {a.tickets.join(', ')}. Engineering has the bug; reply to these customers that it is being worked on.</Text>
          </SectionMessage>
        )))}
        {r.clusters.map((c) => (
          <SectionMessage key={c.id} appearance="warning" title={`Emerging issue: ${c.issueKeys.length} customers`}>
            <Text>"{c.label}" ({c.issueKeys.join(', ')}). Not explained by this release. Handle as a group.</Text>
          </SectionMessage>
        ))}
        {r.possible.length > 0 && (
          <Text>
            <Strong>Single reports to watch:</Strong>{' '}
            {r.possible.map((h) => `${h.issueKey} (${h.org}, likely ${h.change})`).join('; ')}
          </Text>
        )}

        {r.briefing ? (
          <Stack space="space.150">
            <Text>{r.briefing.summary}</Text>
            <DynamicTable
              head={{ cells: [{ key: 'c', content: 'Change' }, { key: 'p', content: 'In customer words' }, { key: 's', content: 'What to say' }] }}
              rows={r.briefing.changes.map((c) => ({
                key: c.key,
                cells: [
                  { key: 'c', content: <Text><Strong>{c.key}</Strong> ({c.type})</Text> },
                  { key: 'p', content: <Text>{c.plain}</Text> },
                  { key: 's', content: <Text>{c.whatToSay || '-'}</Text> },
                ],
              }))}
            />
            <Text><Strong>Customers to expect</Strong></Text>
            <List type="unordered">
              {r.briefing.expect.map((e) => (
                <ListItem key={e.org}>
                  <Text><Strong>{e.org}</Strong>{e.keyAccount ? ' ★' : ''}{e.tickets.length ? ` (${e.tickets.join(', ')})` : ''}: {e.actions.join('; ')}</Text>
                </ListItem>
              ))}
            </List>
          </Stack>
        ) : (
          <Text><Em>No briefing yet. It appears here once an engineer clicks "Draft notices with AI" on the release's Ripple impact page.</Em></Text>
        )}

        {notices.length > 0 && <Text><Em>{notices.join(' · ')}</Em></Text>}
      </Stack>
    </Box>
  );
};

export const SupportHome = () => {
  const [data, setData] = useState(null);
  const load = () => { setData(null); invoke('getSupportHome').then(setData); };
  useEffect(() => { load(); }, []);

  return (
    <Stack space="space.300">
      <Inline space="space.100" alignBlock="center">
        <Heading as="h2">Ripple for support: what's shipping, what to say, what broke</Heading>
        <Button appearance="subtle" onClick={load}>Refresh</Button>
      </Inline>
      <Text>Every release Ripple has analysed. Live releases first: that's where today's calls come from.</Text>
      {!data && <Spinner label="Loading releases" />}
      {data && !data.ok && <SectionMessage appearance="error"><Text>{data.error}</Text></SectionMessage>}
      {data && data.ok && data.releases.length === 0 && (
        <SectionMessage appearance="information">
          <Text>No releases analysed yet. Engineering runs "Analyze impact" on a release in its own space, and it shows up here.</Text>
        </SectionMessage>
      )}
      {data && data.ok && data.releases.map((r) => <ReleaseCard key={r.id} r={r} />)}
    </Stack>
  );
};
