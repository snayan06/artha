import type { CaptureAccount } from '../types'

// This is a reply to an account picker, not a second natural-language parser.
// Match one saved label. Never interpret a question or a new payment as an answer.
export function accountReplies(text:string, accounts:CaptureAccount[]):CaptureAccount[] {
  const normalize=(s:string)=>s.trim().toLowerCase().replace(/\s+/g,' ')
  const reply=normalize(text)
  if (!reply || /[?!\n]/.test(text) || /^(?:cc|credit card|bank|account|card|upi)$/.test(reply)) return []
  const exact=accounts.filter(a=>normalize(a.name)===reply)
  if (exact.length) return exact
  if (!/^[\p{L}]{3,}$/u.test(reply)) return []
  return accounts.filter(a=>normalize(a.name).split(/[^\p{L}\p{N}]+/u).includes(reply))
}
