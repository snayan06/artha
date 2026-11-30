import { useState } from 'react'
import { ApiError } from '../lib/api'
import { formatMoney } from '../lib/money'
import { getPrivateReport, tryAssistantExample } from '../lib/moneyChat'
import type { AgentResult, AnswerCard, ExampleId, ReportQuestion, Scope } from '../lib/moneyChat'

const questions: [ReportQuestion, string][] = [
  ['spending', 'What did I spend?'], ['income', 'What came in?'],
  ['merchants', 'Top merchants'], ['compare', 'Compare months'],
]
const examples: [ExampleId, string, string][] = [
  ['transfer', 'A ₹25k self-transfer', 'self transfer 25k ICICI -> HDFC'],
  ['spending', 'A spending question', 'How much did I spend in November 2026?'],
  ['compare', 'A monthly comparison', 'Why did my spending go up in November 2026 compared with October?'],
  ['clarify', 'An unclear note', 'How am I doing?'],
]
const sampleAccounts = new Map([
  ['00000000-0000-4000-8000-000000000001', 'ICICI'],
  ['00000000-0000-4000-8000-000000000002', 'HDFC'],
])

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
    <p>Only confirmed entries{scope.category || scope.account_id || scope.search ? ' matching your filters' : ''}. No data is sent to an AI model.</p>
    <div className="money-choice-grid">{questions.map(([id, label]) =>
      <button key={id} type="button" disabled={busy} aria-pressed={active === id} onClick={() => void ask(id)}>{label}</button>
    )}</div>
    {busy && <p role="status">Checking your ledger…</p>}
    {error && <p role="alert">I couldn’t load this report. Tap the question again to retry.</p>}
    {card && <div aria-live="polite" className="money-tool-result"><MoneyAnswer card={card} open={openReceipt}/></div>}
  </section>
}

function SamplePreview({ result, prompt }: { result: AgentResult; prompt: string }) {
  // Deliberately separate from real report and draft renderers: no receipt navigation, writes, or confirmation actions.
  const from = result.kind === 'draft' && sampleAccounts.get(result.draft.account_id ?? '')
  const to = result.kind === 'draft' && sampleAccounts.get(result.draft.to_account_id ?? '')
  return <div aria-live="polite" className="money-tool-result">
    <p className="money-assistant-kicker">Fictional example · not saved</p>
    <blockquote className="money-sample-prompt">“{prompt}”</blockquote>
    <h3>{result.kind === 'draft' ? 'Sample draft' : result.title}</h3><p>{result.text}</p>
    {result.kind === 'draft'
      ? <dl className="money-sample-fields">
          <div><dt>Type</dt><dd>{result.draft.kind}</dd></div>
          <div><dt>Amount</dt><dd>{formatMoney(result.draft.amount_paise)}</dd></div>
          {result.draft.kind === 'transfer' && from && to && from !== to && <div><dt>Transfer</dt><dd>{from} → {to}</dd></div>}
          <div><dt>Description</dt><dd>{result.draft.description}</dd></div>
          <div><dt>Date</dt><dd>{result.draft.occurred_on}</dd></div>
        </dl>
      : result.rows.length > 0 && <details><summary>Fictional supporting entries ({result.rows.length})</summary>
        {result.rows.map((row, index) => <div className="money-source" key={index}><span>{row.label}</span><strong>{formatMoney(row.amount_paise)}</strong></div>)}
      </details>}
  </div>
}

function SampleLab({ available }: { available: boolean }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [active, setActive] = useState<ExampleId | null>(null), [result, setResult] = useState<AgentResult | null>(null)
  async function tryExample(id: ExampleId) {
    if (busy || !available) return
    setActive(id); setResult(null); setError(''); setBusy(true)
    try { setResult(await tryAssistantExample(id)) }
    catch (e) {
      setError(e instanceof ApiError && e.status === 429
        ? 'The example limit has been reached. Your private reports and manual entry still work.'
        : 'This example couldn’t finish. You can retry or use your private reports.')
    } finally { setBusy(false) }
  }
  return <details className="money-sample-lab">
    <summary>Try Gemini with fictional data</summary>
    {available ? <><p>Pick a preset to see how Gemini works. It receives no personal notes or account details.</p>
      <div className="money-choice-grid">{examples.map(([id,label]) => <button key={id} type="button" disabled={busy} aria-pressed={active === id} onClick={() => void tryExample(id)}>{label}</button>)}</div>
      {busy && <p role="status">Opening the Gemini example…</p>}{error && <p role="alert">{error}</p>}
      {result && active && <SamplePreview result={result} prompt={examples.find(([id]) => id === active)![2]}/>}</>
      : <p>Gemini examples are unavailable right now. You can still check your own ledger above.</p>}
  </details>
}

export function MoneyAssistantPanel({ scope, openReceipt, examplesAvailable, version }: { scope: Scope; openReceipt: (id: string) => void; examplesAvailable: boolean; version: number }) {
  return <div className="money-assistant-tools">
    <PrivateReports key={JSON.stringify([scope.month, scope.category, scope.account_id, scope.search, version])} scope={scope} openReceipt={openReceipt}/>
    <SampleLab available={examplesAvailable}/>
  </div>
}
