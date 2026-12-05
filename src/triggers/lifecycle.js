import { ensureSchema } from '../storage/schema';

/** On install or upgrade, create/upgrade Ripple's SQL tables straight away. */
export async function lifecycle() {
  await ensureSchema();
  console.log('Ripple schema is up to date');
}
