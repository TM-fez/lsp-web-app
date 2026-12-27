import { api } from './client';
import type { LoginResponse, MeResponse, TwoStepRequired } from '@/types';

export async function login(email: string, password: string, code?: string): Promise<LoginResponse | TwoStepRequired> {
  const { data } = await api.post<LoginResponse | TwoStepRequired>('/auth/login', { email, password, ...(code ? { code } : {}) });
  return data;
}

export interface TwoStepStatus {
  enabled: boolean;
  backup_codes_left: number;
}

export async function getTwoStep(): Promise<TwoStepStatus> {
  const { data } = await api.get<TwoStepStatus>('/auth/two-step');
  return data;
}

export async function startTwoStep(password: string): Promise<{ secret: string; otpauth_url: string }> {
  const { data } = await api.post<{ secret: string; otpauth_url: string }>('/auth/two-step/start', { password });
  return data;
}

export async function confirmTwoStep(code: string): Promise<{ backup_codes: string[] }> {
  const { data } = await api.post<{ backup_codes: string[] }>('/auth/two-step/confirm', { code });
  return data;
}

export async function turnOffTwoStep(password: string): Promise<void> {
  await api.post('/auth/two-step/off', { password });
}

/** The signed-in user, including the properties they may enter (for the picker). */
export async function fetchMe(): Promise<MeResponse> {
  const { data } = await api.get<MeResponse>('/auth/me');
  return data;
}

export async function logout(): Promise<void> {
  await api.post('/auth/logout');
}
