import { describe, it, expect } from 'vitest';
import { PLACES, groupsOf, homePathFor, permForPath, placesFor, titleForPath, whereIs } from './nav';
import { ROLE_PERMISSIONS } from '@/test/rolePermissions';

const as = (role: string) => (perm: string) => ROLE_PERMISSIONS[role]!.includes(perm);
const perms = (...p: string[]) => (perm: string) => p.includes(perm);
const ids = (role: string) => placesFor(as(role)).map((p) => p.id);

describe('the places in the menu', () => {
  it('gives each role only the places it can use', () => {
    expect(ids('admin')).toEqual(['today', 'bookings', 'calendar', 'units', 'guests', 'money', 'settings']);
    expect(ids('reception')).toEqual(['today', 'bookings', 'calendar', 'units', 'guests', 'money', 'settings']);
    expect(ids('accounts')).toEqual(['bookings', 'calendar', 'units', 'guests', 'money', 'settings']);
    // (091) Money for a cleaner is one tab: the cash they are holding.
    expect(ids('housekeeping')).toEqual(['today', 'units', 'money']);
    expect(ids('maintenance')).toEqual(['units']);
    expect(ids('contractor')).toEqual(['units']);
  });

  it('shows only the tabs a role can open — reception sees Invoices, never Payroll', () => {
    const money = placesFor(as('reception')).find((p) => p.id === 'money')!;
    expect(money.tabs.map((t) => t.to)).toEqual(['/finance', '/invoices', '/overrides', '/payments', '/cash']);
  });

  it('has one Units list for everyone who may see units, after the repairs for maintenance', () => {
    const units = (role: string) => placesFor(as(role)).find((p) => p.id === 'units')!.tabs.map((t) => t.label);
    expect(units('reception')).toEqual(['All units', 'Cleaning']);
    expect(units('operations')).toEqual(['All units', 'Cleaning', 'Repairs']);
    expect(units('accounts')).toEqual(['All units']);
    expect(units('maintenance')).toEqual(['Repairs', 'All units']);
    expect(units('contractor')).toEqual(['Repairs']);
  });

  it('never lists the same screen twice', () => {
    const all = PLACES.flatMap((p) => p.tabs.map((t) => t.to));
    expect(new Set(all).size).toBe(all.length);
  });
});

// (2026-12-28) Eleven Money tabs became five. Grouping is only how they are drawn: which screens a
// role can open is still decided screen by screen.
describe('the Money tabs', () => {
  const money = (role: string) =>
    groupsOf(placesFor(as(role)).find((p) => p.id === 'money')?.tabs ?? []).map((g) => [g.label, ...g.screens.map((s) => s.to)]);

  it('draws five tabs holding all eleven screens for an admin', () => {
    expect(money('admin')).toEqual([
      ['Owed', '/finance', '/invoices', '/overrides'],
      ['Payments & cash', '/payments', '/cash'],
      ['Costs', '/expenses', '/operating-expenses'],
      ['Payroll', '/payroll'],
      ['Reports', '/reports', '/owners', '/operations'],
    ]);
    expect(money('accounts')).toEqual(money('admin'));
  });

  it('shows each other role only what it could already open', () => {
    expect(money('reception')).toEqual([['Owed', '/finance', '/invoices', '/overrides'], ['Payments & cash', '/payments', '/cash']]);
    expect(money('operations')).toEqual([['Payments & cash', '/cash'], ['Costs', '/expenses'], ['Reports', '/reports', '/owners', '/operations']]);
    expect(money('housekeeping')).toEqual([['Payments & cash', '/cash']]);
    expect(money('maintenance')).toEqual([]);
    expect(money('contractor')).toEqual([]);
  });

  it('leaves the places without groups as they were — one tab per screen', () => {
    const units = PLACES.find((p) => p.id === 'units')!;
    expect(groupsOf(units.tabs).map((g) => g.label)).toEqual(units.tabs.map((t) => t.label));
  });
});

describe('whereIs', () => {
  it('places a screen and its sub-pages', () => {
    expect(whereIs('/maintenance/all')?.place.id).toBe('units');
    expect(whereIs('/leads')?.place.id).toBe('bookings');
    expect(whereIs('/bookings/abc')?.tab.to).toBe('/bookings');
    expect(whereIs('/operations')?.place.id).toBe('money');
  });

  it('does not let "/" swallow other routes', () => {
    expect(whereIs('/')?.place.id).toBe('today');
    expect(whereIs('/nope')).toBeNull();
  });
});

describe('homePathFor', () => {
  it('opens Today for anyone who may see it', () => {
    for (const role of ['admin', 'operations', 'reception', 'housekeeping']) expect(homePathFor(as(role))).toBe('/');
  });

  it('sends everyone else to where most of their work is', () => {
    expect(homePathFor(as('accounts'))).toBe('/finance');
    expect(homePathFor(as('maintenance'))).toBe('/maintenance');
    expect(homePathFor(as('contractor'))).toBe('/maintenance');
    expect(homePathFor(perms('payments.read'))).toBe('/payments');
  });

  it('returns null when no work screen is permitted — My account alone is not a home', () => {
    expect(homePathFor(perms())).toBeNull();
  });
});

describe('permForPath', () => {
  it('maps a screen, and its sub-pages, to the permission its tab needs', () => {
    expect(permForPath('/invoices')).toBe('invoices.read');
    expect(permForPath('/invoices/abc/print')).toBe('invoices.read');
    expect(permForPath('/maintenance/all')).toBe('maintenance.read');
    expect(permForPath('/payroll')).toBe('payroll.read');
  });

  it('leaves My account open to everyone, and / to HomeRoute', () => {
    expect(permForPath('/settings')).toBeNull();
    expect(permForPath('/')).toBeNull();
  });
});

describe('titleForPath', () => {
  it('names the tab after the screen', () => {
    expect(titleForPath('/invoices')).toBe('Invoices · Money · Lifestyle');
    expect(titleForPath('/maintenance/all')).toBe('Repairs · Units · Lifestyle');
    expect(titleForPath('/')).toBe('Today · Lifestyle');
    expect(titleForPath('/nowhere')).toBe('Lifestyle Operations');
  });
});
