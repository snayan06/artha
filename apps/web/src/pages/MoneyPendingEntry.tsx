import { useRef, useState } from 'react'
import { CategoryLabel } from '../components/CategoryLabel'
import { categoryOptionText } from '../lib/categoryEmoji'
import { Ellipsis } from 'lucide-react'
import { formatMoney } from '../lib/money'
import { indiaDate, isBatchChildId, isMatchContext, isRefundDescription } from '../lib/moneyChat'
import { isValidTransactionDate } from '../lib/date'
import { AppLink } from '../lib/router'
import { isCardPurchase, namedPurchaseCard } from '../lib/cardPurchase'
import { NewPurchaseCard } from '../components/AccountEditor'
import type { CaptureContext, ManagedAccount, TransactionDraft } from '../types'

type Props = {
  id: string; draft: TransactionDraft; stored: unknown; ctx: CaptureContext; connected: boolean
  onEdit: (draft: TransactionDraft) => void; onSave: (draft: TransactionDraft) => Promise<void>
  onSkip: () => Promise<void>; onRetry?: () => void
  onAccountChanged: (card: ManagedAccount) => void
}
const dayLabel = new Intl.DateTimeFormat('en-IN', {day:'numeric', month:'short', year:'numeric', timeZone:'Asia/Kolkata'})
const entryKinds = {debit:'expense', credit:'income', transfer:'transfer'} as const

export function MoneyPendingEntry({id, draft, stored, ctx, connected, onEdit, onSave, onSkip, onRetry, onAccountChanged}: Props) {
  const [chosen, setChosen] = useState(''), [categoryChoice, setCategory] = useState('')
  const [addingCard, setAddingCard] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const locked = useRef(false)
  const valid = Number.isSafeInteger(draft.amountPaise) && draft.amountPaise > 0 && !!draft.merchant.trim()
    && draft.merchant.length <= 240 && isValidTransactionDate(draft.occurredAt)
  // A compact review must not hide fields that change the meaning of a payment.
  const value = stored && typeof stored === 'object' && 'value' in stored && stored.value && typeof stored.value === 'object'
    ? stored.value as Partial<TransactionDraft> : null
  const refund = draft.kind==='credit' && isRefundDescription(draft.merchant)
  const simple = valid && (draft.kind === 'debit'||refund) && !!value && Array.isArray(value.memberSplits) && !value.memberSplits.length
    && !value.warnings?.length && !value.note && !value.platform && !value.subcategory && !value.metadata && !value.categorySuggestion
    && value.destinationAccountId == null && !value.destinationAccount
  const cardOnly = isCardPurchase(draft)
  const accounts = cardOnly ? ctx.accounts.filter(a => a.kind === 'credit_card') : ctx.accounts
  const reviewedAccount = !!stored && typeof stored === 'object' && 'paymentAccountReviewed' in stored && stored.paymentAccountReviewed === true
  const batchChild = isBatchChildId(id)
  // A verified server result can use owner-scoped evidence unavailable in the
  // browser. Old unmarked rows retain the stricter adjacent-name check.
  const grounded = batchChild || (!!stored && typeof stored === 'object' && 'accountGroundedV1' in stored && stored.accountGroundedV1 === true)
  const named = cardOnly && !grounded && !reviewedAccount ? namedPurchaseCard(draft.sourceText,accounts) : undefined
  const knownAccount = draft.sourceAccountId == null ? undefined : accounts.find(a => String(a.id) === String(draft.sourceAccountId)
    && (!cardOnly || grounded || reviewedAccount || a === named))
  const sole = !refund && !batchChild && !cardOnly && accounts.length === 1 && !draft.account && draft.sourceAccountId == null ? accounts[0] : undefined
  const account = accounts.find(a => String(a.id) === chosen) ?? knownAccount ?? sole
  const categories = ctx.categories.filter(c => c.kind === 'both' || c.kind === (refund ? 'income' : 'expense'))
  const accountQuestion=refund?'Which account received the refund?':cardOnly?'Which credit card did you use?':'Which account did you pay from?'
  const inferredCategory = categories.find(c => c.name.toLowerCase() === draft.category.trim().toLowerCase())
  const category = categories.find(c => c.name === categoryChoice) ?? inferredCategory
  const edited = {...draft, ...(cardOnly ? {account:'',sourceAccountId:undefined} : {}), ...(account && (chosen || knownAccount) ? {account:account.name,sourceAccountId:account.id} : {}), ...(category ? {category:category.name} : {})}
  const tags = (draft.tags ?? []).filter(t => t.selected).map(t => t.name)
  const date = valid && (draft.occurredAt === indiaDate() ? 'Today' : dayLabel.format(new Date(draft.occurredAt+'T12:00:00Z')))
  async function act(action: () => Promise<void>, failure: string) {
    if (locked.current || !connected) return
    locked.current = true; setBusy(true); setError('')
    try { await action() } catch { setError(failure) } finally { locked.current = false; setBusy(false) }
  }
  const possibleMatch = !!stored && typeof stored==='object' && 'comparison' in stored && stored.comparison==='possible'
  const matchContext = possibleMatch && 'match_context' in stored && isMatchContext(stored.match_context)
    ? stored.match_context : null
  const options = !addingCard && !possibleMatch && <details className="money-entry-options"><summary aria-label="Entry options" title="Entry options"><Ellipsis size={19} aria-hidden="true"/></summary>
    <button disabled={busy || !connected} onClick={()=>void act(onSkip,'Couldn’t skip this entry. Try again.')}>Skip this entry</button></details>
  return <div className="money-entry" data-expense-note={id}>
    <small className="money-muted">Unsaved draft</small>
    {possibleMatch && <div className="money-warning">
      <strong>{refund?'Same refund or a separate one?':'Same payment or a separate one?'}</strong>
      {matchContext && <p>{matchContext}</p>}
      <p>{matchContext ? 'If this was separate, review and save it below.' : 'There’s a similar entry in your list or ledger. If this was separate, review and save it below.'}</p>
      <button type="button" disabled={busy || !connected} onClick={()=>void act(onSkip,'Couldn’t skip this entry. Try again.')}>Same {refund?'refund':'payment'} — skip this entry</button>
    </div>}
    {valid ? <>
      <div className="money-entry-heading"><h2>{draft.merchant}</h2><strong>{formatMoney(draft.amountPaise)}</strong>{options}</div>
      <p className="money-muted">{draft.kind === 'debit' ? (category ? <CategoryLabel name={category.name}/> : 'Expense') : refund ? 'Refund' : draft.kind === 'credit' ? 'Income' : 'Transfer'} · <time dateTime={draft.occurredTimeIST ? `${draft.occurredAt}T${draft.occurredTimeIST}:00+05:30` : draft.occurredAt}>{date}{draft.occurredTimeIST && ` · ${draft.occurredTimeIST} IST`}</time></p>
      {simple && tags.length > 0 && <ul className="money-entry-tags" aria-label="Expense tags">{tags.map((tag,i)=><li key={i}>{tag}</li>)}</ul>}
      {simple ? <>
        {!inferredCategory && (categories.length ? <label className="money-entry-field">Category<select name="expense-category" value={categoryChoice} onChange={e=>setCategory(e.target.value)} disabled={busy}>
          <option value="">Choose a category</option>{categories.map(c=><option key={c.id} value={c.name} aria-label={c.name}>{categoryOptionText(c.name)}</option>)}</select></label> : <p>No {refund?'income':'expense'} categories are available.</p>)}
        {!knownAccount && !sole && !addingCard && (accounts.length>0 && accounts.length<=4 ? <fieldset className="money-entry-field"><legend>{accountQuestion}</legend>
          <div className="money-actions">{accounts.map(a=><button key={a.id} type="button" aria-pressed={chosen===String(a.id)} disabled={busy || !connected} onClick={()=>setChosen(String(a.id))}>{a.name}</button>)}</div>
        </fieldset> : accounts.length ? <label className="money-entry-field">{accountQuestion}<select name="payment-account" value={chosen} onChange={e=>setChosen(e.target.value)} disabled={busy}>
          <option value="">{refund?'Choose a receiving account':cardOnly ? 'Choose a credit card' : 'Choose an account or card'}</option>{accounts.map(a=><option key={a.id} value={String(a.id)}>{a.name}</option>)}</select></label> : cardOnly ? <p>No credit cards added yet.</p> : <p><AppLink to="/settings">Add an account in Settings</AppLink> to save this {refund?'refund':'expense'}.</p>)}
        {cardOnly && !knownAccount && !addingCard && <button type="button" className="money-add-card" disabled={busy || !connected} onClick={()=>setAddingCard(true)}>Add a credit card</button>}
        {addingCard ? <NewPurchaseCard connected={connected} onCancel={()=>setAddingCard(false)} onCreated={card=>{
          onAccountChanged(card); setChosen(String(card.id)); setAddingCard(false)
        }}/> : <div className="money-actions"><button className="money-entry-primary" disabled={!account || !category || busy || !connected} onClick={()=>{
          if (account && category) void act(()=>onSave({...edited,account:account.name,sourceAccountId:account.id,category:category.name}),'Couldn’t verify the save. Your choices are still here. Try saving again.')
        }}>{busy ? 'Please wait…' : refund ? (account ? 'Save refund to '+account.name : 'Save refund') : account ? 'Save from '+account.name : 'Save expense'}</button>
        <button className="money-entry-edit" disabled={busy} onClick={()=>onEdit(edited)}>Edit details</button></div>}
      </> : <div className="money-actions"><button className="money-entry-primary" disabled={busy} onClick={()=>onEdit(edited)}>Review {entryKinds[draft.kind]}</button></div>}
    </> : <>
      <div className="money-actions"><button onClick={()=>onEdit(draft)} disabled={busy}>Add transaction details</button>
        {onRetry && <button disabled={busy || !connected} onClick={onRetry}>Try assistant</button>}{options}</div>
    </>}
    {!connected && <p className="money-muted">Reconnect to save this entry.</p>}
    {error && <p role="alert" className="money-warning">{error}</p>}
  </div>
}
