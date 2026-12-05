import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Text, Strong, Stack, Lozenge, List, ListItem, Spinner, SectionMessage } from '@forge/react';
import { invoke } from '@forge/bridge';

/**
 * Ripple issue panel (early version).
 * Shows what Ripple currently knows about this work item: whether it's indexed
 * as a customer ticket, which customer it belongs to, and what it's linked to.
 */
const App = () => {
  const [info, setInfo] = useState(null);

  useEffect(() => {
    invoke('getPanelInfo').then(setInfo);
  }, []);

  if (!info) return <Spinner label="Loading Ripple" />;
  if (!info.ok) {
    return <SectionMessage appearance="error"><Text>{info.error}</Text></SectionMessage>;
  }

  return (
    <Stack space="space.100">
      <Text>
        <Strong>{info.issueKey}</Strong>{' '}
        {info.indexed
          ? <Lozenge appearance="success">Indexed customer ticket</Lozenge>
          : <Lozenge>Not a customer ticket</Lozenge>}
      </Text>
      {info.orgName && <Text>Customer: {info.orgName}</Text>}
      <Text><Strong>Linked work ({info.links.length})</Strong></Text>
      {info.links.length === 0 ? (
        <Text>No linked work items yet.</Text>
      ) : (
        <List type="unordered">
          {info.links.map((l) => (
            <ListItem key={l.key}><Text>{l.key}: {l.summary} ({l.type})</Text></ListItem>
          ))}
        </List>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
