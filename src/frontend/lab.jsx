import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Heading, Text, Strong, Button, Stack, Inline, Lozenge, SectionMessage,
  CodeBlock, Textfield, Label, Spinner, List, ListItem, Em,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { CustomersEditor, ResetDemo } from './lab-tools';
import { SetupPanel } from './setup-status';

/**
 * Ripple Lab: an admin page for the team (and judges) to
 *  1. run the day-1 feasibility checks and see raw evidence,
 *  2. load the fictional demo data,
 *  3. see what Ripple has stored,
 *  4. edit which products each customer uses (and key accounts),
 *  5. reset the demo for another recording.
 */

const SEED_STEPS = ['engineering', 'customers', 'tickets', 'links'];
const SETUP_BUSY = ['queued', 'running', 'retrying'];
const pretty = (value) => JSON.stringify(value, null, 2).slice(0, 6000);

const App = () => {
  const [checks, setChecks] = useState([]);
  const [results, setResults] = useState({});
  const [busy, setBusy] = useState(false);
  const [supKey, setSupKey] = useState('SUP-1');
  const [payKey, setPayKey] = useState('PAY-1');
  const [seedLog, setSeedLog] = useState([]);
  const [status, setStatus] = useState(null);
  const [setupStatus, setSetupStatus] = useState(null);

  const refreshStatus = () => invoke('getDataStatus').then(setStatus);

  useEffect(() => {
    invoke('listChecks').then((r) => r.ok && setChecks(r.checks));
    refreshStatus();
  }, []);

  // ----- 1. Feasibility checks -----
  const runOne = async (name) => {
    const input = { issueKey: name === 'twgDeployments' ? payKey : supKey };
    setResults((prev) => ({ ...prev, [name]: { running: true } }));
    const response = await invoke('runCheck', { name, input });
    const result = response.ok ? response.result : { ok: false, error: response.error };
    setResults((prev) => ({ ...prev, [name]: result }));
  };

  const runAll = async () => {
    setBusy(true);
    for (const c of checks) {
      // Run one at a time so each check gets the full function time budget.
      // eslint-disable-next-line no-await-in-loop
      await runOne(c.name);
    }
    setBusy(false);
  };

  // ----- 2. Demo data -----
  // Loading a second copy would duplicate every demo ticket, so the button is off once data is in Jira.
  const demoLoaded = Boolean(status && status.ok && status.demoLoaded);
  const setupBusy = SETUP_BUSY.includes(setupStatus);

  const loadDemoData = async () => {
    setBusy(true);
    const log = [];
    const append = (lines) => { log.push(...lines); setSeedLog([...log]); };
    for (const step of SEED_STEPS) {
      append([`--- ${step} ---`]);
      let from = 0;
      let done = false;
      while (!done) {
        // eslint-disable-next-line no-await-in-loop
        const r = await invoke('runSeedStep', { step, from, count: 3 });
        if (!r.ok) { append([`ERROR: ${r.error}`]); setBusy(false); return; }
        append(r.result.log);
        done = r.result.done;
        from = r.result.next || 0;
      }
    }
    append(['Demo data ready.']);
    await refreshStatus();
    setBusy(false);
  };

  // ----- Phase 3 demo: tickets arriving after the release -----
  const [afterLog, setAfterLog] = useState([]);
  const simulateAftershock = async () => {
    setBusy(true);
    const log = ['Creating 4 post-release tickets, a few seconds apart (Ripple checks each one as it arrives)...'];
    setAfterLog([...log]);
    for (let from = 0, done = false; !done;) {
      // eslint-disable-next-line no-await-in-loop
      const r = await invoke('runSeedStep', { step: 'aftershock', from });
      if (!r.ok) { log.push(`ERROR: ${r.error}`); break; }
      log.push(...r.result.log);
      setAfterLog([...log]);
      done = r.result.done;
      from = r.result.next;
      // Space the tickets out so the watcher handles them one at a time, like real tickets.
      // eslint-disable-next-line no-await-in-loop
      if (!done) await new Promise((resolve) => setTimeout(resolve, 8000));
    }
    log.push('Done. Open the tickets or PAY > Ripple impact > After release to see what Ripple found.');
    setAfterLog([...log]);
    setBusy(false);
  };

  // ----- Re-index -----
  const [reindexResult, setReindexResult] = useState(null);
  const reindex = async () => {
    setBusy(true);
    const r = await invoke('reindexTickets', { projectKey: 'SUP' });
    setReindexResult(r.ok ? `Re-indexed ${r.result.indexed} of ${r.result.found} tickets in ${r.result.projectKey}` : `ERROR: ${r.error}`);
    await refreshStatus();
    setBusy(false);
  };

  return (
    <Stack space="space.300">
      <Heading as="h2">Ripple Lab</Heading>
      <SectionMessage appearance="information">
        <Text>Team tools: feasibility checks, demo data, and what Ripple has stored. All demo data is fictional.</Text>
      </SectionMessage>

      <Heading as="h3">Demo setup</Heading>
      <SetupPanel onStatus={(s) => { setSetupStatus(s); if (s === 'done') refreshStatus(); }} />

      <Heading as="h3">1. Feasibility checks</Heading>
      <Inline space="space.200" alignBlock="end">
        <Stack>
          <Label labelFor="supKey">Support ticket</Label>
          <Textfield id="supKey" name="supKey" value={supKey} onChange={(e) => setSupKey(e.target.value)} />
        </Stack>
        <Stack>
          <Label labelFor="payKey">Engineering issue</Label>
          <Textfield id="payKey" name="payKey" value={payKey} onChange={(e) => setPayKey(e.target.value)} />
        </Stack>
        <Button appearance="primary" onClick={runAll} isDisabled={busy}>Run all checks</Button>
      </Inline>
      {checks.map((c) => {
        const r = results[c.name];
        return (
          <Stack key={c.name} space="space.050">
            <Inline space="space.100" alignBlock="center">
              <Strong>{c.name}</Strong>
              {r && r.running && <Spinner size="small" />}
              {r && !r.running && (r.ok ? <Lozenge appearance="success">pass</Lozenge> : <Lozenge appearance="removed">fail</Lozenge>)}
              <Button appearance="subtle" onClick={() => runOne(c.name)} isDisabled={busy}>Run</Button>
            </Inline>
            <Text>{c.question}</Text>
            {r && !r.running && <CodeBlock language="json" text={pretty(r.error ? { error: r.error } : r.evidence)} />}
          </Stack>
        );
      })}

      <Heading as="h3">2. Demo data</Heading>
      <Text>Demo setup above does this automatically on a fresh site; use this only on a site where it didn't. It creates release v4.2 and 5 engineering issues in PAY, 5 customer organizations, 8 tickets in SUP, and their links.</Text>
      <Button appearance="primary" onClick={loadDemoData} isDisabled={busy || demoLoaded || setupBusy}>Load demo data</Button>
      {demoLoaded && <Text><Em>The demo data is already loaded on this site, so this is switched off (it never needs loading twice).</Em></Text>}
      {!demoLoaded && setupBusy && <Text><Em>Demo setup is loading the demo data right now.</Em></Text>}
      {seedLog.length > 0 && <CodeBlock language="text" text={seedLog.join('\n')} />}
      <Text>After releasing v4.2 in Jira: create 4 tickets that arrive after the release: 2 describe a side effect of PAY-3, and 2 report the same unrelated problem (an emerging issue).</Text>
      <Button onClick={simulateAftershock} isDisabled={busy}>Simulate post-release tickets</Button>
      {afterLog.length > 0 && <CodeBlock language="text" text={afterLog.join('\n')} />}

      <Heading as="h3">3. What Ripple has stored</Heading>
      <Inline space="space.100">
        <Button onClick={refreshStatus} isDisabled={busy}>Refresh</Button>
        <Button onClick={reindex} isDisabled={busy}>Re-index SUP tickets</Button>
      </Inline>
      {reindexResult && <Text>{reindexResult}</Text>}
      {status && !status.ok && <SectionMessage appearance="error"><Text>{status.error}</Text></SectionMessage>}
      {status && status.ok && (
        <Stack space="space.100">
          <CodeBlock language="json" text={pretty(status.counts)} />
          <Text><Strong>Recently indexed tickets</Strong></Text>
          <List type="unordered">
            {status.recent.map((t) => (
              <ListItem key={t.issue_key}><Text>{t.issue_key} ({t.org_name || 'no org'}): {t.summary}</Text></ListItem>
            ))}
          </List>
        </Stack>
      )}

      <Heading as="h3">4. Customers and products</Heading>
      <CustomersEditor />

      <Heading as="h3">5. Reset demo</Heading>
      <ResetDemo onDone={refreshStatus} />
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
