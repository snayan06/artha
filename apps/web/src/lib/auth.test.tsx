import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AuthChangeEvent, Session } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RouterProvider } from './router'
import * as productUsage from './productUsage'

const supabase = vi.hoisted(() => {
  const getSession = vi.fn()
  const signInWithOtp = vi.fn()
  const verifyOtp = vi.fn()
  const signInWithPassword = vi.fn()
  const signOut = vi.fn()
  const refreshSession = vi.fn()
  let authCallback: ((event: AuthChangeEvent, session: Session | null) => void) | undefined
  const unsubscribe = vi.fn()
  const rpc = vi.fn(() => ({abortSignal:vi.fn().mockResolvedValue({error:null})}))
  const client = {
    rpc,
    auth: {
      getSession,
      signInWithOtp,
      verifyOtp,
      signInWithPassword,
      signOut,
      refreshSession,
      onAuthStateChange: vi.fn((callback: typeof authCallback) => {
        authCallback = callback
        return { data: { subscription: { unsubscribe } } }
      })
    }
  }
  return { getSession, signInWithOtp, verifyOtp, signInWithPassword, signOut, refreshSession, unsubscribe, client, callback: () => authCallback }
})

vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn(() => supabase.client) }))

import App from '../App'
import { AuthProvider, isDemoMode, SESSION_CHECK_TIMEOUT_MS, useAuth } from './auth'
import { LoginPage } from '../pages/LoginPage'

function session(token: string): Session {
  return {
    access_token: token,
    refresh_token: `refresh-${token}`,
    expires_in: 3600,
    token_type: 'bearer',
    user: { id: 'user-1', aud: 'authenticated', role: 'authenticated', email: 'ari@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-08-04T00:00:00Z' }
  } as Session
}

function AuthProbe() {
  const auth = useAuth()
  return <div><span>{auth.status}</span><span>{auth.session?.access_token ?? 'none'}</span><button onClick={() => void auth.refreshSession()}>Refresh</button><button onClick={() => void auth.signOut()}>Sign out</button></div>
}

function pendingRead() {
  type Result = { data: { session: Session | null }; error: null }
  let finish!: (response: Result) => void
  const promise = new Promise<Result>((resolve) => { finish = resolve })
  return { promise, finish: (value: Session | null) => finish({ data: { session: value }, error: null }) }
}

function PasswordProbe() {
  const auth = useAuth()
  return <button onClick={() => void auth.signInWithPassword('  demo@example.com  ', 'private-password')}>Use password</button>
}

function EmailGate() {
  const auth = useAuth()
  return auth.user ? <p>Signed in as {auth.user.id}</p> :
    <LoginPage onSendCode={auth.sendEmailCode} onVerifyCode={auth.verifyEmailCode} onPasswordSignIn={auth.signInWithPassword} />
}

function createMemoryStorage(): Storage {
  const values = new Map<string, string>()

  return {
    get length() {
      return values.size
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, String(value))
  }
}

describe('Supabase auth provider', () => {
  let storage: Storage

  beforeEach(() => {
    supabase.client.rpc.mockClear()
    storage = createMemoryStorage()
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
    Object.defineProperty(window, 'localStorage', { configurable: true, value: storage })
    vi.stubEnv('VITE_DEMO_MODE', 'false')
    vi.stubEnv('VITE_SUPABASE_URL', 'https://project.supabase.co')
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'public-anon-key')
    supabase.getSession.mockResolvedValue({ data: { session: null }, error: null })
    supabase.signInWithOtp.mockResolvedValue({ data: {}, error: null })
    supabase.verifyOtp.mockResolvedValue({ data: { session: session('verified-fixture') }, error: null })
    supabase.signInWithPassword.mockResolvedValue({ data: { session: session('password-token') }, error: null })
    supabase.signOut.mockResolvedValue({ error: null })
    supabase.refreshSession.mockResolvedValue({ data: { session: null }, error: null })
    window.history.replaceState({}, '', '/')
  })

  it('sends only a fixed action to the counter with an authenticated session and stops on sign-out', async () => {
    // The status is rendered before React runs the effect which enables this sink.
    // Observe the actual installation; never retry the event or bypass the privacy checks.
    const configure = vi.spyOn(productUsage, 'configureUsageSink')
    try {
      supabase.getSession.mockResolvedValue({data:{session:session('usage-fixture')},error:null})
      render(<AuthProvider><AuthProbe/></AuthProvider>)
      await screen.findByText('authenticated')
      await waitFor(()=>expect(configure).toHaveBeenLastCalledWith(expect.any(Function)))
      expect(productUsage.usageAllowed()).toBe(true)
      productUsage.trackUsage('chat_sent')
      await waitFor(()=>expect(supabase.client.rpc).toHaveBeenCalledExactlyOnceWith('record_product_usage',{p_event:'chat_sent'}))
      await act(async()=>supabase.callback()?.('SIGNED_OUT',null))
      productUsage.trackUsage('entry_saved')
      await act(async()=>{})
      expect(supabase.client.rpc).toHaveBeenCalledTimes(1)
    } finally {
      configure.mockRestore()
    }
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    storage.clear()
    vi.unstubAllEnvs()
    vi.clearAllMocks()
    window.history.replaceState({}, '', '/')
  })

  it('fails closed when demo auth is not explicitly enabled', () => {
    vi.stubEnv('VITE_DEMO_MODE', '')

    expect(isDemoMode()).toBe(false)
  })

  it('shows an accessible code gate and sends legacy-link redirects to this origin', async () => {
    const user = userEvent.setup()
    render(<AuthProvider><RouterProvider><App /></RouterProvider></AuthProvider>)

    expect(await screen.findByRole('heading', { name: 'Sign in to Artha' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('Email address'), 'ari@example.com')
    await user.click(screen.getByRole('button', { name: 'Continue with email' }))

    await waitFor(() => expect(supabase.signInWithOtp).toHaveBeenCalledWith({
      email: 'ari@example.com',
      options: { emailRedirectTo: window.location.origin }
    }))
    expect(screen.getByRole('status')).toHaveTextContent('Open the sign-in link in your newest email')
  })

  it('turns a returned provider network failure into safe recovery guidance', async () => {
    const user = userEvent.setup()
    supabase.signInWithOtp.mockResolvedValueOnce({
      data: {},
      error: { message: 'Failed to fetch https://private-project-reference.supabase.co/auth/v1/otp' }
    })
    render(<AuthProvider><RouterProvider><App /></RouterProvider></AuthProvider>)

    await user.type(await screen.findByLabelText('Email address'), 'ari@example.com')
    await user.click(screen.getByRole('button', { name: 'Continue with email' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('secure sign-in service is temporarily unavailable')
    expect(screen.getByRole('alert')).toHaveTextContent('account and ledger are safe')
    expect(screen.getByRole('alert')).not.toHaveTextContent('private-project-reference')
  })

  it('keeps an unverified user signed out and accepts the same existing owner on provider confirmation', async () => {
    const user = userEvent.setup()
    render(<AuthProvider><EmailGate /></AuthProvider>)
    await user.type(screen.getByLabelText('Email address'), 'ari@example.com{Enter}')
    await user.click(screen.getByRole('button', {name:'My email has a code instead'}))
    const input = await screen.findByLabelText('Email code')
    await user.type(input, '000001')
    supabase.verifyOtp.mockResolvedValueOnce({data:{session:null},error:{status:403,code:'otp_expired',message:'private expired reason'}})
    await user.click(screen.getByRole('button',{name:'Verify code'}))
    const firstError = (await screen.findByRole('alert')).textContent
    expect(firstError).toContain('incorrect or has expired')
    supabase.verifyOtp.mockResolvedValueOnce({data:{session:null},error:{status:400,message:'private incorrect reason'}})
    await user.click(screen.getByRole('button',{name:'Verify code'}))
    expect(screen.getByRole('alert').textContent).toBe(firstError)
    expect(document.body).not.toHaveTextContent('private')
    expect(screen.queryByText('Signed in as user-1')).not.toBeInTheDocument()
    supabase.verifyOtp.mockImplementationOnce(async () => {
      const existing = session('verified-fixture')
      supabase.callback()?.('SIGNED_IN',existing)
      return {data:{session:existing},error:null}
    })
    await user.clear(input)
    await user.type(input,'0912345678{Enter}')
    expect(supabase.verifyOtp).toHaveBeenLastCalledWith({type:'email',email:'ari@example.com',token:'0912345678'})
    expect(await screen.findByText('Signed in as user-1')).toBeVisible()
    expect(storage.length).toBe(0)
    expect(supabase.signInWithPassword).not.toHaveBeenCalled()
  })

  it('turns a thrown fetch failure into the same safe recovery guidance', async () => {
    const user = userEvent.setup()
    supabase.signInWithOtp.mockRejectedValueOnce(new TypeError('Failed to fetch secret-provider-url'))
    render(<AuthProvider><RouterProvider><App /></RouterProvider></AuthProvider>)

    await user.type(await screen.findByLabelText('Email address'), 'ari@example.com')
    await user.click(screen.getByRole('button', { name: 'Continue with email' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('secure sign-in service is temporarily unavailable')
    expect(screen.getByRole('alert')).not.toHaveTextContent('secret-provider-url')
  })

  it('gives actionable guidance without exposing provider rate-limit details', async () => {
    const user = userEvent.setup()
    supabase.signInWithOtp.mockResolvedValueOnce({
      data: {},
      error: { message: 'email rate limit exceeded for provider tenant private-id' }
    })
    render(<AuthProvider><RouterProvider><App /></RouterProvider></AuthProvider>)

    await user.type(await screen.findByLabelText('Email address'), 'ari@example.com')
    await user.click(screen.getByRole('button', { name: 'Continue with email' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Wait a minute before trying again')
    expect(screen.getByRole('alert')).not.toHaveTextContent('private-id')
  })

  it('signs in with a password without persisting or echoing the password', async () => {
    const user = userEvent.setup()
    render(<AuthProvider><PasswordProbe /></AuthProvider>)

    await user.click(await screen.findByRole('button', { name: 'Use password' }))

    expect(supabase.signInWithPassword).toHaveBeenCalledWith({
      email: 'demo@example.com',
      password: 'private-password'
    })
    expect(localStorage.getItem('private-password')).toBeNull()
    expect(document.body).not.toHaveTextContent('private-password')
  })

  it('loads, refreshes, observes and signs out of the persisted session', async () => {
    const firstSession = session('token-one')
    const secondSession = session('token-two')
    supabase.getSession.mockResolvedValue({ data: { session: firstSession }, error: null })
    supabase.refreshSession.mockResolvedValue({ data: { session: secondSession }, error: null })
    render(<AuthProvider><AuthProbe /></AuthProvider>)

    expect(await screen.findByText('authenticated')).toBeInTheDocument()
    expect(screen.getByText('token-one')).toBeInTheDocument()

    await act(async () => supabase.callback()?.('TOKEN_REFRESHED', secondSession))
    expect(screen.getByText('token-two')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(supabase.refreshSession).toHaveBeenCalledTimes(1))

    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(supabase.signOut).toHaveBeenCalledTimes(1))
  })

  it('restores the same signed-in session after the app remounts', async () => {
    const persisted = session('persisted-token')
    supabase.getSession.mockResolvedValue({ data: { session: persisted }, error: null })
    const first = render(<AuthProvider><AuthProbe /></AuthProvider>)

    expect(await screen.findByText('persisted-token')).toBeInTheDocument()
    first.unmount()
    render(<AuthProvider><AuthProbe /></AuthProvider>)

    expect(await screen.findByText('persisted-token')).toBeInTheDocument()
    expect(supabase.getSession).toHaveBeenCalledTimes(2)
  })

  it('bounds a hung lookup and retries without signing out, refreshing, or clearing storage', async () => {
    vi.useFakeTimers()
    const first = pendingRead()
    const second = pendingRead()
    supabase.getSession.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    storage.setItem('artha.auth', 'untouched-fixture')
    window.history.replaceState({}, '', '/money/dashboard')
    render(<AuthProvider><RouterProvider><App /></RouterProvider></AuthProvider>)
    expect(screen.getByRole('status')).toHaveTextContent('Loading your secure session')

    await act(async () => vi.advanceTimersByTime(SESSION_CHECK_TIMEOUT_MS))
    expect(screen.getByRole('alert')).toHaveTextContent('We couldn’t check your sign-in')
    expect(screen.queryByLabelText('Email address')).not.toBeInTheDocument()
    expect(screen.queryByText('Current balances')).not.toBeInTheDocument()
    await act(async () => supabase.callback()?.('INITIAL_SESSION', null))
    expect(screen.getByRole('alert')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry session check' }))
    expect(screen.getByRole('status')).toHaveTextContent('Loading your secure session')
    await act(async () => first.finish(session('superseded-session')))
    expect(screen.getByRole('status')).toHaveTextContent('Loading your secure session')
    await act(async () => second.finish(null))
    expect(screen.getByRole('heading', { name: 'Sign in to Artha' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/money/dashboard')
    expect(storage.getItem('artha.auth')).toBe('untouched-fixture')
    expect(supabase.signOut).not.toHaveBeenCalled()
    expect(supabase.refreshSession).not.toHaveBeenCalled()
  })

  it.each(['rejected', 'returned'] as const)('keeps a %s network failure retryable and restores a real session event', async (mode) => {
    if (mode === 'rejected') supabase.getSession.mockRejectedValueOnce(new TypeError('Failed to fetch private-provider-location'))
    else supabase.getSession.mockResolvedValueOnce({ data: { session: null }, error: { name: 'AuthRetryableFetchError', message: 'private-provider-location' } })
    render(<AuthProvider><AuthProbe /></AuthProvider>)

    expect(await screen.findByText('session_unavailable')).toBeInTheDocument()
    await act(async () => supabase.callback()?.('INITIAL_SESSION', null))
    expect(screen.getByText('session_unavailable')).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('private-provider-location')
    await act(async () => supabase.callback()?.('SIGNED_IN', session('restored-session')))
    expect(screen.getByText('restored-session')).toBeInTheDocument()
    expect(supabase.signOut).not.toHaveBeenCalled()
  })

  it('gives authoritative auth events precedence over stale lookups and initial notifications', async () => {
    vi.useFakeTimers()
    const read = pendingRead()
    supabase.getSession.mockReturnValueOnce(read.promise)
    render(<AuthProvider><AuthProbe /></AuthProvider>)

    await act(async () => supabase.callback()?.('TOKEN_REFRESHED', session('current-session')))
    await act(async () => read.finish(null))
    await act(async () => vi.advanceTimersByTime(SESSION_CHECK_TIMEOUT_MS))
    expect(screen.getByText('current-session')).toBeInTheDocument()
    await act(async () => supabase.callback()?.('SIGNED_OUT', null))
    await act(async () => supabase.callback()?.('INITIAL_SESSION', session('stale-session')))
    expect(screen.getByText('unauthenticated')).toBeInTheDocument()
    expect(screen.queryByText('stale-session')).not.toBeInTheDocument()
  })

  it('does not treat an unrecognized provider failure as an invalid session or consume a pending callback', async () => {
    window.history.replaceState({}, '', '/?code=pending-fixture-code')
    supabase.getSession.mockResolvedValueOnce({
      data: { session: null }, error: { message: 'Could not read session: invalid JSON' }
    })
    render(<AuthProvider><RouterProvider><App /></RouterProvider></AuthProvider>)

    expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t check your sign-in')
    expect(screen.queryByLabelText('Email address')).not.toBeInTheDocument()
    expect(window.location.search).toBe('?code=pending-fixture-code')
  })

  it('explains an expired or reused link and lets the user request a fresh one', async () => {
    window.history.replaceState({}, '', '/?error=access_denied&error_code=otp_expired&error_description=Email%20link%20is%20invalid%20or%20has%20expired')
    const user = userEvent.setup()
    render(<AuthProvider><RouterProvider><App /></RouterProvider></AuthProvider>)

    expect(await screen.findByRole('alert')).toHaveTextContent('This sign-in link has expired')
    expect(screen.getByRole('alert')).toHaveTextContent('Request a new sign-in email below')
    expect(window.location.search).toBe('')

    await user.type(screen.getByLabelText('Email address'), 'ari@example.com')
    await user.click(screen.getByRole('button', { name: 'Continue with email' }))

    await waitFor(() => expect(supabase.signInWithOtp).toHaveBeenCalledWith({
      email: 'ari@example.com',
      options: { emailRedirectTo: window.location.origin }
    }))
    expect(screen.getByRole('status')).toHaveTextContent('Open the sign-in link in your newest email')
  })

  it('explains a PKCE callback opened in the wrong browser', async () => {
    window.history.replaceState({}, '', '/?code=one-time-authorization-code&sb_flow_id=flow-id')
    render(<AuthProvider><RouterProvider><App /></RouterProvider></AuthProvider>)

    expect(await screen.findByRole('alert')).toHaveTextContent('Open the link in the browser that requested it')
    expect(screen.getByRole('alert')).toHaveTextContent('does not have the secure sign-in verifier')
    expect(screen.getByLabelText('Email address')).toBeEnabled()
    expect(window.location.search).toBe('')
  })

  it('accepts a successful callback session without showing recovery guidance', async () => {
    const callbackSession = session('callback-token')
    window.history.replaceState({}, '', '/?code=one-time-authorization-code&sb_flow_id=flow-id')
    supabase.getSession.mockResolvedValue({ data: { session: callbackSession }, error: null })
    render(<AuthProvider><AuthProbe /></AuthProvider>)

    expect(await screen.findByText('authenticated')).toBeInTheDocument()
    expect(screen.getByText('callback-token')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(window.location.search).toBe('')
  })

  it('turns a session PKCE error into recoverable same-browser guidance', async () => {
    supabase.getSession.mockResolvedValue({ data: { session: null }, error: { message: 'PKCE code verifier not found in storage' } })
    const user = userEvent.setup()
    render(<AuthProvider><RouterProvider><App /></RouterProvider></AuthProvider>)

    expect(await screen.findByRole('alert')).toHaveTextContent('Open the link in the browser that requested it')
    expect(screen.getByLabelText('Email address')).toBeEnabled()
    await user.type(screen.getByLabelText('Email address'), 'ari@example.com')
    expect(screen.getByRole('button', { name: 'Continue with email' })).toBeEnabled()
  })

  it('keeps an expired stored session recoverable without implying a new signup', async () => {
    supabase.getSession.mockResolvedValue({ data: { session: null }, error: { message: 'Invalid Refresh Token: refresh token expired' } })
    render(<AuthProvider><RouterProvider><App /></RouterProvider></AuthProvider>)

    expect(await screen.findByRole('alert')).toHaveTextContent('Your session has expired')
    expect(screen.getByRole('alert')).toHaveTextContent('existing server-stored ledger and setup will still be there')
    expect(screen.getByLabelText('Email address')).toBeEnabled()
  })
})
