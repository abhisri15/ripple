import React, { useEffect, useState } from 'react';
import {
  Heading, Text, Strong, Em, Stack, Inline, LoadingButton, Lozenge, SectionMessage, DynamicTable, Spinner,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { NoticesSection } from './notices';

/**
 * "After release" tab of the Ripple impact page: what happened once the release went live.
 *   - the 7-day watch window
 *   - regressions: bugs Ripple opened, with their live status in Jira (open or fixed)
 *   - emerging issues: look-alike tickets no change explains
 *   - every new ticket Ripple checked, and its verdict
 *   - the "It's live" and "It's fixed" notes Ripple drafted by itself
 */

const day = (ms) => new Date(ms).toLocaleDateString();

const Section = ({ title, children }) => (
  <Stack space="space.100">
    <Heading as="h4">{title}</Heading>
    {children}
  </Stack>
);

export const AfterRelease = ({ release }) => {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState(null);

  const load = async () => {
    setLoading(true);
    const r = await invoke('getWatchStatus', { releaseId: release.id });
    setData(r);
    setUpdatedAt(new Date());
    setLoading(false);
  };
  useEffect(() => { setData(null); load(); }, [release.id]);

  if (!data) return <Spinner label="Loading after-release status" />;
  if (!data.ok) return <SectionMessage appearance="error"><Text>{data.error}</Text></SectionMessage>;

  const { watch, hits, alerts, clusters = [], now } = data;
  const active = watch && now <= watch.endsAt;
  const alertFor = (key) => alerts.find((a) => a.tickets.includes(key));

  const verdict = (h) => {
    const alert = alertFor(h.issueKey);
    if (alert && alert.fixed) return <Lozenge appearance="success">{`Fixed in ${alert.alertKey}`}</Lozenge>;
    if (h.related) return <Lozenge appearance="removed">{`Likely ${h.change} (${Math.round(h.confidence * 100)}%)`}</Lozenge>;
    if (clusters.some((c) => c.issueKeys.includes(h.issueKey))) return <Lozenge appearance="moved">Emerging issue</Lozenge>;
    return <Lozenge>Not related</Lozenge>;
  };

  return (
    <Stack space="space.300">
      <Inline spread="space-between" alignBlock="center">
        <Inline space="space.100" alignBlock="center">
          <Lozenge appearance={active ? 'inprogress' : 'default'} isBold={Boolean(active)}>
            {!watch ? 'Not released yet' : active ? 'Watching' : 'Watch ended'}
          </Lozenge>
          {watch && (
            <Text>Live since {day(watch.startsAt)} · watching until {day(watch.endsAt)} · {hits.length} new tickets checked</Text>
          )}
        </Inline>
        <Inline space="space.100" alignBlock="center">
          {updatedAt && <Text><Em>Updated {updatedAt.toLocaleTimeString()}</Em></Text>}
          <LoadingButton isLoading={loading} onClick={load}>Refresh</LoadingButton>
        </Inline>
      </Inline>

      {!watch && (
        <SectionMessage appearance="information" title={`${release.name} isn't released yet`}>
          <Text>
            When someone clicks Release on {release.name} in Jira, Ripple starts a 7-day watch: it drafts "It's live" notes for the
            customers who were waiting, and checks every new customer ticket against this release's changes.
          </Text>
        </SectionMessage>
      )}

      {watch && (
        <Stack space="space.300">
          <Section title="Regressions">
            {alerts.length === 0 && (
              <Text><Em>None so far. Ripple opens a bug when two customers, or one key account, report a problem a change likely caused.</Em></Text>
            )}
            {alerts.map((a) => (a.fixed ? (
              <SectionMessage key={a.id} appearance="success" title={`Fixed: ${a.alertKey}, the regression from ${a.change}`}>
                <Text>
                  Engineering closed {a.alertKey} ({a.bugStatus}). It was reported by {a.orgs.join(', ')} ({a.tickets.join(', ')});
                  their "It's fixed" drafts are under Notices after release.
                </Text>
              </SectionMessage>
            ) : (
              <SectionMessage key={a.id} appearance="error" title={`Open: ${a.alertKey}, a possible regression from ${a.change}`}>
                <Text>
                  Reported by {a.orgs.join(', ')} ({a.tickets.join(', ')}). Ripple opened {a.alertKey} for engineering and linked
                  the tickets. Status in Jira: {a.bugStatus}. When it is closed, Ripple drafts "It's fixed" notes for these customers.
                </Text>
              </SectionMessage>
            )))}
          </Section>

          <Section title="Emerging issues">
            {clusters.length === 0 && <Text><Em>None. No group of customers is reporting the same unexplained problem.</Em></Text>}
            {clusters.map((c) => (
              <SectionMessage key={c.id} appearance="warning" title={`${c.issueKeys.length} customers report something similar`}>
                <Text>
                  "{c.label}" ({c.issueKeys.join(', ')}). None of {release.name}'s changes explains it, so it may be a new problem.
                  Agents were told on each ticket.
                </Text>
              </SectionMessage>
            ))}
          </Section>

          <Section title="New tickets since the release">
            {hits.length === 0 ? (
              <Text><Em>No new customer tickets since the release. Quiet is good.</Em></Text>
            ) : (
              <DynamicTable
                head={{ cells: [{ key: 't', content: 'Ticket' }, { key: 'v', content: 'Verdict' }, { key: 'r', content: 'Why' }] }}
                rows={hits.map((h) => ({
                  key: h.issueKey,
                  cells: [
                    { key: 't', content: <Text><Strong>{h.issueKey}</Strong> ({h.org})</Text> },
                    { key: 'v', content: verdict(h) },
                    { key: 'r', content: <Text>{h.reason}</Text> },
                  ],
                }))}
              />
            )}
          </Section>

          <Section title="Notices after release">
            <NoticesSection key={updatedAt ? updatedAt.getTime() : 0} release={release} after />
          </Section>
        </Stack>
      )}
    </Stack>
  );
};
