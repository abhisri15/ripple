import React, { useEffect, useState } from 'react';
import {
  Heading, Text, Strong, Em, Stack, Inline, Box, Button, LoadingButton, Lozenge, SectionMessage,
  Textfield, TextArea, Label, List, ListItem, DynamicTable, Spinner, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

/**
 * Phase 2 on the Ripple impact page: turn the analysis into words.
 *   1. "Draft notices with AI"  -> a support briefing + one notice per affected customer
 *   2. A human reads and edits each notice
 *   3. "Approve & send"         -> posted as a public reply on the customer's tickets
 * Nothing reaches a customer without a person clicking send.
 */

const card = xcss({
  borderColor: 'color.border', borderWidth: 'border.width', borderStyle: 'solid',
  borderRadius: 'border.radius', padding: 'space.200',
});

const GROUP_LABEL = {
  waiting: 'Waiting for this', behaviour: 'Behaviour change', at_risk: 'At risk', live: "It's live", fixed: "It's fixed",
};
const STATUS = { draft: 'default', sent: 'success' };

const Briefing = ({ b }) => (
  <Box xcss={card}>
    <Stack space="space.150">
      <Heading as="h4">Support briefing for {b.releaseName}{b.releaseDate ? ` (live ${b.releaseDate})` : ''}</Heading>
      <Text>{b.summary}</Text>
      <DynamicTable
        head={{ cells: [
          { key: 'c', content: 'Change' }, { key: 'p', content: 'In customer words' }, { key: 's', content: 'What to say' },
        ] }}
        rows={b.changes.map((c) => ({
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
        {b.expect.map((e) => (
          <ListItem key={e.org}>
            <Text>
              <Strong>{e.org}</Strong>{e.keyAccount ? ' ★' : ''}
              {e.tickets.length ? ` (${e.tickets.join(', ')})` : ''}: {e.actions.join('; ')}
            </Text>
          </ListItem>
        ))}
      </List>
      {b.method === 'template' && <Text><Em>AI was unavailable, so this briefing uses a plain template.</Em></Text>}
    </Stack>
  </Box>
);

const NoticeCard = ({ notice, onChange }) => {
  const [subject, setSubject] = useState(notice.subject);
  const [text, setText] = useState(notice.text);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const sent = notice.status === 'sent';
  const dirty = subject !== notice.subject || text !== notice.text;
  const target = notice.tickets.length ? notice.tickets.join(', ') : 'a new ticket for this customer';

  const run = async (name, payload, what) => {
    setBusy(what);
    setError(null);
    const r = await invoke(name, payload);
    setBusy(null);
    if (!r.ok) { setError(r.error); return false; }
    onChange(r.notice);
    return true;
  };

  const save = () => run('updateNotice', { id: notice.id, subject, text }, 'save');
  const send = async () => {
    // Save any last edits first, so exactly what's on screen is what gets sent.
    if (dirty && !(await save())) return;
    await run('sendNotice', { id: notice.id }, 'send');
    setConfirming(false);
  };

  return (
    <Box xcss={card}>
      <Stack space="space.150">
        <Inline space="space.100" alignBlock="center">
          <Heading as="h4">{notice.org}{notice.keyAccount ? ' ★' : ''}</Heading>
          <Lozenge appearance={STATUS[notice.status] || 'default'}>{sent ? 'Sent' : notice.edited ? 'Edited draft' : 'AI draft'}</Lozenge>
          {notice.groups.filter((g) => g !== 'at_risk').map((g) => <Lozenge key={g}>{GROUP_LABEL[g]}</Lozenge>)}
        </Inline>

        {sent ? (
          <Stack space="space.100">
            <Text><Strong>{notice.subject}</Strong></Text>
            {notice.text.split(/\n\s*\n/).map((p, i) => <Text key={i}>{p}</Text>)}
            <SectionMessage appearance="success">
              <Text>Sent to {notice.sentTo.join(', ')} on {new Date(notice.sentAt).toLocaleString()}.</Text>
              {notice.skipped && notice.skipped.length > 0 && (
                <Text>Skipped {notice.skipped.join(', ')}: no longer in Jira (deleted or moved).</Text>
              )}
            </SectionMessage>
          </Stack>
        ) : (
          <Stack space="space.100">
            <Label labelFor={`s-${notice.id}`}>Subject</Label>
            <Textfield id={`s-${notice.id}`} value={subject} onChange={(e) => setSubject(e.target.value)} />
            <Label labelFor={`t-${notice.id}`}>Message</Label>
            <TextArea id={`t-${notice.id}`} value={text} minimumRows={8} onChange={(e) => setText(e.target.value)} />
            <Text><Em>Will be posted as a public reply on {target}.</Em></Text>
            {notice.sentTo && notice.sentTo.length > 0 && (
              <Text><Em>Already posted on {notice.sentTo.join(', ')} by an earlier attempt; sending again only posts on the rest.</Em></Text>
            )}
            {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
            {confirming ? (
              <SectionMessage appearance="warning" title="Send this to the customer?">
                <Stack space="space.100">
                  <Text>{notice.org} will see this on {target}.</Text>
                  <Inline space="space.100">
                    <LoadingButton appearance="primary" isLoading={busy === 'send'} onClick={send}>Yes, send</LoadingButton>
                    <Button onClick={() => setConfirming(false)}>Cancel</Button>
                  </Inline>
                </Stack>
              </SectionMessage>
            ) : (
              <Inline space="space.100">
                <LoadingButton isLoading={busy === 'save'} isDisabled={!dirty} onClick={save}>Save edits</LoadingButton>
                <Button appearance="primary" onClick={() => setConfirming(true)}>Approve & send</Button>
              </Inline>
            )}
          </Stack>
        )}
      </Stack>
    </Box>
  );
};

/**
 * Notices for one release.
 *  - Before release (default): "Draft notices with AI", the support briefing, one notice per affected customer.
 *  - After release (`after`): the notes Ripple drafts by itself: "It's live" when the release goes live,
 *    "It's fixed" when a regression bug it opened is closed. Same approve-and-send flow.
 */
export const NoticesSection = ({ release, after = false }) => {
  const [notices, setNotices] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    invoke('listNotices', { releaseId: release.id }).then((r) => (r.ok ? setNotices(r.notices) : setError(r.error)));
  }, [release.id]);

  const draft = async () => {
    setBusy(true);
    setError(null);
    const r = await invoke('draftNotices', { releaseId: release.id });
    if (r.ok) setNotices(r.notices); else setError(r.error);
    setBusy(false);
  };

  const replace = (updated) => setNotices((list) => list.map((n) => (n.id === updated.id ? updated : n)));

  if (!notices && !error) return <Spinner label="Loading notices" />;
  const briefing = after ? null : (notices || []).find((n) => n.kind === 'briefing');
  const kinds = after ? ['live', 'fixed'] : ['customer'];
  const shown = (notices || []).filter((n) => kinds.includes(n.kind));

  return (
    <Stack space="space.200">
      {!after && (
        <Inline space="space.200" alignBlock="center">
          <LoadingButton appearance={briefing ? 'default' : 'primary'} isLoading={busy} onClick={draft}>
            {briefing ? 'Re-draft with AI' : 'Draft notices with AI'}
          </LoadingButton>
          <Text><Em>Drafts only: nothing reaches a customer until you click Approve & send. Sent notices are kept.</Em></Text>
        </Inline>
      )}
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {!after && !briefing && !busy && (
        <Text><Em>No drafts yet. One click writes a briefing for your support team and a notice for each affected customer.</Em></Text>
      )}
      {briefing && <Briefing b={briefing} />}
      {shown.map((n) => <NoticeCard key={`${n.id}:${n.status}:${n.subject}`} notice={n} onChange={replace} />)}
      {after && shown.length === 0 && (
        <Text><Em>None yet. Ripple drafts "It's live" notes when the release goes live, and "It's fixed" notes when a regression bug is closed.</Em></Text>
      )}
    </Stack>
  );
};
