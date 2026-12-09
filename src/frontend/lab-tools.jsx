import React, { useEffect, useState } from 'react';
import {
  Text, Strong, Em, Button, LoadingButton, Stack, Inline, Box, Checkbox, SectionMessage, Spinner, CodeBlock, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

/**
 * Two Ripple Lab tools:
 *  - CustomersEditor: which products each customer uses + key accounts (signal 3's input)
 *  - ResetDemo: put the demo back to "before the release" for another recording
 */

// ---------- Customers editor ----------

const nameWidth = xcss({ width: '200px' });

/** One customer: product checkboxes, key account, Save. Keeps its own unsaved edits. */
const CustomerLine = ({ customer, products, onSaved }) => {
  const [chosen, setChosen] = useState(customer.products);
  const [keyAccount, setKeyAccount] = useState(customer.keyAccount);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const dirty = keyAccount !== customer.keyAccount
    || chosen.length !== customer.products.length
    || chosen.some((p) => !customer.products.includes(p));

  const toggle = (product) => setChosen((list) => (list.includes(product) ? list.filter((p) => p !== product) : [...list, product]));

  const save = async () => {
    setBusy(true);
    setError(null);
    const r = await invoke('saveCustomer', { name: customer.name, products: chosen, keyAccount });
    setBusy(false);
    if (r.ok) onSaved(r.customer); else setError(r.error);
  };

  return (
    <Stack space="space.050">
      <Inline space="space.200" alignBlock="center" shouldWrap>
        <Box xcss={nameWidth}><Text><Strong>{customer.name}</Strong></Text></Box>
        {products.map((p) => (
          <Checkbox key={p} name={`${customer.name}-${p}`} label={p} isChecked={chosen.includes(p)} onChange={() => toggle(p)} />
        ))}
        <Checkbox name={`${customer.name}-key`} label="Key account" isChecked={keyAccount} onChange={() => setKeyAccount(!keyAccount)} />
        <LoadingButton isLoading={busy} isDisabled={!dirty} onClick={save}>Save</LoadingButton>
      </Inline>
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
    </Stack>
  );
};

export const CustomersEditor = () => {
  const [data, setData] = useState(null);
  useEffect(() => { invoke('listCustomers').then(setData); }, []);

  if (!data) return <Spinner label="Loading customers" />;
  if (!data.ok) return <SectionMessage appearance="error"><Text>{data.error}</Text></SectionMessage>;

  // After a save, take the stored values as the new baseline (the line re-mounts via its key).
  const saved = (c) => setData((d) => ({ ...d, customers: d.customers.map((x) => (x.name === c.name ? c : x)) }));

  return (
    <Stack space="space.150">
      <Text>
        Which products each customer uses decides who gets "behaviour change" and "at risk". Key accounts are weighted higher
        and raise a regression alert on their first report. Changes apply from the next "Analyze impact".
      </Text>
      {data.customers.length === 0 && (
        <Text><Em>No customer organizations yet. Load demo data, or add organizations in your service space.</Em></Text>
      )}
      {data.customers.map((c) => (
        <CustomerLine
          key={`${c.name}:${c.products.join('|')}:${c.keyAccount}`}
          customer={c}
          products={data.products}
          onSaved={saved}
        />
      ))}
    </Stack>
  );
};

// ---------- Reset demo ----------

export const ResetDemo = ({ onDone }) => {
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState(null);

  const ask = async () => {
    setLog(null);
    const r = await invoke('previewReset');
    setPlan(r.ok ? r.plan : { error: r.error });
  };
  const run = async () => {
    setBusy(true);
    const r = await invoke('resetDemo');
    setBusy(false);
    setPlan(null);
    setLog(r.ok ? r.result.log : [`ERROR: ${r.error}`]);
    if (onDone) onDone();
  };

  return (
    <Stack space="space.100">
      <Text>Puts the demo back to "before the release", so you can record again. Organizations, PAY-1 to PAY-5 and SUP-1 to SUP-8 are kept.</Text>
      {!plan && <Button onClick={ask}>Reset demo…</Button>}
      {plan && plan.error && <SectionMessage appearance="error"><Text>{plan.error}</Text></SectionMessage>}
      {plan && !plan.error && (
        <SectionMessage appearance="warning" title="Reset the demo?">
          <Stack space="space.100">
            <Text>• Un-release {plan.release} in Jira</Text>
            <Text>
              • Permanently delete {plan.deleteIssues.length ? plan.deleteIssues.join(', ') : 'nothing'}
              {plan.deleteIssues.length ? ' (work items Ripple created during the demo)' : ''}
            </Text>
            <Text>• Clear Ripple's analysis, notices, watch window and regression alerts</Text>
            <Inline space="space.100">
              <LoadingButton appearance="danger" isLoading={busy} onClick={run}>Yes, reset</LoadingButton>
              <Button onClick={() => setPlan(null)}>Cancel</Button>
            </Inline>
          </Stack>
        </SectionMessage>
      )}
      {log && <CodeBlock language="text" text={log.join('\n')} />}
    </Stack>
  );
};
