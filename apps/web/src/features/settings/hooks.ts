import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  getSettings,
  updateSettings,
  changePassword,
  type UpdateSettingsInput,
  type ChangePasswordInput,
} from '@/lib/api/settings';
import { confirmTwoStep, getTwoStep, startTwoStep, turnOffTwoStep } from '@/lib/api/auth';
import { errMessage } from '@/lib/api/errors';
import { toast } from '@/store/toast';

const SETTINGS_KEY = ['settings'] as const;

export function useSettings(enabled = true) {
  return useQuery({ queryKey: SETTINGS_KEY, queryFn: getSettings, enabled });
}

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateSettingsInput) => updateSettings(input),
    onSuccess: (data) => {
      toast.success('Settings saved');
      qc.setQueryData(SETTINGS_KEY, data);
    },
    onError: (e) => toast.error(errMessage(e)),
  });
}

export function useChangePassword() {
  return useMutation({
    mutationFn: (input: ChangePasswordInput) => changePassword(input),
    onSuccess: () => toast.success('Password changed — you’ve been signed out on other devices'),
    onError: (e) => toast.error(errMessage(e)),
  });
}

const TWO_STEP_KEY = ['two-step'] as const;

export function useTwoStep() {
  return useQuery({ queryKey: TWO_STEP_KEY, queryFn: getTwoStep });
}

export function useStartTwoStep() {
  return useMutation({ mutationFn: (password: string) => startTwoStep(password), onError: (e) => toast.error(errMessage(e)) });
}

export function useConfirmTwoStep() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => confirmTwoStep(code),
    onSuccess: () => {
      toast.success('Two-step login is on');
      qc.invalidateQueries({ queryKey: TWO_STEP_KEY });
    },
    onError: (e) => toast.error(errMessage(e)),
  });
}

export function useTurnOffTwoStep() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (password: string) => turnOffTwoStep(password),
    onSuccess: () => {
      toast.success('Two-step login is off');
      qc.invalidateQueries({ queryKey: TWO_STEP_KEY });
    },
    onError: (e) => toast.error(errMessage(e)),
  });
}
