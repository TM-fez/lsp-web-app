import { useSyncExternalStore } from 'react';

/**
 * (R6) True below Tailwind's `lg` breakpoint (1024 px) — a phone, or a tablet held upright.
 * (2026-12-28: was 640 px; on an upright tablet Mark paid was still off the side.)
 *
 * Wide money tables (Invoices) can't be squeezed into 390 px: the amount, status and the
 * action button end up off-screen behind a sideways scroll. Those screens render a card
 * list instead on a phone. Choosing in JS rather than CSS keeps ONE copy of each row on
 * the page (no duplicate buttons, no duplicate text for screen readers or tests). Where
 * `matchMedia` is missing (old browsers, jsdom) it answers false — the desktop table.
 */
const QUERY = '(max-width: 1023px)';

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const mq = window.matchMedia(QUERY);
  mq.addEventListener?.('change', onChange);
  return () => mq.removeEventListener?.('change', onChange);
}

function snapshot(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(QUERY).matches;
}

export function useSmallScreen(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
