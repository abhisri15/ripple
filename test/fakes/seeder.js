// Fake demo seeder: counts how often each step really ran; `seeder.failOnce` makes one step throw once.
import { setSeedValue, getSeedValue } from './db';

export const seeder = { runs: {}, failOnce: null };
export async function runSeedStep(step) {
  if (seeder.failOnce === step) { seeder.failOnce = null; throw new Error('HTTP 503 from Jira'); }
  seeder.runs[step] = (seeder.runs[step] || 0) + 1;
  if (step === 'engineering' && !(await getSeedValue('version:v4.2'))) await setSeedValue('version:v4.2', '10100');
  return { done: true, log: [`${step} ok`] };
}
