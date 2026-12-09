import { ensureSchema } from '../storage/schema';
import { queueDemoSetup } from '../setup/demo-setup';

/** On upgrade: create/upgrade Ripple's SQL tables straight away. Demo data is never re-created. */
export async function lifecycle() {
  await ensureSchema();
  console.log('Ripple schema is up to date');
}

/**
 * On install: create the tables, then queue the first-run demo setup (spaces, demo data, analysis,
 * draft notices). The heavy work runs in the queued job, so this trigger stays short.
 * The installer becomes project lead of the demo spaces (Jira needs a lead for new projects).
 */
export async function onInstall(event) {
  await ensureSchema();
  const result = await queueDemoSetup({ leadAccountId: event?.installerAccountId, reason: 'install' });
  console.log(`Ripple installed. Demo setup ${result.queued ? 'queued' : `not queued (${result.state.status})`}`);
}
