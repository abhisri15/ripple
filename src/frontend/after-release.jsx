import React, { useEffect, useState } from 'react';
import {
  Heading, Text, Strong, Em, Stack, Inline, Button, Lozenge, SectionMessage, DynamicTable, Spinner,
} from '@forge/react';
import { invoke } from '@forge/bridge';

/**
 * Phase 3 on the Ripple impact page: what happened after the release went live.
 *   - the 7-day watch window
 *   - every new ticket Ripple checked, and whether it looks caused by a change
 *   - regression alerts (bugs Ripple opened for engineering)
 */

const day = (ms) => new Date(ms).toLocaleDateString();

export const AfterRelease = ({ release }) => {
  const [data, setData] = useState(null);
  const load = () => invoke('getWatchStatus', { releaseId: release.id }).then(setData);
  useEffect(() => { load(); }, [release.id]);

  if (!data) return <Spinner label="Loading after-release status" />;
  if (!data.ok) return <SectionMessage appearance="error"><Text>{data.error}</Text></SectionMessage>;

  const { watch, hits, alerts, clusters = [], now } = data;
  const active = watch && now <= watch.endsAt;

  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center">
        <Heading as="h3">After release: regression watch</Heading>
        <Button appearance="subtle" onClick={load}>Refresh</Button>
      </Inline>

      {!watch && (
        <SectionMessage appearance="information">
          <Text>
            Not released yet. When someone clicks Release on {release.name} in Jira, Ripple starts a 7-day watch,
            drafts "it's live" notes for waiting customers, and checks every new ticket against this release's changes.
          </Text>
        </SectionMessage>
      )}

      {watch && (
        <Text>
          <Lozenge appearance={active ? 'inprogress' : 'default'}>{active ? 'Watching' : 'Watch ended'}</Lozenge>
          {' '}Live since {day(watch.startsAt)}, watching until {day(watch.endsAt)} · {hits.length} new tickets checked
        </Text>
      )}

      {alerts.map((a) => (
        <SectionMessage key={a.id} appearance="error" title={`Possible regression from ${a.change}: ${a.alertKey}`}>
          <Text>
            Reported by {a.orgs.join(', ')} ({a.tickets.join(', ')}). Ripple opened {a.alertKey} for engineering and linked the tickets.
          </Text>
        </SectionMessage>
      ))}

      {clusters.map((c) => (
        <SectionMessage key={c.id} appearance="warning" title={`Emerging issue: ${c.issueKeys.length} customers report something similar`}>
          <Text>
            "{c.label}" ({c.issueKeys.join(', ')}). None of this release's changes explains it, so it may be a new problem. Agents were told on each ticket.
          </Text>
        </SectionMessage>
      ))}

      {hits.length > 0 && (
        <DynamicTable
          head={{ cells: [
            { key: 't', content: 'New ticket' }, { key: 'v', content: 'Verdict' }, { key: 'r', content: 'Why' },
          ] }}
          rows={hits.map((h) => ({
            key: h.issueKey,
            cells: [
              { key: 't', content: <Text><Strong>{h.issueKey}</Strong> ({h.org})</Text> },
              {
                key: 'v',
                content: h.related
                  ? <Lozenge appearance="removed">{`Likely ${h.change} (${Math.round(h.confidence * 100)}%)`}</Lozenge>
                  : clusters.some((c) => c.issueKeys.includes(h.issueKey))
                    ? <Lozenge appearance="moved">Emerging issue</Lozenge>
                    : <Lozenge appearance="success">Not related</Lozenge>,
              },
              { key: 'r', content: <Text>{h.reason}</Text> },
            ],
          }))}
        />
      )}
      {watch && hits.length === 0 && <Text><Em>No new customer tickets since the release. Quiet is good.</Em></Text>}
    </Stack>
  );
};
