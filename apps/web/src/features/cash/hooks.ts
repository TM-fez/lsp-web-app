import { useMutation, useQuery } from '@tanstack/react-query';
import { bankCash, getCashBoard, receiveCash, takeCash, type BankCashInput, type ReceiveCashInput } from '@/lib/api/cash';
import { errMessage } from '@/lib/api/errors';
import { useInvalidateStays } from '@/features/stays/hooks';
import { toast } from '@/store/toast';

const CASH_KEY = ['cash'] as const;

export function useCashBoard(enabled = true) {
  return useQuery({ queryKey: CASH_KEY, queryFn: getCashBoard, refetchInterval: 20_000, enabled });
}

export function useTakeCash() {
  const invalidate = useInvalidateStays();
  return useMutation({
    mutationFn: ({ key, ...input }: { reservation_id: string; amount: number; note?: string; key: string }) => takeCash(input, key),
    onSuccess: () => {
      toast.success('Cash recorded — hand it to Accounts when you can');
      invalidate();
    },
    onError: (e) => toast.error(errMessage(e)),
  });
}

export function useReceiveCash() {
  const invalidate = useInvalidateStays();
  return useMutation({
    mutationFn: ({ input, key }: { input: ReceiveCashInput; key: string }) => receiveCash(input, key),
    onSuccess: () => {
      toast.success('Counted and received');
      invalidate();
    },
    onError: (e) => toast.error(errMessage(e)),
  });
}

export function useBankCash() {
  const invalidate = useInvalidateStays();
  return useMutation({
    mutationFn: ({ input, key }: { input: BankCashInput; key: string }) => bankCash(input, key),
    onSuccess: () => {
      toast.success('Deposit recorded');
      invalidate();
    },
    onError: (e) => toast.error(errMessage(e)),
  });
}
