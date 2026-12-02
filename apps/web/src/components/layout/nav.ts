import {
  LayoutDashboard,
  MessageSquareText,
  CalendarCheck,
  CalendarDays,
  Users,
  Sparkles,
  Wrench,
  TrendingUp,
  Megaphone,
  Wallet,
  Receipt,
  FileText,
  CreditCard,
  Banknote,
  BarChart3,
  HandCoins,
  Gauge,
  Building2,
  BedDouble,
  Tags,
  ShieldCheck,
  FolderOpen,
  Settings,
  type LucideIcon,
} from 'lucide-react';

export type WorkspaceId = 'OPERATIONS' | 'FINANCE' | 'ADMIN';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Permission required to use a BUILT item. Unbuilt items are roadmap-only. */
  perm?: string;
  /** false → rendered as a muted, non-clickable "Soon" entry (the planned shelf). */
  built: boolean;
}

export interface WorkspaceDef {
  id: WorkspaceId;
  label: string;
  icon: LucideIcon;
  items: NavItem[];
}

/**
 * The whole left nav, grouped into the three workspaces the mode-switch flips
 * between. Built screens become real links (perm-gated); not-yet-built screens
 * show as "Soon" so the full planned workspace stays visible.
 */
export const WORKSPACES: WorkspaceDef[] = [
  {
    id: 'OPERATIONS',
    label: 'Operations',
    icon: LayoutDashboard,
    items: [
      { to: '/', label: 'Cockpit', icon: LayoutDashboard, perm: 'cockpit.read', built: true },
      { to: '/leads', label: 'Leads', icon: MessageSquareText, perm: 'crm.leads.read', built: true },
      { to: '/reservations', label: 'Reservations', icon: CalendarCheck, perm: 'reservations.read', built: true },
      { to: '/calendar', label: 'Calendar', icon: CalendarDays, perm: 'reservations.read', built: true },
      { to: '/guests', label: 'Guests', icon: Users, perm: 'crm.contacts.read', built: true },
      { to: '/housekeeping', label: 'Housekeeping', icon: Sparkles, perm: 'housekeeping.read', built: true },
      { to: '/maintenance', label: 'Maintenance', icon: Wrench, perm: 'maintenance.read', built: true },
      { to: '/operations', label: 'Trends', icon: TrendingUp, perm: 'reports.read', built: true },
      { to: '/marketing', label: 'Marketing', icon: Megaphone, perm: 'reports.read', built: true },
    ],
  },
  {
    id: 'FINANCE',
    label: 'Finance',
    icon: Wallet,
    items: [
      { to: '/finance', label: 'Cockpit', icon: Gauge, perm: 'invoices.read', built: true },
      { to: '/invoices', label: 'Invoices', icon: FileText, perm: 'invoices.read', built: true },
      { to: '/payments', label: 'Payments', icon: CreditCard, perm: 'payments.read', built: true },
      { to: '/expenses', label: 'Expenses', icon: Receipt, perm: 'expenses.read', built: true },
      { to: '/operating-expenses', label: 'Operating costs', icon: Banknote, perm: 'opex.read', built: true },
      { to: '/payroll', label: 'Payroll', icon: Users, perm: 'payroll.read', built: true },
      { to: '/reports', label: 'Reports', icon: BarChart3, perm: 'reports.read', built: true },
      { to: '/owners', label: 'Owner statements', icon: HandCoins, perm: 'reports.read', built: true },
    ],
  },
  {
    id: 'ADMIN',
    label: 'Admin',
    icon: Settings,
    items: [
      // (Re-test 3) Setting up properties is admin work; everyone else still reads their own
      // property through the picker (/auth/me), not this screen.
      { to: '/properties', label: 'Properties', icon: Building2, perm: 'properties.update', built: true },
      { to: '/rooms', label: 'Rooms', icon: BedDouble, perm: 'rooms.read', built: true },
      { to: '/pricing', label: 'Pricing', icon: Tags, perm: 'pricing.read', built: true },
      { to: '/users', label: 'Users & Roles', icon: ShieldCheck, perm: 'users.read', built: true },
      { to: '/files', label: 'Files', icon: FolderOpen, perm: 'files.library', built: true },
      { to: '/settings', label: 'Settings', icon: Settings, built: true },
    ],
  },
];

export const DEFAULT_WORKSPACE: WorkspaceId = 'OPERATIONS';

/**
 * Route that renders a workspace's "coming soon" placeholder, for workspaces with
 * nothing built yet. Every workspace now has at least one built screen (Finance
 * landed its Cockpit in P4.2), so this is empty — kept as the seam for any future
 * workspace that ships before its first screen.
 */
export const WORKSPACE_PLACEHOLDER: Partial<Record<WorkspaceId, string>> = {};

export function getWorkspace(id: WorkspaceId): WorkspaceDef {
  return WORKSPACES.find((w) => w.id === id) ?? WORKSPACES[0];
}

/**
 * (R6 item 20) The workspaces worth offering this user: those with a screen they can open.
 * Maintenance, housekeeping and contractor logins were shown a Finance workspace with
 * nothing in it. A screen with no permission (Settings) counts, so Admin stays for everyone.
 */
export function workspacesFor(hasPerm: (perm: string) => boolean): WorkspaceDef[] {
  return WORKSPACES.filter((ws) => ws.items.some((i) => i.built && (!i.perm || hasPerm(i.perm))));
}

/** Which workspace a pathname belongs to (longest-prefix match; URL is the source of truth). */
export function workspaceForPath(pathname: string): WorkspaceId {
  // Placeholder pages keep their own workspace selected.
  for (const [id, path] of Object.entries(WORKSPACE_PLACEHOLDER) as [WorkspaceId, string][]) {
    if (pathname === path) return id;
  }
  let best: { id: WorkspaceId; len: number } | null = null;
  for (const ws of WORKSPACES) {
    for (const item of ws.items) {
      const matches =
        item.to === '/' ? pathname === '/' : pathname === item.to || pathname.startsWith(item.to + '/');
      if (matches && (!best || item.to.length > best.len)) {
        best = { id: ws.id, len: item.to.length };
      }
    }
  }
  return best?.id ?? DEFAULT_WORKSPACE;
}

/** Where to navigate when switching INTO a workspace: its first reachable screen. */
export function landingRoute(id: WorkspaceId, hasPerm: (perm: string) => boolean): string {
  const ws = getWorkspace(id);
  const firstPermitted = ws.items.find((i) => i.built && (!i.perm || hasPerm(i.perm)));
  if (firstPermitted) return firstPermitted.to;
  const firstBuilt = ws.items.find((i) => i.built);
  if (firstBuilt) return firstBuilt.to;
  return WORKSPACE_PLACEHOLDER[id] ?? '/';
}

/**
 * Where a user should land after login. Login always went to `/`, the Operations
 * cockpit, which needs `cockpit.read` — so a role without it (accounts) opened the app on
 * a forbidden page. Anyone who may open the cockpit keeps it; anyone else goes to the
 * workspace where they can open the most screens (ties keep nav order), at its first
 * screen they can open — accounts lands in Finance, not on an Operations chart.
 * Null means the user can open no built screen at all.
 *
 * (P7) Only perm-gated screens count. Settings is open to everyone (your own password)
 * but is nobody's work — it must not tip which workspace someone lands in, nor give a
 * user with no real screens a "home".
 */
export function homePathFor(hasPerm: (perm: string) => boolean): string | null {
  if (hasPerm('cockpit.read')) return '/';
  let best: { to: string; count: number } | null = null;
  for (const ws of WORKSPACES) {
    const open = ws.items.filter((i) => i.built && !!i.perm && hasPerm(i.perm));
    if (open.length > 0 && (!best || open.length > best.count)) {
      best = { to: open[0]!.to, count: open.length };
    }
  }
  return best?.to ?? null;
}

/**
 * The permission a screen needs, by URL — the nav's own `perm`, longest-prefix match, so
 * `/maintenance/all` needs what `/maintenance` needs and `/invoices/:id/print` what
 * `/invoices` needs. Null means "any signed-in user" (Settings) or "not a nav screen".
 *
 * (Re-test 2026-10-04) Typing a URL used to open any screen: the server refused the data,
 * so the page rendered an empty shell or "the server didn't respond". RouteGuard reads
 * this to show a plain "no access" page instead. `/` is left to HomeRoute, which already
 * redirects anyone without the cockpit to their own home.
 */
/**
 * (Desk) The Desk's own screens. They sit outside the three workspaces on purpose — the Desk is
 * organised by the day, not by department — but the same guard and tab-title rules apply, so
 * they are listed here for permForPath / titleForPath. Each `perm` is the one its main request
 * needs on the server (cockpit board, reservations list, contacts list).
 */
export const DESK_ITEMS: { to: string; label: string; perm: string }[] = [
  { to: '/desk', label: 'Today', perm: 'cockpit.read' },
  { to: '/desk/bookings', label: 'Bookings', perm: 'reservations.read' },
  { to: '/desk/units', label: 'Units', perm: 'cockpit.read' },
  { to: '/desk/guests', label: 'Guests', perm: 'crm.contacts.read' },
];

/** The Desk item for this exact path (Desk screens have no sub-pages). */
function deskItemFor(pathname: string) {
  const path = pathname.replace(/\/+$/, '') || '/';
  return DESK_ITEMS.find((d) => d.to === path) ?? null;
}

export function permForPath(pathname: string): string | null {
  const desk = deskItemFor(pathname);
  if (desk) return desk.perm;
  let best: { perm: string | null; len: number } | null = null;
  for (const ws of WORKSPACES) {
    for (const item of ws.items) {
      if (!item.built || item.to === '/') continue;
      const matches = pathname === item.to || pathname.startsWith(item.to + '/');
      if (matches && (!best || item.to.length > best.len)) {
        best = { perm: item.perm ?? null, len: item.to.length };
      }
    }
  }
  return best?.perm ?? null;
}

/**
 * (Re-test round 3) The browser-tab title for a screen — every page used to share one
 * title, so a row of open tabs all read the same. Longest-prefix match on the nav, like
 * permForPath; anything else (and the cockpit) gets the plain product name.
 */
export function titleForPath(pathname: string): string {
  const desk = deskItemFor(pathname);
  if (desk) return `${desk.label} · Desk · Lifestyle`;
  let best: { label: string; len: number } | null = null;
  for (const ws of WORKSPACES) {
    for (const item of ws.items) {
      if (!item.built) continue;
      const matches = item.to === '/' ? pathname === '/' : pathname === item.to || pathname.startsWith(item.to + '/');
      if (matches && (!best || item.to.length > best.len)) {
        best = { label: item.to === '/' ? 'Cockpit' : `${item.label}${ws.id === 'FINANCE' && item.label === 'Cockpit' ? ' · Finance' : ''}`, len: item.to.length };
      }
    }
  }
  return best ? `${best.label} · Lifestyle` : 'Lifestyle Operations';
}
