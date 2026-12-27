import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useNavigate } from 'react-router-dom';
import { login as apiLogin } from '@/lib/api/auth';
import { useAuthStore } from '@/store/auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { LifestyleMark } from '@/components/brand/LifestyleMark';

const schema = z.object({
  email: z.string().email('Enter a valid email'),
  password: z.string().min(1, 'Password is required'),
});
type FormValues = z.infer<typeof schema>;

export function LoginPage() {
  const navigate = useNavigate();
  const setAuth = useAuthStore((s) => s.setAuth);
  const [error, setError] = useState<string | null>(null);
  // (091) Set once the server says the password was right and the phone's code comes next.
  const [askCode, setAskCode] = useState(false);
  const [code, setCode] = useState('');
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    // Seed credentials pre-filled for local development only. They used to ship in the
    // production bundle too — the admin login, one click away on the public sign-in page.
    defaultValues: import.meta.env.DEV
      ? { email: 'admin@lsp.local', password: 'Admin@123!' }
      : { email: '', password: '' },
  });

  async function onSubmit(values: FormValues) {
    setError(null);
    try {
      const res = await apiLogin(values.email, values.password, askCode ? code.trim() : undefined);
      if ('two_step_required' in res) {
        setAskCode(true);
        return;
      }
      setAuth(res.accessToken, res.user);
      navigate('/');
    } catch (e) {
      const tooMany = (e as { response?: { status?: number } }).response?.status === 429;
      setError(
        tooMany
          ? 'Too many tries. Wait a few minutes, then try again.'
          : askCode
            ? 'That code didn’t work. Codes change every 30 seconds — type the one showing now, or use a backup code.'
            : 'Invalid email or password.',
      );
    }
  }

  return (
    <div className="grain grid h-full grid-cols-1 bg-cream lg:grid-cols-[1.1fr_1fr]">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-forest p-12 text-cream lg:flex">
        <img
          src="/lifestyle-building.jpg"
          alt=""
          className="absolute inset-0 h-full w-full scale-105 object-cover"
        />
        <div className="absolute inset-0 bg-forest/82" />
        <div className="absolute inset-0 bg-gradient-to-t from-forest via-transparent to-forest/50" />

        <div className="relative z-10 flex animate-rise items-center gap-3">
          <LifestyleMark className="h-10 w-10 text-cream" />
          <div className="leading-[1.5]">
            <div className="text-[12px] font-medium uppercase tracking-[0.3em] text-cream">Lifestyle</div>
            <div className="text-[12px] font-medium uppercase tracking-[0.3em] text-cream">Apartments</div>
          </div>
        </div>
        <div className="relative z-10 animate-rise d-2">
          <div className="mb-5 text-[11px] uppercase tracking-[0.28em] text-oncream">Gaborone — operations</div>
          <h1 className="font-display text-6xl font-medium leading-[0.95]">
            Where Gaborone
            <br />
            <em className="italic text-cream">stays.</em>
          </h1>
        </div>
        <div className="relative z-10 animate-rise d-3 font-display text-xl italic text-oncream">Boutique Luxury Serviced Apartments</div>
      </aside>

      <main className="flex items-center justify-center p-6">
        <div className="animate-rise d-2 w-full max-w-sm">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <LifestyleMark className="h-9 w-9 text-forest" />
            <div className="leading-[1.5]">
              <div className="text-[12px] font-medium uppercase tracking-[0.3em] text-ink">Lifestyle</div>
              <div className="text-[12px] font-medium uppercase tracking-[0.3em] text-ink">Apartments</div>
            </div>
          </div>

          <div className="mb-7">
            <div className="mb-3 text-[11px] uppercase tracking-[0.28em] text-muted">The house, this morning</div>
            <h2 className="font-display text-4xl text-ink">Welcome back.</h2>
          </div>

          <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5" hidden={askCode}>
              <Label htmlFor="email" className="text-[11px] uppercase tracking-[0.18em] text-muted">Email</Label>
              <Input id="email" type="email" autoComplete="username" {...register('email')} />
              {errors.email && <p className="text-xs text-terra">{errors.email.message}</p>}
            </div>

            <div className="flex flex-col gap-1.5" hidden={askCode}>
              <Label htmlFor="password" className="text-[11px] uppercase tracking-[0.18em] text-muted">Password</Label>
              <Input id="password" type="password" autoComplete="current-password" {...register('password')} />
              {errors.password && <p className="text-xs text-terra">{errors.password.message}</p>}
            </div>

            {askCode && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="login-code">Code from your phone</Label>
                <Input id="login-code" autoComplete="one-time-code" autoFocus maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} />
                <p className="text-xs text-muted">Open your authenticator app and type the 6 digits — or one of your backup codes.</p>
                <button
                  type="button"
                  className="self-start text-xs text-forest underline"
                  onClick={() => {
                    setAskCode(false);
                    setCode('');
                    setError(null);
                  }}
                >
                  Use a different account
                </button>
              </div>
            )}

            {error && <p className="text-sm text-terra">{error}</p>}

            <Button type="submit" variant="primary" disabled={isSubmitting || (askCode && !code.trim())} className="mt-3 h-11">
              {isSubmitting && <Spinner className="text-cream" />}
              Sign In
            </Button>
          </form>
        </div>
      </main>
    </div>
  );
}
