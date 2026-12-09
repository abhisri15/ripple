import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Text, Strong, Em, Stack, Inline, Lozenge, List, ListItem, Spinner, SectionMessage, Heading,
} from '@forge/react';
import { invoke } from '@forge/bridge';

/**
 * Ripple issue panel.
 *   On a customer ticket  -> which release fixes it, what to tell the customer, notice status.
 *   On an engineering change -> which customers are waiting on it or affected by it.
 * Everything comes from the latest "Analyze impact" + "Draft notices" runs.
 */

const releaseLabel = (r) => `${r.name}${r.released ? ' (released)' : r.releaseDate ? ` (due ${r.releaseDate})` : ''}`;

const TicketView = ({ items }) => (
  <Stack space="space.150">
    {items.map((t) => (
      <Stack key={`${t.release.name}:${t.change}`} space="space.075">
        <Lozenge appearance="success">Fix coming in {releaseLabel(t.release)}</Lozenge>
        <Text><Strong>{t.change}</Strong>{t.changeSummary ? `: ${t.changeSummary}` : ''}</Text>
        <Text>
          {t.via === 'linked'
            ? 'Linked to this ticket.'
            : `Found by meaning (${Math.round((t.confidence || 0) * 100)}%): ${t.reason}`}
        </Text>
        {t.whatToSay && <Text><Strong>What to tell the customer:</Strong> {t.whatToSay}</Text>}
        {t.notice ? (
          <Text>
            Customer notice: <Lozenge appearance={t.notice.status === 'sent' ? 'success' : 'default'}>{t.notice.status}</Lozenge>
            {t.notice.status === 'sent' ? ` on ${new Date(t.notice.sentAt).toLocaleDateString()}` : ' (approve it on the Ripple impact page)'}
          </Text>
        ) : (
          <Text><Em>No notice drafted yet.</Em></Text>
        )}
      </Stack>
    ))}
  </Stack>
);

const ChangeView = ({ items }) => (
  <Stack space="space.100">
    <Text><Strong>Customers this change reaches ({items.length})</Strong> in {releaseLabel(items[0].release)}</Text>
    <List type="unordered">
      {items.map((c) => (
        <ListItem key={c.org}>
          <Text>
            <Strong>{c.org}</Strong>{c.keyAccount ? ' ★' : ''}
            {c.tickets.map((t) => ` · ${t.ticket} ${t.via === 'linked' ? 'linked' : `found by meaning ${Math.round(t.confidence * 100)}%`}`).join('')}
            {c.behaviour ? ' · behaviour change' : ''}
            {c.atRisk ? ' · at risk' : ''}
          </Text>
        </ListItem>
      ))}
    </List>
  </Stack>
);

const App = () => {
  const [info, setInfo] = useState(null);

  useEffect(() => {
    invoke('getPanelInfo').then(setInfo);
  }, []);

  if (!info) return <Spinner label="Loading Ripple" />;
  if (!info.ok) {
    return <SectionMessage appearance="error"><Text>{info.error}</Text></SectionMessage>;
  }

  const hasRipple = info.asTicket.length > 0 || info.asChange.length > 0 || info.watch || info.cluster || info.alert;

  return (
    <Stack space="space.200">
      <Inline space="space.075" alignBlock="center">
        <Text><Strong>{info.issueKey}</Strong></Text>
        {info.indexed && <Lozenge appearance="success">Customer ticket</Lozenge>}
        {!info.indexed && info.asChange.length > 0 && <Lozenge appearance="inprogress">Engineering change</Lozenge>}
        {info.orgName && <Text>{info.orgName}</Text>}
      </Inline>

      {info.watch && (
        <SectionMessage appearance="warning" title={`Possible regression from ${info.watch.change}`}>
          <Stack space="space.050">
            <Text>{info.watch.reason} ({Math.round(info.watch.confidence * 100)}% sure)</Text>
            <Text>
              {info.watch.alertKey
                ? `Engineering alerted in ${info.watch.alertKey}.`
                : 'Ripple is watching for similar reports from other customers.'}
            </Text>
          </Stack>
        </SectionMessage>
      )}
      {info.cluster && (
        <SectionMessage appearance="information" title="Emerging issue">
          <Text>
            {info.cluster.issueKeys.length} tickets from different customers describe something similar ({info.cluster.issueKeys.join(', ')}).
            No change in the release explains it.
          </Text>
        </SectionMessage>
      )}
      {info.alert && (
        <SectionMessage appearance="error" title={`Ripple regression alert (likely ${info.alert.change})`}>
          <Text>
            Reported by {info.alert.orgs.join(', ')} on {info.alert.tickets.join(', ')}. When you resolve this bug,
            Ripple drafts an "it's fixed" note for each of them.
          </Text>
        </SectionMessage>
      )}
      {info.asTicket.length > 0 && <TicketView items={info.asTicket} />}
      {info.asChange.length > 0 && <ChangeView items={info.asChange} />}
      {!hasRipple && <Text><Em>No release affects this yet (or no impact analysis has been run).</Em></Text>}

      <Stack space="space.050">
        <Heading as="h5">Linked work ({info.links.length})</Heading>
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
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
