import { useRef, useState, type FormEvent } from 'react'
import type { AccountSetupInput, ManagedAccount, SetupAccountKind } from '../types'
import { createManagedAccount } from '../lib/api'

type Props = {
  account?: ManagedAccount
  purchaseCard?: boolean
  connected?: boolean
  onSave: (input: AccountSetupInput, key: string) => Promise<void>
  onCancel: () => void
}
const inputClass = 'mt-1 min-h-11 w-full rounded-xl border border-line bg-white px-3 dark:border-night-border dark:bg-night-surface'

export function NewPurchaseCard({ onCreated, onCancel, connected }: {onCreated: (card: ManagedAccount) => void; onCancel: () => void; connected: boolean}) {
  return <AccountEditor purchaseCard connected={connected} onCancel={onCancel} onSave={async (input,key) => {
    const card = await createManagedAccount(input,key)
    if (card.isArchived || card.kind !== 'credit_card') throw new Error('Could not verify the new card. Check Accounts & settings before retrying.')
    onCreated(card)
  }}/>
}

function paise(value: string) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) throw new Error('Enter a non-negative amount with at most two decimal places.')
  const [whole, fraction = ''] = value.trim().split('.')
  const n = Number(whole + fraction.padEnd(2, '0'))
  if (!Number.isSafeInteger(n)) throw new Error('That amount is too large.')
  return n
}

export function AccountEditor({ account, purchaseCard = false, connected = true, onSave, onCancel }: Props) {
  const [name, setName] = useState(account?.name ?? '')
  const [kind, setKind] = useState<SetupAccountKind>(purchaseCard ? 'credit_card' : account?.kind === 'other' ? 'bank' : account?.kind ?? 'bank')
  const [balance, setBalance] = useState(purchaseCard ? '' : '0')
  const [limit, setLimit] = useState(account?.creditLimitPaise == null ? '' : String(account.creditLimitPaise / 100))
  const [statement, setStatement] = useState(account?.statementDay?.toString() ?? '')
  const [due, setDue] = useState(account?.paymentDueDay?.toString() ?? '')
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const lock = useRef(false), attempt = useRef<{payload: string; key: string} | null>(null)
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (lock.current || !connected) return
    lock.current = true; setBusy(true); setError('')
    try {
      if (!name.trim()) throw new Error('Give this account or card a name.')
      const opening = account?.openingBalancePaise ?? (kind === 'credit_card' ? -paise(balance) : paise(balance))
      const input: AccountSetupInput = {name:name.trim(),kind,opening_balance_paise:opening || 0,
        credit_limit_paise:kind === 'credit_card' && limit ? paise(limit) : null,
        statement_day:kind === 'credit_card' && statement ? Number(statement) : null,
        payment_due_day:kind === 'credit_card' && due ? Number(due) : null}
      const payload = JSON.stringify(input)
      if (attempt.current?.payload !== payload) attempt.current = {payload,key:crypto.randomUUID()}
      await onSave(input,attempt.current.key)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save this account. Try again.') }
    finally { lock.current = false; setBusy(false) }
  }
  const optional = <>
    <label className="text-xs font-semibold">Credit limit (₹)<input value={limit} onChange={e=>setLimit(e.target.value)} type="number" min="0" step="0.01" className={inputClass}/></label>
    <label className="text-xs font-semibold">Statement day<input value={statement} onChange={e=>setStatement(e.target.value)} type="number" min="1" max="31" className={inputClass}/></label>
    <label className="text-xs font-semibold">Payment due day<input value={due} onChange={e=>setDue(e.target.value)} type="number" min="1" max="31" className={inputClass}/></label>
  </>
  return <form onSubmit={e=>void submit(e)} aria-label={purchaseCard ? 'New credit card' : undefined} className="mt-4 grid gap-3 rounded-2xl bg-moss-50 p-4 dark:bg-night-raised sm:grid-cols-2">
    {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 sm:col-span-2">{error}</p>}
    <label className="text-xs font-semibold">{purchaseCard ? 'Card nickname' : 'Name'}<input value={name} onChange={e=>setName(e.target.value)} autoComplete="off" required maxLength={80} className={inputClass}/></label>
    {!purchaseCard && <label className="text-xs font-semibold">Type<select value={kind} disabled={Boolean(account)} onChange={e=>setKind(e.target.value as SetupAccountKind)} className={inputClass}><option value="bank">Bank</option><option value="cash">Cash</option><option value="wallet">Wallet</option><option value="credit_card">Credit card</option></select></label>}
    {!account && <label className="text-xs font-semibold">{purchaseCard ? 'Amount owed before this purchase (₹)' : kind === 'credit_card' ? 'Current outstanding (₹)' : 'Starting balance (₹)'}<input value={balance} onChange={e=>setBalance(e.target.value)} type="number" inputMode="decimal" min="0" step="0.01" required className={inputClass}/></label>}
    {purchaseCard && <p className="text-sm tone-muted sm:col-span-2">Leave this purchase out of the starting balance. Enter 0 if you owed nothing. No card number needed.</p>}
    {kind === 'credit_card' && (purchaseCard ? <details className="sm:col-span-2"><summary className="cursor-pointer py-2 text-sm font-semibold">Limit and billing dates (optional)</summary><div className="grid gap-3 sm:grid-cols-2">{optional}</div></details> : optional)}
    <div className="flex flex-wrap gap-2 sm:col-span-2"><button type="submit" disabled={busy || !connected} className="min-h-11 rounded-xl bg-moss-900 px-4 text-sm font-semibold text-white">{busy ? 'Saving…' : purchaseCard ? 'Add card' : account ? 'Save details' : 'Add account'}</button><button type="button" disabled={busy} onClick={onCancel} className="min-h-11 rounded-xl border border-line px-4 text-sm font-semibold">Cancel</button></div>
  </form>
}
