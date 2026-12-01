import { LockKeyhole, Mail, ShieldCheck, UserRound } from 'lucide-react'
import { useState } from 'react'
import { ThemeControl } from '../components/ThemeControl'
import { Button, Card } from '../components/ui'
import type { AuthRecovery } from '../lib/auth'

type SignInMode = 'email-link' | 'email-password' | 'username'
// Keep this existing owner's auth alias stable. It is not a password or a disposable account.
const USERNAME_IDENTIFIER = 'artha-personal-test-01@example.invalid'
const USERNAME_LOGIN_ERROR = 'Username or password did not match. Please try again.'

export function LoginPage({
  configurationError,
  recovery,
  onSendLink,
  onPasswordSignIn
}: {
  configurationError?: string | null
  recovery?: AuthRecovery | null
  onSendLink: (email: string) => Promise<void>
  onPasswordSignIn: (email: string, password: string) => Promise<void>
}) {
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [mode, setMode] = useState<SignInMode>(() => {
    const login = new URLSearchParams(window.location.search).get('login')
    return login === 'username' || login === 'test' ? 'username' : 'email-link'
  })
  const usernameLogin = mode === 'username'
  const usePassword = mode !== 'email-link'
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')

  function switchMode(next: SignInMode) {
    setMode(next)
    setError('')
    setSent(false)
    setPassword('')
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (configurationError || sending || !(usernameLogin ? username : email).trim()) return
    setSending(true)
    setError('')
    setSent(false)
    try {
      if (usernameLogin) {
        // Never turn an arbitrary username into an email or provision an account here.
        if (username.trim().toLowerCase() !== 'artha-test') throw new Error(USERNAME_LOGIN_ERROR)
        await onPasswordSignIn(USERNAME_IDENTIFIER, password)
      } else if (usePassword) {
        await onPasswordSignIn(email.trim(), password)
      } else {
        await onSendLink(email.trim())
        setSent(true)
      }
    } catch (caught) {
      setError(usernameLogin ? USERNAME_LOGIN_ERROR : usePassword ? 'Email or password did not match. Please try again.' : caught instanceof Error ? caught.message : 'The sign-in link could not be sent.')
    } finally {
      setPassword('')
      setSending(false)
    }
  }

  return (
    <main className="safe-page min-h-[100svh] bg-canvas py-8 text-ink sm:grid sm:place-items-center">
      <div className="mx-auto w-full max-w-md">
        <header className="mb-8 flex items-center justify-between">
          <div className="flex min-h-11 items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-[14px] bg-moss-900 font-display text-xl font-bold text-white dark:bg-[#27604e]">A</span>
            <div><p className="font-display text-lg font-bold leading-none">Artha</p><p className="mt-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#839089] tone-subtle">Private ledger</p></div>
          </div>
          <ThemeControl />
        </header>

        <Card className="p-6 sm:p-8">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-moss-100 text-moss-800"><ShieldCheck className="h-6 w-6" aria-hidden="true" /></span>
          <h1 className="font-display mt-5 text-balance text-3xl font-bold tracking-[-0.05em]">Sign in to Artha</h1>
          <p className="mt-3 text-sm leading-6 text-[#6e7b74] tone-muted">{usernameLogin ? 'Use your username and password to open your saved accounts, cards and transactions.' : 'There is no separate sign-up. Use a secure email link, or sign in with a password if your account has one.'}</p>

          {recovery && (
            <div role="alert" className="mt-5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
              <strong className="block">{recovery.title}</strong>
              <span className="mt-1 block">{recovery.message}</span>
            </div>
          )}

          <form className="mt-7" onSubmit={(event) => void submit(event)}>
            <label className="block" htmlFor={usernameLogin ? 'login-username' : 'login-email'}>
              <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.1em] text-[#7c8882] tone-muted">{usernameLogin ? 'Username' : 'Email address'}</span>
              <span className="relative block">
                {usernameLogin ? <UserRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7c8882]" aria-hidden="true" /> : <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7c8882]" aria-hidden="true" />}
                <input key={usernameLogin ? 'username' : 'email'} id={usernameLogin ? 'login-username' : 'login-email'} name={usernameLogin ? 'username' : 'email'} type={usernameLogin ? 'text' : 'email'} inputMode={usernameLogin ? 'text' : 'email'} autoComplete={usernameLogin ? 'username' : 'email'} autoCapitalize="none" spellCheck={false} required value={usernameLogin ? username : email} onChange={(event) => (usernameLogin ? setUsername : setEmail)(event.target.value)} disabled={Boolean(configurationError)} placeholder={usernameLogin ? 'Your username' : 'you@example.com…'} className="min-h-12 w-full rounded-xl border border-line bg-white pl-10 pr-3 text-sm font-semibold outline-none transition focus-visible:border-moss-400 focus-visible:ring-4 focus-visible:ring-moss-100 disabled:cursor-not-allowed disabled:opacity-60" />
              </span>
            </label>
            {usePassword && (
              <label className="mt-4 block" htmlFor="login-password">
                <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.1em] text-[#7c8882] tone-muted">Password</span>
                <span className="relative block">
                  <LockKeyhole className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7c8882]" aria-hidden="true" />
                  <input id="login-password" name="password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} disabled={Boolean(configurationError)} className="min-h-12 w-full rounded-xl border border-line bg-white pl-10 pr-3 text-sm font-semibold outline-none transition focus-visible:border-moss-400 focus-visible:ring-4 focus-visible:ring-moss-100 disabled:cursor-not-allowed disabled:opacity-60" />
                </span>
              </label>
            )}
            <Button type="submit" loading={sending} disabled={Boolean(configurationError) || (usePassword && !password)} className="mt-4 w-full">{usePassword ? 'Sign in with password' : recovery ? 'Email me a fresh sign-in link' : 'Email me a sign-in link'}</Button>
          </form>

          <button type="button" onClick={() => switchMode(usePassword ? 'email-link' : 'email-password')} disabled={Boolean(configurationError) || sending} className="mt-3 min-h-11 w-full rounded-xl px-3 text-sm font-semibold text-moss-800 transition hover:bg-moss-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-moss-400 disabled:cursor-not-allowed disabled:opacity-50">{usePassword ? 'Use an email link instead' : 'Use a password instead'}</button>
          {!usernameLogin && <button type="button" onClick={() => switchMode('username')} disabled={Boolean(configurationError) || sending} className="min-h-11 w-full rounded-xl px-3 text-sm font-semibold text-[#64706a] tone-muted focus-visible:outline focus-visible:outline-2">Sign in with a username</button>}

          {configurationError && <p role="alert" aria-live="polite" className="mt-4 break-words rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{configurationError}</p>}
          {error && <p role="alert" aria-live="polite" className="mt-4 break-words rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
          {sent && <p role="status" className="mt-4 rounded-xl border border-moss-200 bg-moss-50 px-4 py-3 text-sm leading-6 text-moss-900"><strong>Link sent—sign-in is not complete yet.</strong> Keep this tab open and open the email link in this same browser. Your existing onboarding and ledger will load automatically.</p>}
        </Card>
      </div>
    </main>
  )
}

export function SessionLoadingPage() {
  return <main className="grid min-h-[100svh] place-items-center bg-canvas px-4 text-ink"><div role="status" aria-live="polite" className="text-center"><span className="mx-auto block h-8 w-8 animate-spin rounded-full border-2 border-moss-200 border-t-moss-800 motion-reduce:animate-none" aria-hidden="true" /><p className="mt-4 text-sm font-semibold">Loading your secure session…</p></div></main>
}
