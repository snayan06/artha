import { LockKeyhole, Mail, ShieldCheck, UserRound } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { ThemeControl } from '../components/ThemeControl'
import { Button, Card } from '../components/ui'
import type { AuthRecovery } from '../lib/auth'
import { isEmailCode, normalizedEmailCode } from '../lib/authEmailCode'

type SignInMode = 'email-code' | 'email-password' | 'username'
// Keep this existing owner's auth alias stable. It is not a password or a disposable account.
const USERNAME_IDENTIFIER = 'artha-personal-test-01@example.invalid'
const USERNAME_LOGIN_ERROR = 'Username or password did not match. Please try again.'

export function LoginPage({
  configurationError,
  recovery,
  onSendCode,
  onVerifyCode,
  onPasswordSignIn
}: {
  configurationError?: string | null
  recovery?: AuthRecovery | null
  onSendCode: (email: string) => Promise<void>
  onVerifyCode: (email: string, code: string) => Promise<void>
  onPasswordSignIn: (email: string, password: string) => Promise<void>
}) {
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [mode, setMode] = useState<SignInMode>(() => {
    const login = new URLSearchParams(window.location.search).get('login')
    return login === 'username' || login === 'test' ? 'username' : 'email-code'
  })
  const usernameLogin = mode === 'username'
  const usePassword = mode !== 'email-code'
  const [sending, setSending] = useState(false)
  const busy = useRef(false)
  const [sentTo, setSentTo] = useState('')
  const [enterCode, setEnterCode] = useState(false)
  const [code, setCode] = useState('')
  const [now, setNow] = useState(Date.now)
  const cooldowns = useRef(new Map<string, number>())
  const deadline = sentTo ? cooldowns.current.get(sentTo.toLowerCase()) ?? 0 : 0
  const remaining = Math.max(0, Math.ceil((deadline - now) / 1000))
  const coolingDown = remaining > 0
  const codeInput = useRef<HTMLInputElement>(null)
  const addressInput = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  useEffect(() => { if (sentTo && enterCode) codeInput.current?.focus() }, [sentTo, enterCode])
  useEffect(() => {
    if (!coolingDown) return
    const tick = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(tick)
  }, [coolingDown])

  function switchMode(next: SignInMode) {
    setMode(next)
    setError('')
    setSentTo('')
    setEnterCode(false)
    setCode('')
    setPassword('')
  }

  async function submit(resend = false) {
    if (configurationError || busy.current || !(usernameLogin ? username : email).trim()) return
    if (sentTo && !resend && (!enterCode || !isEmailCode(code))) return
    busy.current = true
    setSending(true)
    setError('')
    try {
      if (usernameLogin) {
        // Never turn an arbitrary username into an email or provision an account here.
        if (username.trim().toLowerCase() !== 'artha-test') throw new Error(USERNAME_LOGIN_ERROR)
        await onPasswordSignIn(USERNAME_IDENTIFIER, password)
      } else if (usePassword) {
        await onPasswordSignIn(email.trim(), password)
      } else if (sentTo && !resend) {
        await onVerifyCode(sentTo, normalizedEmailCode(code))
      } else {
        const address = sentTo || email.trim()
        const key = address.toLowerCase()
        // Editing the address or switching methods doesn't allow a repeat send.
        if ((cooldowns.current.get(key) ?? 0) <= Date.now()) {
          await onSendCode(address)
          cooldowns.current.set(key, Date.now() + 60_000)
        }
        setNow(Date.now())
        setCode('')
        if (!sentTo) setEnterCode(import.meta.env.VITE_AUTH_EMAIL_DELIVERY === 'code')
        setSentTo(address)
      }
    } catch (caught) {
      setError(usernameLogin ? USERNAME_LOGIN_ERROR : usePassword ? 'Email or password did not match. Please try again.' : caught instanceof Error ? caught.message : 'Sign-in could not be completed. Please try again.')
    } finally {
      setPassword('')
      busy.current = false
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
          {!sentTo && <p className="mt-3 text-sm leading-6 text-[#6e7b74] tone-muted">{usernameLogin ? 'Use your username and password to open your saved accounts, cards and transactions.' : 'Use the email address you used for your ledger. You can also sign in with a password if you have one.'}</p>}

          {recovery && (
            <div role="alert" className="mt-5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
              <strong className="block">{recovery.title}</strong>
              <span className="mt-1 block">{recovery.message}</span>
            </div>
          )}

          <form className="mt-7" onSubmit={(event) => { event.preventDefault(); void submit() }}>
            {sentTo ? <>
              <p id="login-code-help" role="status" className="mb-4 break-words text-sm leading-6 tone-muted">Check <strong>{sentTo}</strong>. {enterCode ? 'Enter the code from your newest email.' : 'Open the sign-in link in your newest email. Use the same browser where you started.'}</p>
              {enterCode ? <>
              <label htmlFor="login-code" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.1em] tone-muted">Email code</label>
              <input id="login-code" ref={codeInput} type="text" name="code" inputMode="numeric" autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} aria-describedby="login-code-help" required value={code} onChange={event => setCode(normalizedEmailCode(event.target.value))} disabled={Boolean(configurationError) || sending} className="min-h-12 w-full rounded-xl border border-line bg-white px-3 text-lg font-semibold tracking-widest focus-visible:ring-2 focus-visible:ring-moss-400" />
              </> : <button type="button" onClick={() => setEnterCode(true)} className="min-h-11 text-sm font-semibold text-moss-800">My email has a code instead</button>}
            </> : <label className="block" htmlFor={usernameLogin ? 'login-username' : 'login-email'}>
              <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.1em] text-[#7c8882] tone-muted">{usernameLogin ? 'Username' : 'Email address'}</span>
              <span className="relative block">
                {usernameLogin ? <UserRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7c8882]" aria-hidden="true" /> : <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7c8882]" aria-hidden="true" />}
                <input ref={addressInput} key={usernameLogin ? 'username' : 'email'} id={usernameLogin ? 'login-username' : 'login-email'} name={usernameLogin ? 'username' : 'email'} type={usernameLogin ? 'text' : 'email'} inputMode={usernameLogin ? 'text' : 'email'} autoComplete={usernameLogin ? 'username' : 'email'} autoCapitalize="none" spellCheck={false} required value={usernameLogin ? username : email} onChange={(event) => (usernameLogin ? setUsername : setEmail)(event.target.value)} readOnly={sending} disabled={Boolean(configurationError)} placeholder={usernameLogin ? 'Your username' : 'you@example.com…'} className="min-h-12 w-full rounded-xl border border-line bg-white pl-10 pr-3 text-sm font-semibold outline-none transition focus-visible:border-moss-400 focus-visible:ring-4 focus-visible:ring-moss-100 disabled:cursor-not-allowed disabled:opacity-60" />
              </span>
            </label>}
            {usePassword && (
              <label className="mt-4 block" htmlFor="login-password">
                <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.1em] text-[#7c8882] tone-muted">Password</span>
                <span className="relative block">
                  <LockKeyhole className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7c8882]" aria-hidden="true" />
                  <input id="login-password" name="password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} disabled={Boolean(configurationError)} className="min-h-12 w-full rounded-xl border border-line bg-white pl-10 pr-3 text-sm font-semibold outline-none transition focus-visible:border-moss-400 focus-visible:ring-4 focus-visible:ring-moss-100 disabled:cursor-not-allowed disabled:opacity-60" />
                </span>
              </label>
            )}
            {(!sentTo || enterCode) && <Button type="submit" loading={sending} disabled={Boolean(configurationError) || (usePassword && !password) || Boolean(sentTo && !isEmailCode(code))} className="mt-4 w-full">{usePassword ? 'Sign in with password' : sentTo ? 'Verify code' : 'Continue with email'}</Button>}
          </form>

          {!sentTo && !usePassword && <button type="button" disabled={Boolean(configurationError) || sending} onClick={() => {
            if (addressInput.current?.reportValidity()) {
              setError(''); setCode(''); setEnterCode(true); setNow(Date.now()); setSentTo(email.trim())
            }
          }} className="mt-2 min-h-11 w-full rounded-xl px-3 text-sm font-semibold text-moss-800">I already have a code</button>}

          {sentTo && <div className="mt-2 flex flex-wrap justify-between gap-1 text-sm font-semibold">
            <button type="button" disabled={Boolean(configurationError) || sending || remaining > 0} onClick={() => void submit(true)} className="min-h-11 rounded-xl px-2 text-moss-800 disabled:opacity-60">{remaining ? `Resend in ${remaining}s` : 'Resend email'}</button>
            <button type="button" disabled={sending} onClick={() => switchMode('email-code')} className="min-h-11 rounded-xl px-2 text-moss-800">Change email address</button>
          </div>}
          <button type="button" onClick={() => switchMode(usePassword ? 'email-code' : 'email-password')} disabled={Boolean(configurationError) || sending} className="mt-3 min-h-11 w-full rounded-xl px-3 text-sm font-semibold text-moss-800 transition hover:bg-moss-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-moss-400 disabled:cursor-not-allowed disabled:opacity-50">{usePassword ? 'Use email instead' : 'Use a password instead'}</button>
          {!usernameLogin && <button type="button" onClick={() => switchMode('username')} disabled={Boolean(configurationError) || sending} className="min-h-11 w-full rounded-xl px-3 text-sm font-semibold text-[#64706a] tone-muted focus-visible:outline focus-visible:outline-2">Sign in with a username</button>}

          {configurationError && <p role="alert" aria-live="polite" className="mt-4 break-words rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{configurationError}</p>}
          {error && <p role="alert" aria-live="polite" className="mt-4 break-words rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
        </Card>
      </div>
    </main>
  )
}

export function SessionLoadingPage() {
  return <main className="grid min-h-[100svh] place-items-center bg-canvas px-4 text-ink"><div role="status" aria-live="polite" className="text-center"><span className="mx-auto block h-8 w-8 animate-spin rounded-full border-2 border-moss-200 border-t-moss-800 motion-reduce:animate-none" aria-hidden="true" /><p className="mt-4 text-sm font-semibold">Loading your secure session…</p></div></main>
}

export function SessionRecoveryPage({ onRetry }: { onRetry: () => void }) {
  return (
    <main className="safe-page grid min-h-[100svh] place-items-center bg-canvas text-ink">
      <Card className="w-full max-w-sm p-6">
        <div role="alert">
          <h1 className="font-display text-2xl font-bold">We couldn’t check your sign-in</h1>
          <p className="mt-3 text-sm leading-6 tone-muted">Check your connection, then try again. You don’t need to sign out or clear your saved data.</p>
        </div>
        <Button type="button" onClick={onRetry} className="mt-5 w-full">Retry session check</Button>
      </Card>
    </main>
  )
}
