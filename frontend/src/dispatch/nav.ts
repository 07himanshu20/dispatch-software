/* Sidebar structure of the dispatch dashboard. Paths are relative to /dispatch. */
export interface NavLeaf {
  label: string
  path: string
}

export interface NavEntry extends NavLeaf {
  /** lucide-react icon name */
  icon: string
  /** Sub-screens; when present the entry is a dropdown and `path` is its base path. */
  children?: NavLeaf[]
}

export interface NavSection {
  title: string
  entries: NavEntry[]
}

export const NAV: NavSection[] = [
  {
    title: 'Operations',
    entries: [
      { label: 'Dashboard', path: '', icon: 'LayoutDashboard' },
      { label: 'Live Bookings', path: 'bookings', icon: 'ClipboardList' },
      { label: 'Map', path: 'map', icon: 'MapPin' },
      { label: 'New Booking', path: 'new-booking', icon: 'CalendarPlus' },
      { label: 'Cleared Bookings', path: 'cleared', icon: 'CheckCheck' },
      { label: 'Shared Platform', path: 'shared', icon: 'Share2' },
    ],
  },
  {
    title: 'People',
    entries: [
      { label: 'Clients', path: 'clients', icon: 'Users', children: [
        { label: 'Client Directory', path: 'clients/directory' },
        { label: 'Corporate Accounts', path: 'clients/corporate' },
      ] },
      { label: 'Drivers', path: 'drivers', icon: 'CarFront', children: [
        { label: 'Driver Roster', path: 'drivers/roster' },
        { label: 'Vehicles', path: 'drivers/vehicles' },
        { label: 'Licences & Documents', path: 'drivers/documents' },
      ] },
      { label: 'CRM', path: 'crm', icon: 'Handshake', children: [
        { label: 'Leads Pipeline', path: 'crm/leads' },
        { label: 'Customer Feedback', path: 'crm/feedback' },
      ] },
      { label: 'Affiliate', path: 'affiliate', icon: 'Network', children: [
        { label: 'Affiliate Partners', path: 'affiliate/partners' },
        { label: 'Affiliate Jobs', path: 'affiliate/jobs' },
      ] },
    ],
  },
  {
    title: 'Finance & compliance',
    entries: [
      { label: 'Finance', path: 'finance', icon: 'Banknote', children: [
        { label: 'Finance Report', path: 'finance/report' },
        { label: 'Invoice Summary', path: 'finance/invoices' },
        { label: 'Archived Invoice', path: 'finance/archived' },
        { label: 'Generate Invoice', path: 'finance/generate' },
        { label: 'Payment Link Summary', path: 'finance/payment-links' },
        { label: 'Driver Payment Summary', path: 'finance/driver-payments' },
        { label: 'Refund Summary', path: 'finance/refunds' },
      ] },
      { label: 'Compliance', path: 'compliance', icon: 'ShieldCheck', children: [
        { label: 'TFL Report Summary', path: 'compliance/tfl-summary' },
        { label: 'Service Failure Reports', path: 'compliance/service-failures' },
        { label: 'Complaints', path: 'compliance/complaints' },
        { label: 'Lost Property', path: 'compliance/lost-property' },
        { label: 'TFL Staff Register', path: 'compliance/staff-register' },
        { label: 'London TFL Weekly Report', path: 'compliance/tfl-weekly' },
      ] },
    ],
  },
  {
    title: 'Platform',
    entries: [
      { label: 'Open API', path: 'open-api', icon: 'KeyRound' },
      { label: 'Help Desk', path: 'help-desk', icon: 'LifeBuoy' },
    ],
  },
]

/** Every screen, flattened, for the top-bar search. */
export const ALL_SCREENS: NavLeaf[] = NAV.flatMap((s) => s.entries.flatMap((e) => (e.children ? e.children : [{ label: e.label, path: e.path }])))
