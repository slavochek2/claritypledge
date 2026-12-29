/**
 * @file demo-login-page.tsx
 * @description P1762: the sign-in page for Google's app reviewers. Reached by pressing and holding the
 * sign-in page's heading; never linked, and search engines are told not to list it. Its protection is the
 * password, not being hidden. The password is checked by the demo-login function; it is not an account
 * password (accounts have none).
 */
import { useLanguage } from '@/i18n/use-language';
import { follow } from '@/i18n/copy';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { SEO } from '@/app/components/seo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

let UNAVAILABLE = follow(() => t`Sign-in is not available right now. Try again later.`, (words) => { UNAVAILABLE = words; });

type State = { kind: 'idle' } | { kind: 'busy' } | { kind: 'error'; message: string };

export function DemoLoginPage() {
  useLanguage();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [state, setState] = useState<State>({ kind: 'idle' });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (state.kind === 'busy') return;
    setState({ kind: 'busy' });
    try {
      await signIn();
    } catch {
      // Offline, or the request failed outright: never leave the button stuck.
      setState({ kind: 'error', message: UNAVAILABLE });
    }
  }

  async function signIn() {
    const { data, error } = await supabase.functions.invoke('demo-login', { body: { email, password } });
    const tokens = data as { access_token?: string; refresh_token?: string } | null;
    if (error || !tokens?.access_token || !tokens.refresh_token) {
      // The function gives one answer for every refusal; a limit or an outage says so.
      const status = (error as { context?: { status?: number } } | null)?.context?.status;
      const message = status === 429 ? t`Too many tries. Try again later.`
        : status === 401 ? t`Wrong email or password.` : UNAVAILABLE;
      setState({ kind: 'error', message });
      return;
    }
    const set = await supabase.auth.setSession({ access_token: tokens.access_token, refresh_token: tokens.refresh_token });
    if (set.error) {
      setState({ kind: 'error', message: UNAVAILABLE });
      return;
    }
    navigate('/chats', { replace: true }); // P1857 R2: signed in, every way in lands on Chats
  }

  return (
    <div className="container mx-auto px-4 py-8 md:py-12 max-w-lg">
      <SEO title={t`Reviewer sign-in`} noIndex />
      <form onSubmit={submit} className="bg-card border border-border rounded-lg shadow-sm p-6 md:p-8 space-y-4">
        <h1 className="text-2xl font-bold text-center"><Trans>Reviewer sign-in</Trans></h1>
        <label className="block space-y-1">
          <span className="text-sm font-medium"><Trans>Email</Trans></span>
          <Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium"><Trans>Password</Trans></span>
          <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {state.kind === 'error' && <p role="alert" className="text-sm text-destructive">{state.message}</p>}
        <Button type="submit" className="w-full min-h-10" disabled={state.kind === 'busy'} aria-busy={state.kind === 'busy'}>
          {state.kind === 'busy' ? t`Signing in…` : t`Sign in`}
        </Button>
      </form>
      {/* A finger resting on the sign-in heading lands here by accident; the way back is one tap. */}
      <p className="text-center mt-4"><Link to="/login" className="text-blue-700 underline"><Trans>Back to sign in</Trans></Link></p>
    </div>
  );
}
