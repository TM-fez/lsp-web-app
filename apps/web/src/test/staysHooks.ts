import { vi } from 'vitest';

const idle = { mutateAsync: vi.fn(), mutate: vi.fn(), isPending: false };

/** (091) The stays hooks with nothing on the bill and nothing in flight, for tests about other things. */
export const idleStaysHooks = {
  useInvalidateStays: () => () => {},
  useNeedsAnswer: () => ({ data: [], isLoading: false, isError: false, refetch: vi.fn() }),
  useOverrides: () => ({ data: undefined, isLoading: true, isError: false, refetch: vi.fn() }),
  useStayInUnit: () => ({ data: null, isLoading: false, isError: false, refetch: vi.fn() }),
  useStayBill: () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() }),
  useAnswerPreview: () => ({ data: undefined, isLoading: true, isError: false, refetch: vi.fn() }),
  useAnswerMany: () => idle,
  useUndoMany: () => idle,
  useRecordStay: () => idle,
  useRecordPastStay: () => idle,
  useUndoClosed: () => idle,
  useAddCharge: () => idle,
  useWaiveCharge: () => idle,
  useSetStayPrice: () => idle,
  useWriteOff: () => idle,
};
