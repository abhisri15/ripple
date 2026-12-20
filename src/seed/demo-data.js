/**
 * Fictional demo data for "Acme Payroll", a payroll website that companies use to approve overtime,
 * see timesheets and download payslips. All names are invented. Nothing here comes from any real company.
 *
 * The story it sets up for the Ripple demo, in plain website terms:
 *  - Release v4.2 fixes the Approve button for night-shift overtime (good news for some customers),
 *    shows overtime to the exact minute (a visible change others need a heads-up about),
 *    and rebuilds the timesheet page for shifts that cross midnight (the risky change behind a later regression).
 * Ids, customers, products, links and change types are what the demo flow depends on; only the words are for people.
 */

export const RELEASE = {
  name: 'v4.2',
  description: 'Approve button fix for night overtime, overtime to the exact minute, new timesheet page for shifts that cross midnight',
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
    summary: 'Approve button does nothing for night shift overtime',
    description: 'On the Overtime page, clicking Approve on a night shift (one that starts after 10 pm) does nothing, so night overtime never gets paid.',
    area: 'overtime',
    inRelease: true,
    change: 'fix',
  },
  {
    id: 'ot-rounding',
    summary: 'Show overtime to the exact minute instead of 15-minute blocks',
    description: 'The Overtime page and payslips will show overtime to the exact minute instead of rounding it to 15-minute blocks. Totals may look slightly different from before.',
    area: 'overtime',
    inRelease: true,
    change: 'behaviour',
  },
  {
    id: 'cross-midnight',
    summary: 'Rebuild the timesheet page for shifts that cross midnight',
    description: 'Rewrites how the timesheet page splits a shift that crosses midnight between two days. This also changes how weekend and holiday hours are shown.',
    area: 'shifts',
    inRelease: true,
    change: 'risky',
  },
  {
    id: 'holiday-accrual',
    summary: 'Show holiday balance on the payslip page',
    description: 'Add a box on the payslip page that shows how many holiday days are left.',
    area: 'holiday-pay',
    inRelease: false,
    change: 'feature',
  },
  {
    id: 'payslip-pdf',
    summary: 'Make the Download payslip button faster',
    description: 'Clicking Download payslip takes over 20 seconds for big companies.',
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
  { id: 't1', org: 'Brightline Logistics', summary: 'Approve button not working for night shift overtime', description: 'Our managers click Approve on night shift overtime and nothing happens.', linkTo: 'night-ot' },
  { id: 't2', org: 'Summit Staffing', summary: 'Cannot approve overtime for our night team', description: 'The Approve button on the Overtime page does nothing for our night workers.', linkTo: 'night-ot' },
  { id: 't3', org: 'Kestrel Retail', summary: 'Overtime for overnight staff stays pending', description: 'Overtime for staff who work overnight in our stores never gets approved. Clicking the button changes nothing.' },
  { id: 't4', org: 'Brightline Logistics', summary: 'Overtime page rounds to 15 minutes and confuses managers', description: 'Our managers cannot match overtime on the website because it is rounded to 15-minute blocks.', linkTo: 'ot-rounding' },
  { id: 't5', org: 'Harbor Health Clinics', summary: 'Can the website show overtime to the exact minute?', description: 'Our nurses want to see the exact minutes they worked, not rounded blocks.' },
  { id: 't6', org: 'Orchid Hotels', summary: 'Holiday balance missing on the payslip page', description: 'Staff cannot see how many holiday days they have left when they open their payslip.', linkTo: 'holiday-accrual' },
  { id: 't7', org: 'Summit Staffing', summary: 'Download payslip button takes forever', description: 'Clicking Download payslip for 2,000 staff spins and then times out.', linkTo: 'payslip-pdf' },
  { id: 't8', org: 'Kestrel Retail', summary: 'Night shift shows on the wrong day in the timesheet', description: 'A shift from 10 pm to 6 am appears on the wrong day on the timesheet page.' },
];

/**
 * Phase 3 demo: tickets that arrive AFTER v4.2 is released.
 * a1 + a2 describe a side effect of PAY-3 (the new timesheet page) from two customers, one a key account.
 * a3 + a4 have nothing to do with v4.2's changes, but two customers report the same thing:
 * Ripple groups them as an "emerging issue" instead of blaming the release.
 */
export const AFTERSHOCK = [
  { id: 'a1', org: 'Brightline Logistics', summary: 'Holiday hours missing for night shifts since the update', description: 'Since the new version, the timesheet page drops the holiday hours after midnight for night shifts that start on a public holiday. Our drivers are underpaid.' },
  { id: 'a2', org: 'Kestrel Retail', summary: 'Saturday night shift now shows on Sunday after the update', description: 'Since this week\'s update, the timesheet page puts all hours of a shift that starts Saturday at 10 pm on Sunday, so weekend pay is wrong.' },
  { id: 'a3', org: 'Orchid Hotels', summary: 'Export to Excel button does nothing on the Reports page', description: 'Since this month, clicking Export to Excel on the Reports page does nothing. Our finance team needs the file.' },
  { id: 'a4', org: 'Summit Staffing', summary: 'Reports page Export button not working', description: 'The Export to Excel button on the Reports page does not download anything, so we cannot send the report to finance.' },
];
