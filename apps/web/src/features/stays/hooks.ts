import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  addCharge,
  answerMany,
  getNeedsAnswer,
  getOverrides,
  getStayBill,
  getStayInUnit,
  previewAnswers,
  recordPastStay,
  recordStay,
  setStayPrice,
  undoClosed,
  undoMany,
  waiveCharge,
  writeOff,
  type AddChargeInput,
  type GroupAnswer,
  type NewPastStayInput,
  type RecordStayInput,
} from '@/lib/api/stays';
import { errMessage } from '@/lib/api/errors';
import { toast } from '@/store/toast';

// Under ['reservations'] on purpose: every booking or payment change already refreshes that prefix.
const STAYS_KEY = ['reservations', 'stays'] as const;
const LIVE_MS = 20_000;

/** Anything here can change a booking, its money and the day's lists, so all of them re-read. */
export function useInvalidateStays() {
  const qc = useQueryClient();
  return () => {
    for (const key of [['reservations'], ['cockpit-board'], ['finance'], ['invoices'], ['cash']]) {
      qc.invalidateQueries({ queryKey: key });
    }
  };
}

export function useNeedsAnswer(enabled = true) {
  return useQuery({ queryKey: [...STAYS_KEY, 'needs-answer'], queryFn: getNeedsAnswer, refetchInterval: LIVE_MS, enabled });
}

/** Always asked afresh: it is what the person is about to agree to. */
export function useAnswerPreview(ids: string[], answer: GroupAnswer, enabled: boolean) {
  return useQuery({
    queryKey: [...STAYS_KEY, 'answer-preview', answer, ids],
    queryFn: () => previewAnswers(ids, answer),
    enabled,
    staleTime: 0,
    gcTime: 0,
  });
}

// No success toast on these two: the box they are pressed in says what happened, booking by booking.
export function useAnswerMany() {
  const invalidate = useInvalidateStays();
  return useMutation({
    mutationFn: ({ ids, answer }: { ids: string[]; answer: GroupAnswer }) => answerMany(ids, answer),
    onError: (e) => toast.error(errMessage(e)),
    // Settled, not success: a reply lost on the way back may still have answered some of them.
    onSettled: invalidate,
  });
}

export function useUndoMany() {
  const invalidate = useInvalidateStays();
  return useMutation({
    mutationFn: (ids: string[]) => undoMany(ids),
    onError: (e) => toast.error(errMessage(e)),
    onSettled: invalidate,
  });
}

export function useOverrides(page: number) {
  return useQuery({ queryKey: [...STAYS_KEY, 'overrides', page], queryFn: () => getOverrides(page), placeholderData: keepPreviousData });
}

export function useStayInUnit(roomId: string | undefined) {
  return useQuery({ queryKey: [...STAYS_KEY, 'unit', roomId], queryFn: () => getStayInUnit(roomId!), enabled: !!roomId, staleTime: 0 });
}

export function useStayBill(id: string, enabled: boolean) {
  return useQuery({ queryKey: [...STAYS_KEY, 'bill', id], queryFn: () => getStayBill(id), enabled });
}

export function useRecordStay() {
  const invalidate = useInvalidateStays();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: RecordStayInput }) => recordStay(id, input),
    onSuccess: () => {
      toast.success('Recorded — they stayed, and the bill is ready');
      invalidate();
    },
    onError: (e) => toast.error(errMessage(e)),
  });
}

export function useRecordPastStay() {
  const invalidate = useInvalidateStays();
  return useMutation({
    mutationFn: ({ input, key }: { input: NewPastStayInput; key: string }) => recordPastStay(input, key),
    onSuccess: () => {
      toast.success('Past stay recorded');
      invalidate();
    },
    onError: (e) => toast.error(errMessage(e)),
  });
}

export function useUndoClosed() {
  const invalidate = useInvalidateStays();
  return useMutation({
    mutationFn: (id: string) => undoClosed(id),
    onSuccess: () => {
      toast.success('Undone — the booking is back as it was');
      invalidate();
    },
    onError: (e) => toast.error(errMessage(e)),
  });
}

export function useAddCharge() {
  const invalidate = useInvalidateStays();
  return useMutation({
    mutationFn: ({ id, input, key }: { id: string; input: AddChargeInput; key: string }) => addCharge(id, input, key),
    onSuccess: () => {
      toast.success('Added to the guest’s bill');
      invalidate();
    },
    onError: (e) => toast.error(errMessage(e)),
  });
}

export function useWaiveCharge() {
  const invalidate = useInvalidateStays();
  return useMutation({
    mutationFn: ({ chargeId, reason }: { chargeId: string; reason: string }) => waiveCharge(chargeId, reason),
    onSuccess: () => {
      toast.success('Taken off the bill');
      invalidate();
    },
    onError: (e) => toast.error(errMessage(e)),
  });
}

export function useSetStayPrice() {
  const invalidate = useInvalidateStays();
  return useMutation({
    mutationFn: ({ id, amount, reason, key }: MoneyChange) => setStayPrice(id, { nightly_amount: amount, reason }, key),
    onSuccess: () => {
      toast.success('New price set');
      invalidate();
    },
    onError: (e) => toast.error(errMessage(e)),
  });
}

export function useWriteOff() {
  const invalidate = useInvalidateStays();
  return useMutation({
    mutationFn: ({ id, amount, reason, key }: MoneyChange) => writeOff(id, { amount, reason }, key),
    onSuccess: () => {
      toast.success('Written off — nobody will be asked for it again');
      invalidate();
    },
    onError: (e) => toast.error(errMessage(e)),
  });
}

export interface MoneyChange {
  id: string;
  amount: number;
  reason: string;
  key: string;
}
