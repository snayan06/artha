import { useState } from 'react'
import { formatMoney } from '../lib/money'
import { getPrivateReport } from '../lib/moneyChat'
import type { AnswerCard, ReportQuestion, Scope } from '../lib/moneyChat'

const questions: [ReportQuestion, string][] = [
  ['spending', 'What did I spend?'], ['income', 'What came in?'],
  ['merchants', 'Top descriptions'], ['compare', 'Compare months'], ['refunds','Refunds received'],
]
export function MoneyAnswer({ card, open, savedAt, accounts = [] }: { card: AnswerCard; open: (id: string) => void; savedAt?:string; accounts?:{id:string|number;name:string}[] }) {
  const amount = typeof card.amount_paise === 'number' ? formatMoney(card.amount_paise) : null
  const text = amount && card.text.startsWith(amount + ' across ') ? 'Across ' + card.text.slice(amount.length + 8) : card.text
  const scope=card.scope
  const accountName=scope?.account_id?accounts.find(a=>String(a.id)===scope.account_id)?.name:undefined
  const scopeLabel=card.scope_label?.replace(/\bSelected account\b/i,match=>accountName ?? match) || (scope?
    [scope.category || 'All categories',new Intl.DateTimeFormat('en-IN',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(scope.month+'-01T00:00:00Z')),accountName || (scope.account_id?'Selected account':'All accounts'),scope.search?'Search: '+scope.search:''].filter(Boolean).join(' · '):null)
  const timestamp=card.calculated_at || (scope && savedAt)
  return <div className="money-answer">
    <h3>{card.title}</h3>
    {scopeLabel && <p className="money-muted">{scopeLabel}</p>}
    {timestamp && Number.isFinite(Date.parse(timestamp)) && <small>{card.calculated_at?'Calculated':'Saved'} {new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'}).format(new Date(timestamp))} IST · snapshot</small>}
    {amount && !text.includes(amount) && <strong className="money-total">{amount}</strong>}
    <p>{text}</p>
    {card.destination==='balances' && <a className="inline-flex min-h-11 items-center underline" href="/settings?section=balances">View tracked balances</a>}
    {card.rows.length > 0 && <details onToggle={e=>{if(e.currentTarget.open) e.currentTarget.querySelector('button')?.scrollIntoView?.({block:'nearest'})}}><summary>Supporting entries ({card.rows.length}{(card.source_count ?? 0) > card.rows.length ? ' of ' + card.source_count : ''})</summary>
      {card.rows.map((r, i) => <button className="money-source" key={r.id + i} onClick={() => open(r.id)}><span>{r.label}</span><strong>{formatMoney(r.amount_paise)}</strong></button>)}
    </details>}
  </div>
}

function PrivateReports({ scope, openReceipt }: { scope: Scope; openReceipt: (id: string) => void }) {
  const [active, setActive] = useState<ReportQuestion | null>(null)
  const [card, setCard] = useState<AnswerCard | null>(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState(false)
  async function ask(question: ReportQuestion) {
    if (busy) return
    setActive(question); setBusy(true); setError(false); setCard(null)
    try { setCard(await getPrivateReport(question, scope)) }
    catch { setError(true) }
    finally { setBusy(false) }
  }
  const monthLabel = new Intl.DateTimeFormat('en-IN', {month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(scope.month + '-01T00:00:00Z'))
  return <section aria-label="Private reports" className="money-assistant-section">
    <p className="money-assistant-kicker">Your ledger · {monthLabel}</p>
    <p>Choose a report from your confirmed entries{scope.category || scope.account_id || scope.search ? ' matching your filters' : ''}. Open a supporting entry for its transaction details.</p>
    <div className="money-choice-grid">{questions.map(([id, label]) =>
      <button key={id} type="button" disabled={busy} aria-pressed={active === id} onClick={() => void ask(id)}>{label}</button>
    )}</div>
    {busy && <p role="status">Checking your ledger…</p>}
    {error && <p role="alert">I couldn’t load this report. Tap the question again to retry.</p>}
    {card && <div aria-live="polite" className="money-tool-result"><MoneyAnswer card={card} open={openReceipt}/></div>}
  </section>
}

export function MoneyAssistantPanel({ scope, openReceipt, version, chatState }: {
  scope: Scope; openReceipt: (id: string) => void; version: number; chatState: 'available' | 'disabled' | 'off' | 'checking' | 'unknown'
}) {
  return <div className="money-assistant-tools">
    <PrivateReports key={JSON.stringify([scope.month, scope.category, scope.account_id, scope.search, version])} scope={scope} openReceipt={openReceipt}/>
    {chatState === 'disabled' && <p className="money-assistant-note">Custom questions aren’t enabled for this account. You can still use the reports above or add a payment.</p>}
    {chatState === 'unknown' && <p className="money-assistant-note">We couldn’t check whether custom questions are available. You can still use these reports.</p>}
    {chatState === 'off' && <p className="money-assistant-note">Free-form questions are off in this browser. These reports don’t use AI.</p>}
  </div>
}
