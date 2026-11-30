import { useState } from 'react'
import { formatMoney } from '../lib/money'
import { getPrivateReport } from '../lib/moneyChat'
import type { AnswerCard, ReportQuestion, Scope } from '../lib/moneyChat'

const questions: [ReportQuestion, string][] = [
  ['spending', 'What did I spend?'], ['income', 'What came in?'],
  ['merchants', 'Top merchants'], ['compare', 'Compare months'],
]
export function MoneyAnswer({ card, open }: { card: AnswerCard; open: (id: string) => void }) {
  const amount = typeof card.amount_paise === 'number' ? formatMoney(card.amount_paise) : null
  const text = amount && card.text.startsWith(amount + ' across ') ? 'Across ' + card.text.slice(amount.length + 8) : card.text
  return <div className="money-answer">
    <h3>{card.title}</h3>
    {amount && !text.includes(amount) && <strong className="money-total">{amount}</strong>}
    <p>{text}</p>
    {card.rows.length > 0 && <details><summary>Supporting entries ({card.rows.length}{(card.source_count ?? 0) > card.rows.length ? ' of ' + card.source_count : ''})</summary>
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
    <p>Choose a report from your confirmed entries{scope.category || scope.account_id || scope.search ? ' matching your filters' : ''}. Open a supporting entry to see its receipt.</p>
    <div className="money-choice-grid">{questions.map(([id, label]) =>
      <button key={id} type="button" disabled={busy} aria-pressed={active === id} onClick={() => void ask(id)}>{label}</button>
    )}</div>
    {busy && <p role="status">Checking your ledger…</p>}
    {error && <p role="alert">I couldn’t load this report. Tap the question again to retry.</p>}
    {card && <div aria-live="polite" className="money-tool-result"><MoneyAnswer card={card} open={openReceipt}/></div>}
  </section>
}

export function MoneyAssistantPanel({ scope, openReceipt, version, chatState }: {
  scope: Scope; openReceipt: (id: string) => void; version: number; chatState: 'available' | 'disabled' | 'checking' | 'unknown'
}) {
  return <div className="money-assistant-tools">
    <PrivateReports key={JSON.stringify([scope.month, scope.category, scope.account_id, scope.search, version])} scope={scope} openReceipt={openReceipt}/>
    {chatState === 'disabled' && <p className="money-assistant-note">Custom questions aren’t enabled for this account. You can still use the reports above or add a money note.</p>}
    {chatState === 'unknown' && <p className="money-assistant-note">We couldn’t check whether custom questions are available. You can still use these reports.</p>}
  </div>
}
