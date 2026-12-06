import { onReleaseLive, checkForReleasedVersions } from '../watch/release';

/** Jira event: someone clicked "Release" on a version. */
export async function releaseWatcher(event) {
  const versionId = event?.version?.id;
  if (!versionId) return;
  console.log(`Ripple release event: ${JSON.stringify(await onReleaseLive(versionId))}`);
}

/** Scheduled every hour: catch releases the event may have missed. */
export async function hourlyCheck() {
  const results = await checkForReleasedVersions();
  if (results.length) console.log(`Ripple hourly: ${JSON.stringify(results)}`);
}
