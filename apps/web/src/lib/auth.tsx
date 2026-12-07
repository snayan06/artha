/* eslint-disable react-refresh/only-export-components */
import { createClient, type Session, type SupabaseClient, type User } from '@supabase/supabase-js'
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { configureApiAccessTokenProvider } from './api'
import { confirmEmailCode, requestEmailCode } from './authEmailCode'
import { configureUsageSink } from './productUsage'

export type AuthStatus = 'demo' | 'loading' | 'session_unavailable' | 'authenticated' | 'unauthenticated' | 'error'
export const SESSION_CHECK_TIMEOUT_MS = 8_000

export interface AuthRecovery {
  kind: 'expired_link' | 'wrong_browser' | 'callback_failed' | 'session_failed'
  title: string
  message: string
}

interface AuthContextValue {
  status: AuthStatus
  session: Session | null
  user: User | null
  error: string | null
  recovery: AuthRecovery | null
  retrySession: () => void
  sendEmailCode: (email: string) => Promise<void>
  verifyEmailCode: (email: string, code: string) => Promise<void>
  signInWithPassword: (email: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  refreshSession: () => Promise<void>
}

const demoAuth: AuthContextValue = {
  status: 'demo',
  session: null,
  user: null,
  error: null,
  recovery: null,
  retrySession: () => undefined,
  sendEmailCode: async () => undefined,
  verifyEmailCode: async () => undefined,
  signInWithPassword: async () => undefined,
  signOut: async () => undefined,
  refreshSession: async () => undefined
}

const AuthContext = createContext<AuthContextValue>(demoAuth)
let supabaseClient: SupabaseClient | null = null
const AUTH_CALLBACK_PARAMETERS = ['code', 'sb_flow_id', 'error', 'error_code', 'error_description'] as const

export function isDemoMode(): boolean {
  return import.meta.env.VITE_DEMO_MODE === 'true'
}

function authConfiguration(): { url: string; anonKey: string } | null {
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim()
  const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim()
  return url && anonKey ? { url, anonKey } : null
}

function getSupabaseClient(): SupabaseClient | null {
  const configuration = authConfiguration()
  if (!configuration) return null
  if (!supabaseClient) {
    supabaseClient = createClient(configuration.url, configuration.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
        storageKey: 'artha.auth'
      }
    })
  }
  return supabaseClient
}

function callbackParameters(): URLSearchParams {
  const parameters = new URLSearchParams(window.location.search)
  const hashParameters = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  hashParameters.forEach((value, key) => {
    if (!parameters.has(key)) parameters.set(key, value)
  })
  return parameters
}

function classifyRecovery(message: string, code = '', context: 'callback' | 'session' = 'callback'): AuthRecovery {
  const normalized = `${code} ${message}`.toLowerCase().replaceAll('_', ' ')
  if (/pkce|code verifier|flow state|same browser/.test(normalized)) {
    return {
      kind: 'wrong_browser',
      title: 'Open the link in the browser that requested it',
      message: 'This browser does not have the secure sign-in verifier. Return to the browser where you requested the link, or start again here with your email.'
    }
  }
  if (context === 'callback' && /expired|already (?:been )?used|invalid.*(?:otp|link)/.test(normalized)) {
    return {
      kind: 'expired_link',
      title: 'This sign-in link has expired',
      message: 'Sign-in links can expire and can only be used once. Request a new sign-in email below.'
    }
  }
  if (context === 'session') {
    return {
      kind: 'session_failed',
      title: /expired|refresh token|session.*invalid/.test(normalized) ? 'Your session has expired' : 'Your session could not be restored',
      message: 'Sign in again below. Your existing server-stored ledger and setup will still be there.'
    }
  }
  return {
    kind: 'callback_failed',
    title: 'That sign-in link did not work',
    message: 'The link may be invalid or incomplete. Start again below with your email.'
  }
}

function callbackRecovery(parameters: URLSearchParams): AuthRecovery | null {
  const error = parameters.get('error')?.trim() ?? ''
  const code = parameters.get('error_code')?.trim() ?? ''
  const description = parameters.get('error_description')?.trim() ?? ''
  return error || code || description ? classifyRecovery(description || error, code) : null
}

// An SDK/network failure isn't evidence that the owner has signed out. Only
// known invalid-session/link results should send someone back to the login form.
function confirmedRecovery(issue: { name?: string; status?: number; code?: string; message: string }, callback: boolean): AuthRecovery | null {
  if (issue.name === 'AuthRetryableFetchError' || issue.status === 0 || issue.status === 408 || issue.status === 429 || (issue.status ?? 0) >= 500) return null
  const detail = `${issue.code ?? ''} ${issue.message}`.toLowerCase()
  if (/failed to fetch|fetch failed|network|timed?\s*out|service unavailable/.test(detail)) return null
  if (/pkce|code.verifier|flow.state|otp_expired|expired.*link|link.*expired/.test(detail)) {
    return classifyRecovery(issue.message, issue.code, 'callback')
  }
  if (issue.name === 'AuthSessionMissingError' || /session_(expired|not_found)|refresh_token_(not_found|already_used)|invalid refresh token|refresh token(?: (?:is|has))? (?:expired|not found)|session(?: (?:is|has))? (?:expired|invalid)\b/.test(detail)) {
    return classifyRecovery(issue.message, issue.code, 'session')
  }
  return callback && /bad_oauth_callback|invalid.*(?:otp|link|authorization code)/.test(detail)
    ? classifyRecovery(issue.message, issue.code)
    : null
}

function clearCallbackParameters() {
  const url = new URL(window.location.href)
  AUTH_CALLBACK_PARAMETERS.forEach((parameter) => url.searchParams.delete(parameter))
  const hashParameters = new URLSearchParams(url.hash.replace(/^#/, ''))
  const hasAuthHash = AUTH_CALLBACK_PARAMETERS.some((parameter) => hashParameters.has(parameter))
  if (hasAuthHash) url.hash = ''
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const demo = isDemoMode()
  const [status, setStatus] = useState<AuthStatus>(demo ? 'demo' : 'loading')
  const [session, setSession] = useState<Session | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [recovery, setRecovery] = useState<AuthRecovery | null>(null)
  const retry = useRef<(() => void) | null>(null)
  const revision = useRef(0)

  useEffect(() => {
    const client = status === 'authenticated' && !demo ? getSupabaseClient() : null
    configureUsageSink(client ? async action => {
      await client.rpc('record_product_usage', { p_event: action }).abortSignal(AbortSignal.timeout(4000))
    } : null)
    return () => configureUsageSink(null)
  }, [demo, status])

  useEffect(() => {
    if (demo) {
      configureApiAccessTokenProvider(async () => null)
      setStatus('demo')
      setSession(null)
      setError(null)
      setRecovery(null)
      return
    }

    const client = getSupabaseClient()
    if (!client) {
      configureApiAccessTokenProvider(async () => null)
      setStatus('error')
      setError('Supabase authentication is not configured for this deployment.')
      setRecovery(null)
      return
    }

    let active = true
    let timer: number | undefined
    let receivedChange = false
    const nextRevision = () => ++revision.current
    const parameters = callbackParameters()
    const callbackIssue = callbackRecovery(parameters)
    const hasAuthorizationCode = parameters.has('code')
    let hasCallback = Boolean(callbackIssue || hasAuthorizationCode)
    function finishCallback() {
      if (!hasCallback) return
      hasCallback = false
      clearCallbackParameters()
    }
    configureApiAccessTokenProvider(async () => {
      const { data, error: sessionError } = await client.auth.getSession().catch(() => {
        throw new TypeError('Session check unavailable.')
      })
      if (sessionError) {
        if (confirmedRecovery(sessionError, false)) return null
        throw new TypeError('Session check unavailable.')
      }
      return data.session?.access_token ?? null
    })

    const checkSession = () => {
      const attempt = nextRevision()
      window.clearTimeout(timer)
      setStatus('loading')
      timer = window.setTimeout(() => {
        if (active && revision.current === attempt) setStatus('session_unavailable')
      }, SESSION_CHECK_TIMEOUT_MS)
      void client.auth.getSession().then(({ data, error: sessionError }) => {
        if (!active || revision.current !== attempt) return
        window.clearTimeout(timer)
        const issue = sessionError && confirmedRecovery(sessionError, hasCallback)
        if (sessionError && !issue) {
          setStatus('session_unavailable')
          return
        }
        setSession(data.session)
        setStatus(data.session ? 'authenticated' : 'unauthenticated')
        setError(null)
        const linkIssue = hasCallback && !data.session
          ? callbackIssue ?? classifyRecovery('PKCE code verifier is unavailable in this browser') : null
        setRecovery(data.session ? null : issue ?? linkIssue)
        finishCallback()
      }).catch(() => {
        if (!active || revision.current !== attempt) return
        window.clearTimeout(timer)
        setStatus('session_unavailable')
      })
    }
    retry.current = checkSession
    checkSession()

    const { data: listener } = client.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return
      // INITIAL_SESSION(null) is also emitted when the SDK fails to read or
      // refresh storage. Let getSession distinguish that from a real sign-out.
      if (event === 'INITIAL_SESSION' && (receivedChange || !nextSession)) return
      if (!nextSession && event !== 'SIGNED_OUT') return
      if (event !== 'INITIAL_SESSION') receivedChange = true
      nextRevision()
      window.clearTimeout(timer)
      setSession(nextSession)
      setStatus(nextSession ? 'authenticated' : 'unauthenticated')
      setError(null)
      setRecovery(null)
      if (nextSession) finishCallback()
    })

    return () => {
      active = false
      nextRevision()
      retry.current = null
      window.clearTimeout(timer)
      listener.subscription.unsubscribe()
      configureApiAccessTokenProvider(async () => null)
    }
  }, [demo])

  useEffect(() => {
    if (status !== 'session_unavailable') return
    let tried = false
    const resume = () => {
      if (tried || document.hidden || navigator.onLine === false) return
      tried = true
      retry.current?.()
    }
    window.addEventListener('online', resume)
    window.addEventListener('pageshow', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      window.removeEventListener('online', resume)
      window.removeEventListener('pageshow', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [status])

  const value = useMemo<AuthContextValue>(() => ({
    status,
    session,
    user: session?.user ?? null,
    error,
    recovery,
    retrySession: () => retry.current?.(),
    sendEmailCode: async (email: string) => {
      const client = getSupabaseClient()
      if (!client) throw new Error('Supabase authentication is not configured.')
      await requestEmailCode(client.auth, email, window.location.origin)
      setRecovery(null)
    },
    verifyEmailCode: async (email: string, code: string) => {
      const client = getSupabaseClient()
      if (!client) throw new Error('Supabase authentication is not configured.')
      await confirmEmailCode(client.auth, email, code)
      setRecovery(null)
    },
    signInWithPassword: async (email: string, password: string) => {
      const client = getSupabaseClient()
      if (!client) throw new Error('Supabase authentication is not configured.')
      const { error: signInError } = await client.auth.signInWithPassword({
        email: email.trim(),
        password
      })
      if (signInError) throw new Error('Email or password did not match. Please try again.')
      setRecovery(null)
    },
    signOut: async () => {
      const client = getSupabaseClient()
      if (!client) return
      const { error: signOutError } = await client.auth.signOut()
      if (signOutError) throw new Error('Sign out failed. Please try again.')
    },
    refreshSession: async () => {
      const client = getSupabaseClient()
      if (!client || status !== 'authenticated') return
      const attempt = ++revision.current
      const { data, error: refreshError } = await client.auth.refreshSession()
      if (revision.current !== attempt) return
      if (refreshError) {
        const issue = confirmedRecovery(refreshError, false)
        if (!issue) throw new Error('Your session could not be checked. Please try again.')
        setSession(null)
        setStatus('unauthenticated')
        setRecovery(issue)
        throw new Error('Your session expired. Please sign in again.')
      }
      setSession(data.session)
      setStatus(data.session ? 'authenticated' : 'unauthenticated')
    }
  }), [error, recovery, session, status])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext)
}
