import { listOrganizations } from '../lib/atlassian/jsm';
import { AREA_TO_PRODUCT } from '../impact/areas';
import { listOrgProducts, listOrgProfiles, replaceOrgProducts, setOrgProfile } from '../storage/db';

/**
 * Customers editor (Ripple Lab): which products each customer uses, and who is a key account.
 * This is signal 3's input. CSM profiles can't be read through the API from Forge yet,
 * so admins keep it here (the demo seeder fills it too).
 */

export const PRODUCTS = [...new Set(Object.values(AREA_TO_PRODUCT))];

export async function listCustomers() {
  const [orgs, products, profiles] = await Promise.all([
    listOrganizations().catch(() => []), // JSM/CSM organizations on the site
    listOrgProducts(),
    listOrgProfiles(),
  ]);
  const names = new Set([...orgs.map((o) => o.name), ...products.map((p) => p.org_name), ...profiles.map((p) => p.org_name)]);
  const customers = [...names].sort().map((name) => ({
    name,
    products: products.filter((p) => p.org_name === name).map((p) => p.product),
    keyAccount: profiles.some((p) => p.org_name === name && Number(p.key_account) === 1),
  }));
  return { products: PRODUCTS, customers };
}

export async function saveCustomer({ name, products, keyAccount }) {
  if (!name) throw new Error('Customer name is required');
  const known = (products || []).filter((p) => PRODUCTS.includes(p));
  await replaceOrgProducts(name, known, 'manual');
  await setOrgProfile(name, { keyAccount: Boolean(keyAccount) });
  return { name, products: known, keyAccount: Boolean(keyAccount) };
}
