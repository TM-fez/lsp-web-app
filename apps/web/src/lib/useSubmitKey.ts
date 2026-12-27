import { useRef } from 'react';
import { newIdempotencyKey } from '@/lib/api/idempotency';

/**
 * (091) One Idempotency-Key per thing being entered: a double click or a retry replays the first
 * request, and `renew()` after a success makes the next entry a new one.
 */
export function useSubmitKey(): { current: () => string; renew: () => void } {
  const key = useRef('');
  return {
    current: () => (key.current ||= newIdempotencyKey()),
    renew: () => {
      key.current = '';
    },
  };
}
