import React, { useEffect, useState } from 'react';
import { Text, Strong, Stack, Inline, Button, LoadingButton, Lozenge, SectionMessage, CodeBlock, Spinner } from '@forge/react';
import { invoke } from '@forge/bridge';

/**
 * First-run demo setup progress.
 *  - <SetupBanner/>: a one-line banner on the Ripple page while setup is running or if it failed.
 *  - <SetupPanel/>:  the full status in Ripple Lab, with "Run demo setup" for older installs or retries.
 */

const STEP_LABEL = {
  projects: 'creating the PAY and SUP spaces',
  seed: 'loading the fictional demo data',
  index: 'indexing customer tickets',
  analyze: 'analysing release v4.2',
  notices: 'drafting the briefing and customer notices',
};

const useSetupStatus = (pollWhileBusy) => {
  const [setup, setSetup] = useState(null);
  const load = () => invoke('getSetupStatus').then((r) => r.ok && setSetup(r.setup));
  useEffect(() => { load(); }, []);
  // While setup is working, check again every 10 seconds so the page updates by itself.
  useEffect(() => {
    if (!pollWhileBusy || !setup || !['queued', 'running', 'retrying'].includes(setup.status)) return undefined;
    const timer = setTimeout(load, 10000);
    return () => clearTimeout(timer);
  }, [setup]);
  return [setup, load];
};

export const SetupBanner = () => {
  const [setup] = useSetupStatus(true);
  if (!setup) return null;
  if (['queued', 'running', 'retrying'].includes(setup.status)) {
    return (
      <SectionMessage appearance="information" title="Ripple is preparing the demo">
        <Text>
          {setup.step ? `Now ${STEP_LABEL[setup.step] || setup.step}.` : 'Starting in a few seconds.'} This takes about two minutes
          after install; this page updates by itself.
        </Text>
      </SectionMessage>
    );
  }
  if (setup.status === 'failed') {
    return (
      <SectionMessage appearance="warning" title="Demo setup needs attention">
        <Text>{setup.error} See Jira settings → Apps → Ripple Lab.</Text>
      </SectionMessage>
    );
  }
  return null;
};

const STATUS = {
  not_started: ['default', 'Not run on this site'],
  queued: ['inprogress', 'Queued'],
  running: ['inprogress', 'Running'],
  retrying: ['moved', 'Retrying'],
  failed: ['removed', 'Failed'],
  done: ['success', 'Done'],
};

export const SetupPanel = ({ onStatus }) => {
  const [setup, load] = useSetupStatus(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // Let Ripple Lab know (it disables "Load demo data" while setup is busy and refreshes when it's done).
  useEffect(() => { if (setup && onStatus) onStatus(setup.status); }, [setup && setup.status]);

  if (!setup) return <Spinner label="Loading setup status" />;
  const [appearance, label] = STATUS[setup.status] || ['default', setup.status];

  const run = async () => {
    setBusy(true);
    setError(null);
    const r = await invoke('startDemoSetup');
    setBusy(false);
    if (!r.ok) setError(r.error);
    load();
  };

  return (
    <Stack space="space.100">
      <Text>
        On a fresh site Ripple sets itself up after install: it creates the PAY and SUP spaces, loads the fictional demo data,
        analyses release v4.2 and drafts the notices (it never sends them). Existing projects are never changed.
      </Text>
      <Inline space="space.100" alignBlock="center">
        <Text><Strong>Status:</Strong></Text>
        <Lozenge appearance={appearance}>{label}</Lozenge>
        {setup.step && setup.status !== 'done' && <Text>({STEP_LABEL[setup.step] || setup.step})</Text>}
        <LoadingButton isLoading={busy} isDisabled={['queued', 'running', 'done'].includes(setup.status)} onClick={run}>
          {setup.status === 'failed' || setup.status === 'retrying' ? 'Retry demo setup' : 'Run demo setup'}
        </LoadingButton>
        <Button appearance="subtle" onClick={load}>Refresh</Button>
      </Inline>
      {setup.error && <SectionMessage appearance="warning"><Text>{setup.error}</Text></SectionMessage>}
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {setup.log && setup.log.length > 0 && <CodeBlock language="text" text={setup.log.join('\n')} />}
    </Stack>
  );
};
