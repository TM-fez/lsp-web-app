import { BedDouble, CalendarDays, ClipboardList, Settings, Sun, Users, Wallet, type LucideIcon } from 'lucide-react';

/** One screen inside a place. Its URL is unchanged from the old menu, so bookmarks still work. */
export interface PlaceTab {
  to: string;
  label: string;
  /** Permission the screen's main request needs. Absent → open to any signed-in user. */
  perm?: string;
  /** The tab this screen sits under, when a place has too many for one row. See `groupsOf`. */
  group?: string;
}

/** One tab as drawn: a single screen, or several that answer the same question. */
export interface TabGroup {
  label: string;
  screens: PlaceTab[];
}

export interface Place {
  id: 'today' | 'bookings' | 'calendar' | 'units' | 'guests' | 'money' | 'settings';
  label: string;
  icon: LucideIcon;
  tabs: PlaceTab[];
}

/**
 * (Review 2026-12) The whole menu: seven places instead of twenty-four items in three workspaces.
 * Owner decision: fewer screens to choose between, nothing removed. Everything about a unit —
 * cleaning, repairs, its details — is a tab of Units; everything about money is a tab of Money.
 * The calendar began as a tab of Bookings; the owner couldn’t find it there and asked for it back
 * in the top menu (2026-12-28).
 * Someone only sees the places, and the tabs, their role can open.
 */
export const PLACES: Place[] = [
  { id: 'today', label: 'Today', icon: Sun, tabs: [{ to: '/', label: 'Today', perm: 'cockpit.read' }] },
  {
    id: 'bookings',
    label: 'Bookings',
    icon: ClipboardList,
    tabs: [
      { to: '/bookings', label: 'List', perm: 'reservations.read' },
      { to: '/leads', label: 'Leads', perm: 'crm.leads.read' },
    ],
  },
  {
    id: 'calendar',
    label: 'Calendar',
    icon: CalendarDays,
    tabs: [{ to: '/calendar', label: 'Calendar', perm: 'reservations.read' }],
  },
  {
    id: 'units',
    label: 'Units',
    icon: BedDouble,
    tabs: [
      // One list for everyone who may see units; guest names and live state come with cockpit.read.
      { to: '/units', label: 'All units', perm: 'rooms.read' },
      { to: '/housekeeping', label: 'Cleaning', perm: 'housekeeping.read' },
      { to: '/maintenance', label: 'Repairs', perm: 'maintenance.read' },
    ],
  },
  {
    id: 'guests',
    label: 'Guests',
    icon: Users,
    tabs: [
      { to: '/guests', label: 'Guest list', perm: 'crm.contacts.read' },
      { to: '/marketing', label: 'Marketing', perm: 'reports.read' },
    ],
  },
  {
    id: 'money',
    label: 'Money',
    icon: Wallet,
    // (2026-12-28) Eleven screens, drawn as five tabs. Each screen keeps its own address and its
    // own permission — a group is only a heading, it never opens anything by itself.
    tabs: [
      { to: '/finance', label: 'Overview', perm: 'invoices.read', group: 'Owed' },
      { to: '/invoices', label: 'Invoices', perm: 'invoices.read', group: 'Owed' },
      { to: '/overrides', label: 'Overrides', perm: 'invoices.read', group: 'Owed' },
      { to: '/payments', label: 'Payments', perm: 'payments.read', group: 'Payments & cash' },
      { to: '/cash', label: 'Cash', perm: 'cash.take', group: 'Payments & cash' },
      { to: '/expenses', label: 'Repair costs', perm: 'expenses.read', group: 'Costs' },
      { to: '/operating-expenses', label: 'Operating costs', perm: 'opex.read', group: 'Costs' },
      { to: '/payroll', label: 'Payroll', perm: 'payroll.read' },
      { to: '/reports', label: 'Reports', perm: 'reports.read', group: 'Reports' },
      { to: '/owners', label: 'Owner statements', perm: 'reports.read', group: 'Reports' },
      { to: '/operations', label: 'Trends', perm: 'reports.read', group: 'Reports' },
    ],
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: Settings,
    tabs: [
      // (Re-test 3) Setting up properties is admin work; everyone else still reads their own
      // property through the picker (/auth/me), not this screen.
      { to: '/properties', label: 'Properties', perm: 'properties.update' },
      { to: '/pricing', label: 'Pricing', perm: 'pricing.read' },
      { to: '/users', label: 'Users & Roles', perm: 'users.read' },
      { to: '/files', label: 'Files', perm: 'files.library' },
      { to: '/settings', label: 'My account' },
    ],
  },
];

type HasPerm = (perm: string) => boolean;

/** A tab counts as someone's work only when it needs a permission — "My account" is for everyone. */
const isWork = (t: PlaceTab) => !!t.perm;

/**
 * Tabs in the order this person works. Someone who can't open Today (maintenance) comes to Units
 * for the repairs and only looks a unit up now and then, so the unit list goes last for them —
 * otherwise it would become their first screen after login.
 */
function inWorkOrder(tabs: PlaceTab[], hasPerm: HasPerm): PlaceTab[] {
  if (hasPerm('cockpit.read')) return tabs;
  return [...tabs.filter((t) => t.to !== '/units'), ...tabs.filter((t) => t.to === '/units')];
}

/**
 * The places this person can use, each with only the tabs they can open. A place whose only open
 * tab is "My account" is left out: a cleaner reaches their password from the top bar instead of
 * a Settings place with nothing else in it.
 */
export function placesFor(hasPerm: HasPerm): Place[] {
  return PLACES.map((p) => ({ ...p, tabs: inWorkOrder(p.tabs.filter((t) => !t.perm || hasPerm(t.perm)), hasPerm) })).filter((p) =>
    p.tabs.some(isWork),
  );
}

/**
 * The tabs to draw for a place, from the screens this person can open (pass `placesFor`'s tabs).
 * A screen with no group is a tab of its own. Built after the permission filter, so a group shows
 * only when something in it is theirs, and its first screen is always one they can open.
 */
export function groupsOf(tabs: PlaceTab[]): TabGroup[] {
  const groups: TabGroup[] = [];
  for (const t of tabs) {
    const label = t.group ?? t.label;
    const existing = groups.find((g) => g.label === label);
    if (existing) existing.screens.push(t);
    else groups.push({ label, screens: [t] });
  }
  return groups;
}

/** `/` matches exactly; every other tab also owns its sub-pages (`/maintenance/all`). */
function owns(tab: PlaceTab, pathname: string): boolean {
  return tab.to === '/' ? pathname === '/' : pathname === tab.to || pathname.startsWith(tab.to + '/');
}

/** The place and tab a URL belongs to. */
export function whereIs(pathname: string): { place: Place; tab: PlaceTab } | null {
  for (const place of PLACES) {
    const tab = place.tabs.find((t) => owns(t, pathname));
    if (tab) return { place, tab };
  }
  return null;
}

/**
 * Where someone lands after login: Today, if they may open it; otherwise the place with the most
 * screens they can use (ties keep menu order), at its first one — accounts lands in Money,
 * maintenance and contractors on Repairs. Null means they can open no work screen at all.
 */
export function homePathFor(hasPerm: HasPerm): string | null {
  if (hasPerm('cockpit.read')) return '/';
  let best: { to: string; count: number } | null = null;
  for (const place of placesFor(hasPerm)) {
    const open = place.tabs.filter(isWork);
    if (!best || open.length > best.count) best = { to: open[0]!.to, count: open.length };
  }
  return best?.to ?? null;
}

/**
 * The permission a screen needs, by URL, so `/invoices/:id/print` needs what `/invoices` needs.
 * Null means "any signed-in user" or "not a menu screen". `/` is left to HomeRoute, which sends
 * anyone who can't open Today to their own first screen instead of a "no access" page.
 */
export function permForPath(pathname: string): string | null {
  if (pathname === '/') return null;
  return whereIs(pathname)?.tab.perm ?? null;
}

/** (Re-test round 3) The browser-tab title, so a row of open tabs can be told apart. */
export function titleForPath(pathname: string): string {
  const at = whereIs(pathname);
  if (!at) return 'Lifestyle Operations';
  const { place, tab } = at;
  return `${place.tabs.length > 1 ? `${tab.label} · ${place.label}` : place.label} · Lifestyle`;
}
