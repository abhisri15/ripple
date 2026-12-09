import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Heading, Text, Strong, Em, Stack, Inline, Box, Select, LoadingButton, Lozenge, Badge,
  SectionMessage, DynamicTable, Spinner, Tooltip, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { NoticesSection } from './notices';
import { AfterRelease } from './after-release';
import { SupportHome } from './support-home';
import { SetupBanner } from './setup-status';

/**
 * Ripple page (in each space's sidebar). In engineering spaces: release impact.
 * In service spaces it becomes the support home (support-home.jsx).
 * Pick a release -> "Analyze impact" -> see which customers it affects and why,
 * before you ship it.
 */

const GROUPS = {
  waiting: { label: 'Waiting for this', appearance: 'success', help: 'Reported something this release fixes or delivers. Good news to send.' },
  behaviour: { label: 'Behaviour change', appearance: 'moved', help: 'Uses a product that will behave differently. Send a heads-up.' },
  at_risk: { label: 'At risk', appearance: 'removed', help: 'Uses a product getting a risky internal change. Watch closely after release.' },
};

const selectWidth = xcss({ width: '320px' });

const GroupLozenge = ({ group }) => <Lozenge appearance={GROUPS[group].appearance}>{GROUPS[group].label}</Lozenge>;

/** One plain-English line per reason a customer is affected. */
function reasons(c) {
  const lines = [];
  for (const w of c.waiting) {
    lines.push(w.via === 'linked'
      ? `${w.ticket} is linked to ${w.change}`
      : `${w.ticket} matches ${w.change} (${Math.round(w.confidence * 100)}%): ${w.reason}`);
  }
  for (const b of c.behaviour) lines.push(`Uses ${b.product}; ${b.change} changes its behaviour`);
  for (const r of c.atRisk) lines.push(`Uses ${r.product}; ${r.change} is a risky change`);
  return lines;
}

const StatBox = ({ label, value, appearance }) => (
  <Stack space="space.050">
    <Text><Strong>{label}</Strong></Text>
    {appearance ? <Lozenge appearance={appearance} isBold>{String(value)}</Lozenge> : <Badge>{value}</Badge>}
  </Stack>
);

/** Engineering face: pick a release and see who it affects. */
const EngineeringView = () => {
  const [releases, setReleases] = useState(null);
  const [selected, setSelected] = useState(null);
  const [impact, setImpact] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    invoke('listReleases').then((r) => {
      if (!r.ok) { setError(r.error); return; }
      const options = r.releases.map((v) => ({
        label: `${v.name}${v.released ? ' (released)' : v.releaseDate ? ` (due ${v.releaseDate})` : ''}`,
        value: v.id,
      }));
      setReleases(options);
      if (options.length > 0) setSelected(options[0]);
    });
  }, []);

  // Show the last analysis of the chosen release straight away (stored, no AI calls).
  useEffect(() => {
    if (!selected) return;
    setImpact(null);
    invoke('getLastImpact', { versionId: selected.value }).then((r) => {
      if (r.ok && r.impact) setImpact(r.impact);
    });
  }, [selected && selected.value]);

  const analyze = async () => {
    if (!selected) return;
    setBusy(true);
    setError(null);
    const r = await invoke('analyzeRelease', { versionId: selected.value });
    if (r.ok) setImpact(r.impact); else setError(r.error);
    setBusy(false);
  };

  if (!releases && !error) return <Spinner label="Loading releases" />;

  const customerRows = (impact?.customers || []).map((c) => ({
    key: c.org,
    cells: [
      { key: 'org', content: <Text><Strong>{c.org}</Strong>{c.keyAccount ? ' ★ key account' : ''}</Text> },
      { key: 'groups', content: <Inline space="space.050">{c.groups.map((g) => <GroupLozenge key={g} group={g} />)}</Inline> },
      { key: 'why', content: <Stack space="space.025">{reasons(c).map((line) => <Text key={line}>{line}</Text>)}</Stack> },
      { key: 'score', content: <Badge>{c.score}</Badge> },
    ],
  }));

  const changeRows = (impact?.changes || []).map((ch) => ({
    key: ch.key,
    cells: [
      { key: 'key', content: <Text><Strong>{ch.key}</Strong> {ch.summary}</Text> },
      { key: 'type', content: <Text>{ch.type}{ch.product ? ` · ${ch.product}` : ''}</Text> },
      {
        key: 'tickets',
        content: (
          <Stack space="space.025">
            {ch.linked.map((l) => <Text key={l.ticket}>{l.ticket} ({l.org}) linked</Text>)}
            {ch.matched.map((m) => <Text key={m.ticket}>{m.ticket} ({m.org}) found by meaning, {Math.round(m.confidence * 100)}%</Text>)}
            {ch.linked.length + ch.matched.length === 0 && <Text>None</Text>}
          </Stack>
        ),
      },
      { key: 'deployed', content: <Lozenge appearance={ch.deployed.startsWith('deployed') || ch.deployed === 'released in Jira' ? 'success' : 'default'}>{ch.deployed}</Lozenge> },
    ],
  }));

  return (
    <Stack space="space.300">
      <Heading as="h2">Ripple: who will this release affect?</Heading>
      <Text>Pick a release and analyse it before you ship. Ripple combines linked support tickets, tickets it finds by meaning (AI), and which customers use each product.</Text>

      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}

      <Inline space="space.200" alignBlock="end">
        <Box xcss={selectWidth}>
          <Select
            inputId="release"
            options={releases || []}
            value={selected}
            onChange={(option) => setSelected(option)}
            placeholder="Choose a release"
          />
        </Box>
        <LoadingButton appearance="primary" isLoading={busy} isDisabled={!selected} onClick={analyze}>
          {impact ? 'Analyze again' : 'Analyze impact'}
        </LoadingButton>
      </Inline>
      {impact && (
        <Text><Em>Last analysed {new Date(impact.generatedAt).toLocaleString()}. Analyze again after tickets or customers change.</Em></Text>
      )}
      {selected && !impact && !busy && (
        <SectionMessage appearance="information">
          <Text>Not analysed yet. Click Analyze impact: Ripple reads the release's changes and every customer ticket (about 5 seconds).</Text>
        </SectionMessage>
      )}

      {releases && releases.length === 0 && (
        <SectionMessage appearance="information"><Text>This space has no releases yet.</Text></SectionMessage>
      )}

      {impact && (
        <Stack space="space.300">
          <Inline space="space.400">
            <StatBox label="Customers affected" value={impact.totals.customers} />
            <StatBox label="Waiting for this" value={impact.totals.waiting} appearance="success" />
            <StatBox label="Behaviour change" value={impact.totals.behaviour} appearance="moved" />
            <StatBox label="At risk" value={impact.totals.atRisk} appearance="removed" />
            <StatBox label="Key accounts" value={impact.totals.keyAccounts} />
          </Inline>

          <Heading as="h3">Customers</Heading>
          <Inline space="space.200">
            {Object.entries(GROUPS).map(([g, info]) => (
              <Tooltip key={g} content={info.help}><GroupLozenge group={g} /></Tooltip>
            ))}
          </Inline>
          <DynamicTable
            head={{ cells: [
              { key: 'org', content: 'Customer' }, { key: 'groups', content: 'Group' },
              { key: 'why', content: 'Why' }, { key: 'score', content: 'Score' },
            ] }}
            rows={customerRows}
            emptyView="No customers affected"
          />

          <Heading as="h3">Changes in {impact.release.name}</Heading>
          <DynamicTable
            head={{ cells: [
              { key: 'key', content: 'Change' }, { key: 'type', content: 'Type' },
              { key: 'tickets', content: 'Customer tickets' }, { key: 'deployed', content: 'Live? (Teamwork Graph)' },
            ] }}
            rows={changeRows}
          />
          <Text>
            <Em>
              Searched {impact.totals.ticketsSearched} tickets in {Math.round(impact.ms / 100) / 10}s
              {impact.usedLlm ? ' · AI matching on' : ' · keyword matching only'}
            </Em>
          </Text>

          <NoticesSection key={impact.generatedAt} release={impact.release} />
          <AfterRelease key={`after-${impact.generatedAt}`} release={impact.release} />
        </Stack>
      )}
    </Stack>
  );
};

/** The same page shows a different face per space: support home in service spaces, release impact elsewhere. */
const App = () => {
  const [mode, setMode] = useState(null);
  useEffect(() => {
    invoke('getPageMode').then((r) => setMode(r.ok ? r.mode : 'engineering'));
  }, []);
  if (!mode) return <Spinner label="Loading Ripple" />;
  return (
    <Stack space="space.200">
      <SetupBanner />
      {mode === 'support' ? <SupportHome /> : <EngineeringView />}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
