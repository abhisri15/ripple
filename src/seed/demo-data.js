/**
 * Fictional demo data for "Acme Payroll" — a payroll software company.
 * All names are invented. Nothing here comes from any real company.
 *
 * The story it sets up for the Ripple demo:
 *  - Release v4.2 fixes night-shift overtime (good news for some customers),
 *    changes overtime rounding (a behaviour change others need warning about),
 *    and refactors cross-midnight shifts (the risky change behind a later regression).
 */

export const RELEASE = {
  name: 'v4.2',
  description: 'Overtime fixes, minute-level rounding, cross-midnight shift refactor',
  daysFromNow: 3,
};

/** Customer organizations and the products they use (signal 3 fallback data). */
export const ORGS = [
  { name: 'Brightline Logistics', products: ['Overtime Module', 'Shift Scheduling'], keyAccount: true },
  { name: 'Summit Staffing', products: ['Overtime Module', 'Payslips'], keyAccount: false },
  { name: 'Kestrel Retail', products: ['Overtime Module', 'Shift Scheduling'], keyAccount: false },
  { name: 'Harbor Health Clinics', products: ['Overtime Module', 'Holiday Pay'], keyAccount: true },
  { name: 'Orchid Hotels', products: ['Holiday Pay', 'Payslips'], keyAccount: false },
];

/** Engineering work in the PAY space. `inRelease` puts it in v4.2. */
export const ENGINEERING = [
  {
    id: 'night-ot',
    summary: 'Overtime multiplier ignored for night shifts',
    description: 'Night-shift overtime is calculated at 1x instead of 1.5x when the shift starts after 22:00.',
    area: 'overtime',
    inRelease: true,
    change: 'fix',
  },
  {
    id: 'ot-rounding',
    summary: 'Round overtime to the nearest minute instead of 15-minute blocks',
    description: 'Changes overtime rounding from 15-minute blocks to exact minutes. Totals will differ slightly from previous runs.',
    area: 'overtime',
    inRelease: true,
    change: 'behaviour',
  },
  {
    id: 'cross-midnight',
    summary: 'Refactor shift boundary calculation for cross-midnight shifts',
    description: 'Rewrites how shifts that cross midnight are split between days. Touches weekend and holiday hour allocation.',
    area: 'shifts',
    inRelease: true,
    change: 'risky',
  },
  {
    id: 'holiday-accrual',
    summary: 'Show holiday pay accrual on payslip',
    description: 'Add a holiday accrual line to the payslip template.',
    area: 'holiday-pay',
    inRelease: false,
    change: 'feature',
  },
  {
    id: 'payslip-pdf',
    summary: 'Speed up payslip PDF generation',
    description: 'Payslip PDF export takes over 20 seconds for large companies.',
    area: 'payslips',
    inRelease: false,
    change: 'performance',
  },
];

/**
 * Customer tickets in the SUP space, raised before the release.
 * `linkTo` = engineering item already linked by an agent (signal 1).
 * Tickets without `linkTo` must be found by meaning (signal 2) — that's the Matcher's job.
 */
export const TICKETS = [
  { id: 't1', org: 'Brightline Logistics', summary: 'Night shift overtime paid at 1x instead of 1.5x', description: 'Our night crew was paid normal rate for overtime on the last payroll run.', linkTo: 'night-ot' },
  { id: 't2', org: 'Summit Staffing', summary: 'Our night crew overtime looks wrong on the last run', description: 'Several warehouse staff on nights say their overtime is missing the premium.', linkTo: 'night-ot' },
  { id: 't3', org: 'Kestrel Retail', summary: 'Overtime for overnight staff is too low', description: 'Staff who work overnight in our stores are getting less overtime than expected.' },
  { id: 't4', org: 'Brightline Logistics', summary: 'Overtime rounding in 15 minute blocks is confusing managers', description: 'Managers cannot reconcile overtime because it rounds to 15 minutes.', linkTo: 'ot-rounding' },
  { id: 't5', org: 'Harbor Health Clinics', summary: 'Can overtime be calculated to the exact minute?', description: 'Our nurses want overtime paid for the exact minutes worked.' },
  { id: 't6', org: 'Orchid Hotels', summary: 'Holiday pay accrual not visible on payslip', description: 'Employees cannot see how much holiday pay they have accrued.', linkTo: 'holiday-accrual' },
  { id: 't7', org: 'Summit Staffing', summary: 'Payslip PDF takes forever to download', description: 'Downloading payslips for 2,000 staff times out.', linkTo: 'payslip-pdf' },
  { id: 't8', org: 'Kestrel Retail', summary: 'Shift crossing midnight is split oddly in the timesheet', description: 'A 22:00 to 06:00 shift shows hours on the wrong day.' },
];

/**
 * Phase 3 demo: tickets that arrive AFTER v4.2 is released.
 * a1 + a2 describe a side effect of PAY-3 (cross-midnight refactor) from two customers, one a key account.
 * a3 + a4 have nothing to do with v4.2's changes, but two customers report the same thing:
 * Ripple groups them as an "emerging issue" instead of blaming the release.
 */
export const AFTERSHOCK = [
  { id: 'a1', org: 'Brightline Logistics', summary: 'Holiday hours lost on overnight shift since the update', description: 'Since the new version, a night shift that starts at 21:00 on a public holiday loses its holiday hours after midnight. Drivers are underpaid for the holiday.' },
  { id: 'a2', org: 'Kestrel Retail', summary: 'Saturday night hours now counted on Sunday after update', description: 'Since this week\'s update, hours for shifts starting Saturday 22:00 are all counted on Sunday, so weekend rates are wrong on the timesheet.' },
  { id: 'a3', org: 'Orchid Hotels', summary: 'Payslip CSV export is missing columns', description: 'The monthly payslip CSV export no longer includes the cost centre and employee ID columns our finance team needs.' },
  { id: 'a4', org: 'Summit Staffing', summary: 'Cost centre column gone from payslip CSV export', description: 'Our payslip CSV export for finance is missing the cost centre column this month, so we cannot reconcile payroll.' },
];
