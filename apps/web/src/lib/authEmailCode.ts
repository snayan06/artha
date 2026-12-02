import type { SupabaseClient } from '@supabase/supabase-js'

type EmailAuth = Pick<SupabaseClient['auth'], 'signInWithOtp' | 'verifyOtp'>

export const INVALID_EMAIL_CODE = 'That code is incorrect or has expired. Use the newest email or request another code.'
export function normalizedEmailCode(input: string): string {
  return input.replace(/[\s-]/g, '')
}
export function isEmailCode(input: string): boolean {
  return /^\d{6,10}$/.test(normalizedEmailCode(input))
}

function safeFailure(error: unknown, verify: boolean) {
  const issue = typeof error === 'object' && error !== null ? error as { message?: unknown; status?: number; code?: unknown } : {}
  const description = `${String(issue.code ?? '')} ${String(issue.message ?? '')}`.toLowerCase()
  if (issue.status === 429 || /rate.?limit|too many requests|request.*too often|429/.test(description)) {
    return new Error('Too many sign-in attempts. Wait a minute before trying again.')
  }
  if (issue.status === 0 || (issue.status ?? 0) >= 500 || /failed to fetch|fetch failed|network|timeout|timed out|service unavailable|temporarily unavailable/.test(description)) {
    return new Error('Artha’s secure sign-in service is temporarily unavailable. Your account and ledger are safe. Please try again in a few minutes.')
  }
  return new Error(verify ? INVALID_EMAIL_CODE : 'The sign-in email could not be sent. Please try again.')
}

export async function requestEmailCode(auth: EmailAuth, email: string, origin: string) {
  try {
    // Preserve the existing sign-up policy and the origin for older email templates.
    const { error } = await auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: origin } })
    if (error) throw error
  } catch (error) { throw safeFailure(error, false) }
}

export async function confirmEmailCode(auth: EmailAuth, email: string, input: string) {
  if (!isEmailCode(input)) throw new Error(INVALID_EMAIL_CODE)
  try {
    const { data, error } = await auth.verifyOtp({ email: email.trim(), token: normalizedEmailCode(input), type: 'email' })
    if (error || !data.session) throw error ?? new Error('No verified session')
    // The existing SDK persists and publishes SIGNED_IN for the verified owner.
  } catch (error) { throw safeFailure(error, true) }
}
