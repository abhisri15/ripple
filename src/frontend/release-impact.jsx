import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Heading, Text, Strong, Em, Stack, Inline, Box, Select, Label, LoadingButton, Lozenge,
  SectionMessage, DynamicTable, Spinner, Tooltip, Tabs, TabList, Tab, TabPanel, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { NoticesSection } from './notices';
import { AfterRelease } from './after-release';
import { SupportHome } from './support-home';
import { SetupBanner } from './setup-status';

/**
 * Ripple page (in each space's sidebar). In service spaces it becomes the support home (support-home.jsx).
 * In engineering spaces: pick a release, then two tabs, each tracked on its own:
 *   Before release -> 1. Analyze impact (who it affects and why)  2. Draft notices with AI, approve & send
 *   After release  -> the regression watch (after-release.jsx)
 * Nothing is analysed or drafted until someone clicks the button.
 */

const GROUPS = {
  waiting: { label: 'Waiting for this', appearance: 'success', help: 'Reported something this release fixes or delivers. Good news to send.' },
  behaviour: { label: 'Behaviour change', appearance: 'moved', help: 'Uses a product that will behave differently. Send a heads-up.' },
  at_risk: { label: 'At risk', appearance: 'removed', help: 'Uses a product getting a risky internal change. Watch closely after release.' },
};
const KIND = { fix: 'Fix', behaviour: 'Behaviour change', risky: 'Risky change', feature: 'Feature', performance: 'Performance' };

const selectWidth = xcss({ width: '280px' });
const tabBody = xcss({ paddingBlockStart: 'space.300' });
const card = xcss({
  borderColor: 'color.border', borderWidth: 'border.width', borderStyle: 'solid', borderRadius: 'border.radius',
  paddingBlock: 'space.150', paddingInline: 'space.200', minWidth: '150px',
});

const GroupLozenge = ({ group }) => (
  <Tooltip content={GROUPS[group].help}>
    <Lozenge appearance={GROUPS[group].appearance}>{GROUPS[group].label}</Lozenge>
  </Tooltip>
);

/** One plain-English line per reason a customer is affected. */
function reasons(c) {
  const lines = [];
  for (const w of c.waiting) {
    lines.push(w.via === 'linked'
      ? `${w.ticket} is linked to ${w.change}`
      : `${w.ticket} describes the same problem as ${w.change} (found by AI, ${Math.round(w.confidence * 100)}% sure)`);
  }
  for (const b of c.behaviour) lines.push(`Uses ${b.product}, which ${b.change} changes`);
  for (const r of c.atRisk) lines.push(`Uses ${r.product}, which ${r.change} reworks`);
  return lines;
}

const Stat = ({ value, label, lozenge }) => (
  <Box xcss={card}>
    <Stack space="space.050">
      <Heading as="h2">{String(value)}</Heading>
      {lozenge ? <Lozenge appearance={lozenge}>{label}</Lozenge> : <Text>{label}</Text>}
    </Stack>
  </Box>
);

const Step = ({ number, title, text, children }) => (
  <Stack space="space.150">
    <Stack space="space.050">
      <Heading as="h3">{`${number}. ${title}`}</Heading>
      <Text>{text}</Text>
    </Stack>
    {children}
  </Stack>
);

/** The analysis result: totals, customers and why, the release's changes. */
const ImpactResult = ({ impact }) => {
  const customerRows = impact.customers.map((c) => ({
    key: c.org,
    cells: [
      { key: 'org', content: <Text><Strong>{c.org}</Strong>{c.keyAccount ? ' ★' : ''}</Text> },
      { key: 'groups', content: <Inline space="space.050" shouldWrap>{c.groups.map((g) => <GroupLozenge key={g} group={g} />)}</Inline> },
      { key: 'why', content: <Stack space="space.025">{reasons(c).map((line) => <Text key={line}>{line}</Text>)}</Stack> },
    ],
  }));

  const changeRows = impact.changes.map((ch) => ({
    key: ch.key,
    cells: [
      { key: 'key', content: <Text><Strong>{ch.key}</Strong> {ch.summary}</Text> },
      { key: 'type', content: <Text>{KIND[ch.type] || ch.type}{ch.product ? ` · ${ch.product}` : ''}</Text> },
      {
        key: 'tickets',
        content: (
          <Stack space="space.025">
            {ch.linked.map((l) => <Text key={l.ticket}>{l.ticket} ({l.org}): linked</Text>)}
            {ch.matched.map((m) => <Text key={m.ticket}>{m.ticket} ({m.org}): found by AI</Text>)}
            {ch.linked.length + ch.matched.length === 0 && <Text>None</Text>}
          </Stack>
        ),
      },
      { key: 'live', content: <Lozenge appearance={ch.deployed.startsWith('deployed') || ch.deployed === 'released in Jira' ? 'success' : 'default'}>{ch.deployed}</Lozenge> },
    ],
  }));

  return (
    <Stack space="space.300">
      <Inline space="space.200" shouldWrap>
        <Stat value={impact.totals.customers} label="Customers affected" />
        <Stat value={impact.totals.waiting} label="Waiting for this" lozenge="success" />
        <Stat value={impact.totals.behaviour} label="Behaviour change" lozenge="moved" />
        <Stat value={impact.totals.atRisk} label="At risk" lozenge="removed" />
        <Stat value={impact.totals.keyAccounts} label="Key accounts ★" />
      </Inline>

      <DynamicTable
        caption="Customers"
        head={{ cells: [{ key: 'org', content: 'Customer' }, { key: 'groups', content: 'What it means' }, { key: 'why', content: 'Why' }] }}
        rows={customerRows}
        emptyView="No customers affected"
      />
      <DynamicTable
        caption={`Changes in ${impact.release.name}`}
        head={{ cells: [
          { key: 'key', content: 'Change' }, { key: 'type', content: 'Kind' },
          { key: 'tickets', content: 'Customer tickets' }, { key: 'live', content: 'Deployed?' },
        ] }}
        rows={changeRows}
      />
      <Text>
        <Em>
          Searched {impact.totals.ticketsSearched} tickets in {Math.round(impact.ms / 100) / 10}s
          {impact.usedLlm ? ' · AI matching on' : ' · keyword matching only'}
        </Em>
      </Text>
    </Stack>
  );
};

/** "Before release" tab: analyse on click, then draft notices on click. */
const BeforeRelease = ({ release }) => {
  const [impact, setImpact] = useState(undefined); // undefined: loading, null: never analysed
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // The last analysis someone ran is kept, so the result is still here when you come back.
  useEffect(() => {
    setImpact(undefined);
    setError(null);
    invoke('getLastImpact', { versionId: release.id }).then((r) => setImpact(r.ok && r.impact ? r.impact : null));
  }, [release.id]);

  const analyze = async () => {
    setBusy(true);
    setError(null);
    const r = await invoke('analyzeRelease', { versionId: release.id });
    if (r.ok) setImpact(r.impact); else setError(r.error);
    setBusy(false);
  };

  return (
    <Stack space="space.500">
      <Step
        number={1}
        title="Who does this release affect?"
        text="Ripple reads the release's changes and every customer ticket: tickets linked to a change, tickets that describe the same problem (found by AI), and which customers use each product."
      >
        <Inline space="space.150" alignBlock="center">
          <LoadingButton appearance={impact ? 'default' : 'primary'} isLoading={busy} onClick={analyze}>
            {impact ? 'Analyze again' : 'Analyze impact'}
          </LoadingButton>
          {impact && <Text><Em>Analysed {new Date(impact.generatedAt).toLocaleString()}</Em></Text>}
          {busy && <Text><Em>Reading changes and tickets (about 10 seconds)...</Em></Text>}
        </Inline>
        {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
        {impact === undefined && <Spinner label="Loading" />}
        {impact === null && !busy && <Text><Em>Not analysed yet. Click Analyze impact.</Em></Text>}
        {impact && <ImpactResult impact={impact} />}
      </Step>

      <Step
        number={2}
        title="Tell them"
        text="AI writes a briefing for your support team and a notice for each affected customer. You read, edit and approve each one; Ripple posts it as a reply on the customer's ticket."
      >
        {impact
          ? <NoticesSection key={impact.generatedAt} release={release} />
          : <Text><Em>Analyse the release first: the notices are written from the analysis.</Em></Text>}
      </Step>
    </Stack>
  );
};

const releaseState = (r) => {
  if (r.released) return { text: 'Released', appearance: 'success' };
  if (r.releaseDate) return { text: `Not released · due ${r.releaseDate}`, appearance: 'inprogress' };
  return { text: 'Not released', appearance: 'default' };
};

/** Engineering face: pick a release, then Before release / After release. */
const EngineeringView = () => {
  const [releases, setReleases] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [tab, setTab] = useState(0);
  const [error, setError] = useState(null);

  useEffect(() => {
    invoke('listReleases').then((r) => {
      if (!r.ok) { setError(r.error); return; }
      setReleases(r.releases);
      if (r.releases.length > 0) {
        setSelectedId(r.releases[0].id);
        setTab(r.releases[0].released ? 1 : 0);
      }
    });
  }, []);

  if (!releases && !error) return <Spinner label="Loading releases" />;
  const release = (releases || []).find((r) => r.id === selectedId) || null;
  const options = (releases || []).map((r) => ({ label: r.name, value: r.id }));
  const state = release && releaseState(release);

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading as="h2">Ripple impact</Heading>
        <Text>Pick a release. <Strong>Before release</Strong>: find the customers it affects and tell them. <Strong>After release</Strong>: catch problems it caused.</Text>
      </Stack>

      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {releases && releases.length === 0 && (
        <SectionMessage appearance="information"><Text>This space has no releases yet.</Text></SectionMessage>
      )}

      {release && (
        <Inline space="space.200" alignBlock="end">
          <Stack space="space.050">
            <Label labelFor="release">Release</Label>
            <Box xcss={selectWidth}>
              <Select
                inputId="release"
                options={options}
                value={options.find((o) => o.value === selectedId)}
                onChange={(option) => {
                  const next = releases.find((r) => r.id === option.value);
                  setSelectedId(option.value);
                  setTab(next && next.released ? 1 : 0);
                }}
              />
            </Box>
          </Stack>
          <Lozenge appearance={state.appearance}>{state.text}</Lozenge>
        </Inline>
      )}

      {release && (
        <Tabs id="ripple-phase" selected={tab} onChange={(index) => setTab(index)}>
          <TabList>
            <Tab>Before release</Tab>
            <Tab>After release</Tab>
          </TabList>
          <TabPanel>
            <Box xcss={tabBody}><BeforeRelease key={release.id} release={release} /></Box>
          </TabPanel>
          <TabPanel>
            <Box xcss={tabBody}><AfterRelease key={release.id} release={release} /></Box>
          </TabPanel>
        </Tabs>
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
