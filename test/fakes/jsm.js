import { ORGS } from '../../src/seed/demo-data';
export const listOrganizations = async () => ORGS.map((o, i) => ({ id: String(i + 1), name: o.name }));
