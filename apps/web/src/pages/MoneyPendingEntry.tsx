import { useRef, useState } from 'react'
import { Ellipsis } from 'lucide-react'
import { formatMoney } from '../lib/money'
import { indiaDate } from '../lib/moneyChat'
import { isValidTransactionDate } from '../lib/date'
import { AppLink } from '../lib/router'
import { isCardPurchase, namedPurchaseCard } from '../lib/cardPurchase'
import { NewPurchaseCard } from '../components/AccountEditor'
import { ExpenseCategoryPicker } from '../components/ExpenseCategoryPicker'
import { expenseCategoryHint, matchExpenseCategory } from '../lib/expenseCategoryHint'
import { duplicateEvidence, storedDuplicate } from '../lib/expenseDuplicate'
import type { CaptureCategory, CaptureContext, ManagedAccount, TransactionDraft } from '../types'

type Props = {
  id: string; draft: TransactionDraft; stored: unknown; ctx: CaptureContext; connected: boolean
  onEdit: (draft: TransactionDraft, categoryReviewed?: boolean) => void; onSave: (draft: TransactionDraft) => Promise<void>
  onSkip: () => Promise<void>; onRetry?: () => void
  onAccountChanged: (card: ManagedAccount) => void
  onCreateCategory?: (name: string) => Promise<CaptureCategory>
  onViewReceipt: (id: string) => void
}
const dayLabel = new Intl.DateTimeFormat('en-IN', {day:'numeric', month:'short', year:'numeric', timeZone:'Asia/Kolkata'})
const entryKinds = {debit:'expense', credit:'income', transfer:'transfer'} as const

export function MoneyPendingEntry({id, draft, stored, ctx, connected, onEdit, onSave, onSkip, onRetry, onAccountChanged, onCreateCategory, onViewReceipt}: Props) {
  const [chosen, setChosen] = useState(''), [categoryChoice, setCategory] = useState<string | null>(null)
  const [addingCard, setAddingCard] = useState(false)
  const [creatingCategory, setCreatingCategory] = useState(false)
  const [namingCategory, setNamingCategory] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const locked = useRef(false)
  const valid = Number.isSafeInteger(draft.amountPaise) && draft.amountPaise > 0 && !!draft.merchant.trim()
    && draft.merchant.length <= 240 && isValidTransactionDate(draft.occurredAt)
  // A compact review must not hide fields that change the meaning of a payment.
  const value = stored && typeof stored === 'object' && 'value' in stored && stored.value && typeof stored.value === 'object'
    ? stored.value as Partial<TransactionDraft> : null
  const simple = valid && draft.kind === 'debit' && !!value && Array.isArray(value.memberSplits) && !value.memberSplits.length
    && !value.warnings?.length && !value.note && !value.platform && !value.subcategory && !value.metadata && !value.categorySuggestion
    && value.destinationAccountId == null && !value.destinationAccount
  const cardOnly = isCardPurchase(draft)
  const accounts = cardOnly ? ctx.accounts.filter(a => a.kind === 'credit_card') : ctx.accounts
  const reviewedAccount = !!stored && typeof stored === 'object' && 'paymentAccountReviewed' in stored && stored.paymentAccountReviewed === true
  const named = cardOnly && !reviewedAccount ? namedPurchaseCard(draft.sourceText,accounts) : undefined
  const knownAccount = draft.sourceAccountId == null ? undefined : accounts.find(a => String(a.id) === String(draft.sourceAccountId)
    && (!cardOnly || reviewedAccount || a === named))
  const sole = !cardOnly && accounts.length === 1 && !draft.account && draft.sourceAccountId == null ? accounts[0] : undefined
  const account = accounts.find(a => String(a.id) === chosen) ?? knownAccount ?? sole
  const overlap = draft.kind === 'debit' && (!chosen || !draft.sourceAccountId || chosen === String(draft.sourceAccountId)) ? storedDuplicate(stored) : undefined
  const categories = ctx.categories.filter(c => c.kind !== 'income')
  // A previously kept manual draft is authoritative, even when its choice was Other.
  // Before the category marker existed only full-editor saves set paymentAccountReviewed.
  const keptCategory = !!stored && typeof stored === 'object' && (
    'categoryReviewed' in stored ? stored.categoryReviewed === true : reviewedAccount && !!draft.category
  )
  const description = draft.sourceText || draft.merchant
  const generic = !draft.category || draft.category.trim().toLowerCase() === 'other'
  const needsSuggestion = simple && !keptCategory && generic
  const hint = needsSuggestion ? expenseCategoryHint(description,categories) : null
  const category = categoryChoice !== null ? matchExpenseCategory(categoryChoice,categories)
    : needsSuggestion ? (hint ? matchExpenseCategory(hint,categories) : undefined) : matchExpenseCategory(draft.category,categories)
  const edited = {...draft, ...(cardOnly ? {account:'',sourceAccountId:undefined} : {}), ...(account && (chosen || knownAccount) ? {account:account.name,sourceAccountId:account.id} : {}), ...(draft.kind === 'debit' ? {category:category?.name ?? ''} : {})}
  const tags = (draft.tags ?? []).filter(t => t.selected).map(t => t.name)
  const date = valid && (draft.occurredAt === indiaDate() ? 'Today' : dayLabel.format(new Date(draft.occurredAt+'T12:00:00Z')))
  async function act(action: () => Promise<void>, failure: string) {
    if (locked.current || !connected || creatingCategory || namingCategory) return
    locked.current = true; setBusy(true); setError('')
    try { await action() } catch { setError(failure) } finally { locked.current = false; setBusy(false) }
  }
  const options = !addingCard && <details className="money-entry-options"><summary aria-label="Entry options" title="Entry options"><Ellipsis size={19} aria-hidden="true"/></summary>
    <button disabled={busy || !connected} onClick={()=>void act(onSkip,'Couldn’t skip this entry. Try again.')}>Skip this entry</button></details>
  return <div className="money-entry" data-expense-note={id}>
    {valid ? <>
      <div className="money-entry-heading"><h2>{draft.merchant}</h2><strong>{formatMoney(draft.amountPaise)}</strong>{options}</div>
      <p className="money-muted">{!simple && <>{draft.kind === 'debit' ? (category?.name ?? 'Expense') : draft.kind === 'credit' ? 'Income' : 'Transfer'} · </>}<time dateTime={draft.occurredAt}>{date}</time></p>
      {overlap && (overlap.basis === 'unavailable' ? <p className="money-muted">Couldn’t check for duplicates. You can still save this expense.</p>
        : <aside className="money-warning" aria-label="Possible duplicate"><strong>Already logged?</strong><p>{duplicateEvidence[overlap.basis]} If this is a separate purchase, save it as usual.</p>
          <button type="button" onClick={()=>onViewReceipt(overlap.id)}>View earlier expense</button></aside>)}
      {simple && tags.length > 0 && <ul className="money-entry-tags" aria-label="Expense tags">{tags.map((tag,i)=><li key={i}>{tag}</li>)}</ul>}
      {simple ? <>
        <ExpenseCategoryPicker categories={categories} value={category?.name ?? ''} description={description}
          onChange={setCategory} onEditingChange={setNamingCategory} onCreate={connected && onCreateCategory ? async name=>{
            setCreatingCategory(true)
            try { return await onCreateCategory(name) } finally { setCreatingCategory(false) }
          } : undefined} disabled={busy}/>
        {!knownAccount && !sole && !addingCard && (accounts.length ? <label className="money-entry-field">{cardOnly ? 'Which credit card did you use?' : 'Which account did you pay from?'}<select name="payment-account" value={chosen} onChange={e=>setChosen(e.target.value)} disabled={busy}>
          <option value="">{cardOnly ? 'Choose a credit card' : 'Choose an account or card'}</option>{accounts.map(a=><option key={a.id} value={String(a.id)}>{a.name}</option>)}</select></label> : cardOnly ? <p>No credit cards added yet.</p> : <p><AppLink to="/settings">Add a payment account in Settings</AppLink> to save this expense.</p>)}
        {cardOnly && !knownAccount && !addingCard && <button type="button" className="money-add-card" disabled={busy || !connected} onClick={()=>setAddingCard(true)}>Add a credit card</button>}
        {addingCard ? <NewPurchaseCard connected={connected} onCancel={()=>setAddingCard(false)} onCreated={card=>{
          onAccountChanged(card); setChosen(String(card.id)); setAddingCard(false)
        }}/> : <div className="money-actions"><button className="money-entry-primary" disabled={!account || !category || busy || creatingCategory || namingCategory || !connected} onClick={()=>{
          if (account && category) void act(()=>onSave({...edited,account:account.name,sourceAccountId:account.id,category:category.name}),'Couldn’t verify the save. Your choices are still here. Try saving again.')
        }}>{busy ? 'Please wait…' : account ? 'Save from '+account.name : 'Save expense'}</button>
        <button className="money-entry-edit" disabled={busy || creatingCategory || namingCategory} onClick={()=>onEdit(edited,keptCategory || categoryChoice !== null)}>Edit details</button></div>}
      </> : <div className="money-actions"><button className="money-entry-primary" disabled={busy} onClick={()=>onEdit(edited,keptCategory)}>Review {entryKinds[draft.kind]}</button></div>}
    </> : <>
      <div className="money-actions"><button onClick={()=>onEdit(draft)} disabled={busy}>Add transaction details</button>
        {onRetry && <button disabled={busy || !connected} onClick={onRetry}>Try assistant</button>}{options}</div>
    </>}
    {!connected && <p className="money-muted">Reconnect to save this entry.</p>}
    {error && <p role="alert" className="money-warning">{error}</p>}
  </div>
}
