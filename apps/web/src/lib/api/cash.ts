import { api } from './client';
import { idempotencyConfig } from './idempotency';

export interface CashHolder {
  user_id: string;
  name: string;
  amount: number;
  payments: number;
  since: string;
}

export interface CashHandover {
  id: string;
  from_name: string;
  received_by_name: string;
  expected_amount: number;
  counted_amount: number;
  difference_reason: string | null;
  received_at: string;
}

export interface BankDeposit {
  id: string;
  reference: string;
  amount: number;
  deposited_on: string;
  created_by_name: string;
}

/** Where the cash is: with a person, counted and waiting, or in the bank. */
export interface CashBoard {
  in_hand: CashHolder[];
  to_bank: CashHandover[];
  banked: BankDeposit[];
}

export interface ReceiveCashInput {
  from_user_id: string;
  expected_amount: number;
  counted_amount: number;
  difference_reason?: string;
}

export interface BankCashInput {
  handover_ids: string[];
  reference: string;
  deposited_on: string;
}

export async function getCashBoard(): Promise<CashBoard> {
  const { data } = await api.get<CashBoard>('/cash');
  return data;
}

export async function takeCash(input: { reservation_id: string; amount: number; note?: string }, key?: string): Promise<void> {
  await api.post('/cash', input, idempotencyConfig(key));
}

export async function receiveCash(input: ReceiveCashInput, key?: string): Promise<void> {
  await api.post('/cash/received', input, idempotencyConfig(key));
}

export async function bankCash(input: BankCashInput, key?: string): Promise<void> {
  await api.post('/cash/banked', input, idempotencyConfig(key));
}
