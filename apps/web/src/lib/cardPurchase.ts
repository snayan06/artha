import type { CaptureAccount, TransactionDraft } from '../types'

// This only restricts payment choices on an expense draft. It never interprets
// an amount, converts a bill repayment into a purchase, or selects an issuer.
const cardWording = (text:string) => text.replace(/\b(?:credit[\s-]+cards?|cc)\b/gi,'credit card')
const otherTender = /\b(?:in|by|via|with|using|from|on)\s+(?:[\w'’-]+\s+){0,3}(?:cash|upi|debit[\s-]+card|bank(?:\s+account)?|wallet)\b|\bpaid\s+cash\b|\b(?:cash|upi|bank transfer|debit card|wallet)\s+for\b/i
const cardTender = /\b(?:by|via|with|using|from|on)\s+(?:(?!(?:for|at|in|on|to|from|and|with|cash|upi|debit|wallet)\b)[\w'’-]+\s+){0,5}credit[\s-]+card\b/i
const cardObject = /\breplacement\s+credit[\s-]+card\b|\bcredit[\s-]+card\s+(?:holder|sleeve|replacement)\b/i

export function isCardPurchase(draft: Pick<TransactionDraft, 'kind' | 'sourceText'>): boolean {
  const text = cardWording(draft.sourceText)
  return draft.kind === 'debit' && /\bcredit card\b/i.test(text)
    && (cardTender.test(text) || !otherTender.test(text) && !cardObject.test(text))
}

// Old persisted drafts predate typed-account grounding. Require a unique card
// name attached to the tender, not a merchant elsewhere in the source sentence.
export function namedPurchaseCard(message: string, accounts: CaptureAccount[]): CaptureAccount | undefined {
  const normal = (s: string) => cardWording(s).toLocaleLowerCase().trim().replace(/\s+/g,' ')
  const text = normal(message)
  if (/\bor\b/.test(text)) return
  const tenders = [...text.matchAll(/\bcredit card\b/g)]
  const matches = accounts.filter(a=>{
    if (a.kind !== 'credit_card') return false
    const name = normal(a.name)
    if (!name.replace(/\b(?:my|our|the|an?|credit|cards?)\b|[^\p{L}\p{N}]/gu,'')) return false
    let start = text.indexOf(name)
    while (start !== -1) {
      const end = start + name.length
      if (!/[\p{L}\p{N}_]/u.test(text[start-1] ?? '') && !/[\p{L}\p{N}_]/u.test(text[end] ?? '') &&
        tenders.some(({index:i}) => end > i && start < i+11 ||
          (end <= i ? /^[\s:()-]*$/.test(text.slice(end,i)) : /^[\s:()-]*(?:from\s+)?$/.test(text.slice(i+11,start))))) return true
      start = text.indexOf(name,end)
    }
    return false
  })
  return matches.length === 1 ? matches[0] : undefined
}
