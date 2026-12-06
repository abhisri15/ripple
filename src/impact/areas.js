/**
 * Maps an engineering change's product area (label "area-<name>" on the issue)
 * to the customer-facing product name used in org_products / CSM.
 * Teams would configure this in settings; for the demo it's a fixed map.
 */
export const AREA_TO_PRODUCT = {
  overtime: 'Overtime Module',
  shifts: 'Shift Scheduling',
  payslips: 'Payslips',
  'holiday-pay': 'Holiday Pay',
};

/** What kind of change an issue is, from its "change-<type>" label. */
export const CHANGE_TYPES = {
  fix: 'Fixes a bug customers reported',
  feature: 'Adds something customers asked for',
  performance: 'Makes something faster',
  behaviour: 'Changes how something behaves',
  risky: 'Large internal change with regression risk',
};

export const labelValue = (labels, prefix) => {
  const label = (labels || []).find((l) => l.startsWith(prefix));
  return label ? label.slice(prefix.length) : null;
};
