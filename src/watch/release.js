import { getVersion } from '../lib/atlassian/jira';
import { analyzeRelease } from '../impact/engine';
import { draftLiveNotices } from '../notices/writer';
import { analysedReleaseIds, getReleaseImpact, getWatch, startWatch } from '../storage/db';

/**
 * Phase 3, part 1: noticing that a release went live.
 * Jira tells us when someone clicks "Release" on a version (avi:jira:released:version);
 * an hourly check catches anything the event missed.
 * When a release goes live, Ripple:
 *   1. starts a 7-day watch window (new tickets get checked for regressions)
 *   2. drafts "it's live" notes for every customer who was waiting for it
 */

const WATCH_DAYS = 7;

export async function onReleaseLive(versionId) {
  const version = await getVersion(versionId, { asApp: true });
  if (!version.released) return { started: false, reason: 'not released' };
  if (await getWatch(version.id)) return { started: false, reason: 'already watching' };

  // Make sure we know who's affected (someone may release without ever clicking "Analyze").
  if ((await getReleaseImpact(version.id)).length === 0) {
    await analyzeRelease({ versionId: version.id, useLlm: true, asApp: true });
  }
  await startWatch(version.id, version.name, WATCH_DAYS);
  const liveNotices = await draftLiveNotices({ versionId: version.id, asApp: true });
  console.log(`Ripple: ${version.name} is live. Watching for ${WATCH_DAYS} days, drafted ${liveNotices} it's-live notices.`);
  return { started: true, release: version.name, liveNotices };
}

/** Hourly safety net: any analysed release that is now released but not yet watched. */
export async function checkForReleasedVersions() {
  const results = [];
  for (const id of await analysedReleaseIds()) {
    if (await getWatch(id)) continue;
    try {
      results.push(await onReleaseLive(id));
    } catch (error) {
      console.warn(`Release check failed for ${id}: ${error.message}`);
    }
  }
  return results;
}
