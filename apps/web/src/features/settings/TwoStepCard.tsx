import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { useConfirmTwoStep, useStartTwoStep, useTurnOffTwoStep, useTwoStep } from './hooks';

/**
 * (091) Two-step login: after the password, a 6-digit code from the person's phone. Nothing is
 * switched on until one code has worked, so an abandoned set-up can't lock anyone out — and an
 * admin resetting the password switches it off for someone who lost their phone.
 */
export function TwoStepCard() {
  const status = useTwoStep();
  const start = useStartTwoStep();
  const confirm = useConfirmTwoStep();
  const off = useTurnOffTwoStep();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<{ secret: string; otpauth_url: string } | null>(null);
  const [backup, setBackup] = useState<string[] | null>(null);
  const on = !!status.data?.enabled;
  const busy = start.isPending || confirm.isPending || off.isPending;

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!password || busy) return;
    try {
      if (on) await off.mutateAsync(password);
      else setSetup(await start.mutateAsync(password));
      setPassword('');
    } catch {
      /* hook surfaces the error toast */
    }
  }

  async function submitCode(e: React.FormEvent) {
    e.preventDefault();
    if (code.length !== 6 || busy) return;
    try {
      setBackup((await confirm.mutateAsync(code)).backup_codes);
      setSetup(null);
      setCode('');
    } catch {
      /* hook surfaces the error toast */
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4" /> Two-step login {on && <span className="text-sm font-normal text-forest">— on</span>}
        </CardTitle>
        <p className="text-xs text-slate-500">
          After your password, you also type a 6-digit code from an app on your phone. Somebody who learns your password still can’t get in.
        </p>
      </CardHeader>
      <CardContent className="flex max-w-md flex-col gap-4">
        {backup && (
          <div className="rounded-md border border-terra/40 bg-terra/5 p-4">
            <p className="text-sm text-ink">
              It’s on. Write these backup codes down and keep them safe — each one gets you in once if you lose your phone. They are not shown again.
            </p>
            <ul className="mt-3 grid grid-cols-2 gap-1 font-mono text-sm text-ink">
              {backup.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <Button className="mt-3" variant="outline" onClick={() => setBackup(null)}>I’ve written them down</Button>
          </div>
        )}
        {status.isLoading ? (
          <Spinner />
        ) : status.isError ? (
          <p className="text-sm text-muted">
            Couldn’t check whether this is on. <button type="button" className="underline" onClick={() => status.refetch()}>Try again</button>
          </p>
        ) : setup ? (
          <form onSubmit={submitCode} className="flex flex-col gap-4">
            <p className="text-sm text-ink">
              1. Open Google Authenticator (or a similar app) on your phone and scan this.
            </p>
            <QRCodeSVG value={setup.otpauth_url} size={176} marginSize={2} title="Scan with your authenticator app" />
            <p className="text-xs text-muted">
              Can’t scan it? Type this key into the app instead: <span className="break-all font-mono text-ink">{setup.secret}</span>
            </p>
            <div className="flex flex-col gap-1">
              <Label htmlFor="two-code">2. Type the 6 digits the app shows</Label>
              <Input id="two-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
            </div>
            <div className="flex gap-2">
              <Button type="submit" disabled={code.length !== 6 || busy}>Turn it on</Button>
              <Button type="button" variant="ghost" onClick={() => setSetup(null)}>Not now</Button>
            </div>
          </form>
        ) : (
          !backup && (
            <form onSubmit={submitPassword} className="flex flex-col gap-3">
              {on && <p className="text-sm text-muted">{status.data!.backup_codes_left} backup codes left.</p>}
              <div className="flex flex-col gap-1">
                <Label htmlFor="two-password">Your password, to {on ? 'turn it off' : 'set it up'}</Label>
                <Input id="two-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </div>
              <Button type="submit" variant={on ? 'outline' : 'default'} className="self-start" disabled={!password || busy}>
                {on ? 'Turn off two-step login' : 'Set up two-step login'}
              </Button>
            </form>
          )
        )}
      </CardContent>
    </Card>
  );
}
