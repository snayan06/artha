import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Archive, ArrowUp, BookOpen, Check, Ellipsis, MessageCircle, RefreshCw } from 'lucide-react'
import { Button } from '../components/ui'
import { ApiError } from '../lib/api'
import { formatMoney } from '../lib/money'
import { AppLink, useRouter } from '../lib/router'
import { addDiary, confirmDiary, getDiary, getMoneyAgentStatus, indiaDate, isAnswer, listDiary, patchDiary, runMoneyAgent } from '../lib/moneyChat'
import type { AgentDraft, AgentStatus, AnswerCard, DiaryRow, DiaryView, Scope } from '../lib/moneyChat'
import { moneyConsentEnabled, moneyConsentKey, setMoneyConsent, useMoneyConsent } from '../lib/moneyConsent'
import type { CaptureCategory, CaptureContext, HouseholdMember, ManagedAccount, TransactionDraft } from '../types'
import { QuickAddPage } from './QuickAddPage'
import { restoreReviewAnnotations } from '../lib/storedAnnotations'
import { readDuplicateCheck, retainedDuplicate } from '../lib/expenseDuplicate'
import { MoneyDashboard } from './MoneyDashboard'
import { MoneyPendingEntry } from './MoneyPendingEntry'
import { MoneyAnswer as Answer, MoneyAssistantPanel } from './MoneyAssistantPanel'
import { MoneyScreenshot, type AttachmentControls } from './MoneyScreenshot'
import { ConnectionContext } from '../lib/network'
import './moneyWorkspace.css'

type Props = { ownerId?: string; dashboard?: boolean; initialQuestion?: string; context: CaptureContext; members: HouseholdMember[]; onConfirmed: () => void; onAccountChanged: (account: ManagedAccount) => void; onCreateCategory?: (name: string) => Promise<CaptureCategory> }
const stamp = (value: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(value))
const initialScope = () => ({ month: indiaDate().slice(0, 7) })
const merged = (rows: DiaryRow[], next: DiaryRow) => [next, ...rows.filter(r => r.id !== next.id)].sort((a,b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
const emptyDraft = (row: DiaryRow): TransactionDraft => ({ kind: 'debit', sourceText: row.text, amountPaise: 0, occurredAt: indiaDate(), account: '', category: '', merchant: '', note: '', confidence: 'review', memberSplits: [] })

// Restore only the editor fields that we produced; saved JSON is data, never UI/code.
function resumeDraft(row: DiaryRow): TransactionDraft {
  const blank = emptyDraft(row), d = row.draft
  if (!d || typeof d !== 'object' || !('format' in d) || d.format !== 'review-v1' || !('value' in d) || !d.value || typeof d.value !== 'object') return blank
  const v = d.value as Partial<TransactionDraft>
  if (!['debit','credit','transfer'].includes(v.kind ?? '') || typeof v.merchant !== 'string' || !Number.isSafeInteger(v.amountPaise) ||
      typeof v.category !== 'string' || typeof v.occurredAt !== 'string' || typeof v.account !== 'string') return blank
  return { ...blank, kind: v.kind!, amountPaise: v.amountPaise!, merchant: v.merchant, category: v.category, occurredAt: v.occurredAt,
    account: v.account, sourceAccountId: typeof v.sourceAccountId === 'string' || typeof v.sourceAccountId === 'number' ? v.sourceAccountId : undefined,
    destinationAccountId: typeof v.destinationAccountId === 'string' || typeof v.destinationAccountId === 'number' ? v.destinationAccountId : undefined,
    destinationAccount: typeof v.destinationAccount === 'string' ? v.destinationAccount : undefined,
    platform: typeof v.platform === 'string' ? v.platform : undefined, subcategory: typeof v.subcategory === 'string' ? v.subcategory : undefined,
    ...restoreReviewAnnotations(v),
    warnings: Array.isArray(v.warnings) ? v.warnings.filter(w => typeof w === 'string') : undefined,
    note: typeof v.note === 'string' ? v.note : '', memberSplits: (Array.isArray(v.memberSplits) ? v.memberSplits : []).filter(s => s && typeof s.memberId === 'string' && typeof s.memberName === 'string' && Number.isSafeInteger(s.amountPaise)),
    tags: (Array.isArray(v.tags) ? v.tags : []).filter(t => t && typeof t.name === 'string' && typeof t.normalizedName === 'string' && typeof t.selected === 'boolean') }
}
function savedLabel(stored: unknown) {
  const kind = stored && typeof stored === 'object' && 'kind' in stored ? stored.kind : ''
  return kind === 'expense' ? 'Expense saved' : kind === 'income' ? 'Income saved' : kind === 'transfer' ? 'Transfer saved' : 'Transaction saved'
}
function expenseReceiptLine(stored: unknown, ctx: CaptureContext) {
  if (!stored || typeof stored !== 'object' || !('kind' in stored) || stored.kind !== 'expense') return null
  if (!('amount_paise' in stored) || typeof stored.amount_paise !== 'number' || !Number.isSafeInteger(stored.amount_paise) || stored.amount_paise <= 0 ||
      !('description' in stored) || typeof stored.description !== 'string' || !stored.description.trim()) return null
  const account = 'source_account_id' in stored ? ctx.accounts.find(a => String(a.id) === String(stored.source_account_id)) : undefined
  return formatMoney(stored.amount_paise)+' for '+stored.description+(account ? ' · '+account.name : '')
}
function SavedEntry({row, ctx, open}: {row: DiaryRow; ctx: CaptureContext; open: (id: string)=>void}) {
  const line = expenseReceiptLine(row.draft,ctx)
  return <><span className="money-state"><Check size={15} aria-hidden="true"/>{savedLabel(row.draft)}</span>
    {line && <p>{line}</p>}{row.receipt_id && <button onClick={()=>open(row.receipt_id!)}>View receipt</button>}</>
}
function suggestedDraft(row: DiaryRow, result: AgentDraft, ctx: CaptureContext): TransactionDraft {
  const d = result.draft, from = ctx.accounts.find(a => a.id === d.account_id), to = ctx.accounts.find(a => a.id === d.to_account_id)
  return { ...emptyDraft(row), kind: d.kind === 'expense' ? 'debit' : d.kind === 'income' ? 'credit' : 'transfer',
    amountPaise: d.amount_paise, merchant: d.description, occurredAt: d.occurred_on, account: from?.name ?? '',
    sourceAccountId: from?.id, destinationAccountId: to?.id, destinationAccount: to?.name,
    category: d.kind === 'transfer' ? 'Transfer' : ctx.categories.find(c => c.name.toLowerCase() === d.category?.toLowerCase())?.name ?? '',
    tags: [...new Set((d.tags ?? []).map(t => t.toLocaleLowerCase().trim()).filter(Boolean))].map(name => ({ name, normalizedName: name, source: 'model_suggested', reviewStatus: 'needs_review', selected: true, confidence: .5 })) }
}

export function MoneyChatPage({ ownerId, dashboard = false, initialQuestion = '', context, members, onConfirmed, onAccountChanged, onCreateCategory }: Props) {
  const { navigate } = useRouter(), openReceipt = (id: string) => navigate('/transactions', { selectedTransactionId: id })
  const [view, setView] = useState<DiaryView>('recent'), [query, setQuery] = useState(''), [typedQuery, setTypedQuery] = useState('')
  const [rows, setRows] = useState<DiaryRow[]>([]), [more, setMore] = useState(false), [loading, setLoading] = useState(true)
  const [showSkipped,setShowSkipped] = useState(false)
  // Filter only the presentation: storage, archive membership and pagination cursors stay intact.
  const canShowSkipped = !dashboard && view === 'recent' && rows.some(r => r.status === 'cancelled')
  const visibleRows = view === 'archive' || showSkipped ? rows : rows.filter(r => r.status !== 'cancelled')
  const [text, setText] = useState(initialQuestion), [posting, setPosting] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [scope, setScope] = useState<Scope>(initialScope), [inlineAnswer, setInlineAnswer] = useState<AnswerCard | null>(null)
  const [clarification, setClarification] = useState(''), input = useRef<HTMLInputElement>(null), inlineQuestion = useRef('')
  const [agentStatus, setAgentStatus] = useState<AgentStatus | null>(null)
  // Do not enable arbitrary user text on an older server that lacks this release's capabilities.
  const consentKey = moneyConsentKey(ownerId, agentStatus?.private_reports === true && agentStatus.configured ? agentStatus.provider : undefined)
  const provider = consentKey !== null
  const defaultOn = agentStatus?.default_on === true && agentStatus.provider === 'Cloudflare Workers AI'
  const consent = useMoneyConsent(consentKey, defaultOn)
  const connected = useContext(ConnectionContext) === 'online'
  const [statusFailed, setStatusFailed] = useState(false)
  const [work, setWork] = useState<Record<string,string>>({}), controllers = useRef(new Map<string,AbortController>())
  useEffect(() => {
    if (!consent) controllers.current.forEach(c => c.abort())
  }, [consent])
  const [editing, setEditing] = useState<{row: DiaryRow; draft: TransactionDraft; categoryReviewed?: boolean} | null>(null)
  const [epoch, setEpoch] = useState(0), [changedLedger, setChangedLedger] = useState(0)
  const gen = useRef(0), live = useRef(true), postingLock = useRef(false), sendAttempt = useRef<{id:string;text:string}|null>(null)
  const activeView = useRef(view), activeQuery = useRef(query), scopeRef = useRef(scope)
  const revealNote = useRef('')
  useEffect(() => {
    const id = revealNote.current
    if (!id) return
    const turn = document.getElementById('money-turn-'+id)
    if (turn) { turn.scrollIntoView?.({block:'nearest'}); revealNote.current = '' }
  }, [rows])
  useEffect(() => { activeView.current = view; activeQuery.current = query; scopeRef.current = scope }, [view, query, scope])
  useEffect(() => {
    live.current = true
    const activeControllers = controllers.current
    void getMoneyAgentStatus().then(s => { if (live.current) setAgentStatus(s) }).catch(() => { if (live.current) setStatusFailed(true) })
    return () => { live.current = false; activeControllers.forEach(c => c.abort()); activeControllers.clear() }
  }, [])
  const reload = useCallback(() => setEpoch(n => n + 1), [])
  useEffect(() => {
    function resume() { if (!document.hidden) reload() }
    document.addEventListener('visibilitychange', resume)
    return () => document.removeEventListener('visibilitychange', resume)
  }, [reload])
  useEffect(() => {
    const key = ++gen.current
    setLoading(true); setRows([]); setMore(false)
    void listDiary(view, query).then(p => { if (gen.current === key) { setRows(p.items); setMore(p.has_more) } })
      .catch(() => { if (gen.current === key) setError('Your chat couldn’t load. Refresh to try again.') })
      .finally(() => { if (gen.current === key) setLoading(false) })
    return () => { gen.current = key + 1 }
  }, [view, query, epoch])
  function update(row: DiaryRow) {
    if (!live.current) return
    setRows(current => current.some(r => r.id === row.id) || (activeView.current === 'recent' && !activeQuery.current)
      ? merged(current, row) : current)
  }
  async function moreRows() {
    const key = gen.current
    setLoading(true)
    try {
      const page = await listDiary(view, query, rows.at(-1))
      if (gen.current === key) { setRows(current => page.items.reduce(merged, current)); setMore(page.has_more) }
    } catch { if (gen.current === key) setError('Couldn’t load older messages. Try again.') }
    finally { if (gen.current === key) setLoading(false) }
  }
  async function run(row: DiaryRow, askScope: Scope, fromDashboard: boolean) {
    if (!consent || !moneyConsentEnabled(consentKey, defaultOn) || controllers.current.has(row.id)) return
    const abort = new AbortController(); controllers.current.set(row.id, abort)
    const timer = window.setTimeout(() => abort.abort(), 45000)
    setWork(v => ({ ...v, [row.id]: 'Contacting Artha…' }))
    try {
      const result = await runMoneyAgent(row.id, row.text, askScope, abort.signal, s => { if (live.current) setWork(v => ({ ...v, [row.id]: s })) }, agentStatus?.provider)
      if (!live.current || abort.signal.aborted || !moneyConsentEnabled(consentKey, defaultOn)) return
      if (result.kind === 'draft' && !fromDashboard) {
        const match = result.draft.kind === 'expense' ? readDuplicateCheck(result.duplicate_check) : undefined
        const reviewed = await patchDiary(row, 'pending', { format: 'review-v1', value: suggestedDraft(row, result, context), ...(match ? {duplicateCheck:match} : {}) }, null)
        if (document.activeElement === input.current) revealNote.current = row.id
        update(reviewed)
      } else if (result.kind !== 'draft') {
        update(await patchDiary(row, 'answered', result, result.text))
        if (live.current && fromDashboard && JSON.stringify(scopeRef.current) === JSON.stringify(askScope)) {
          inlineQuestion.current = row.text; setInlineAnswer(result)
        }
      } else {
        setNotice('This view is read-only. Open Money chat to record a payment.')
      }
    } catch {
      if (live.current) setError('Couldn’t read your message. Try the assistant again or add the details yourself.')
    } finally {
      window.clearTimeout(timer); controllers.current.delete(row.id)
      if (live.current) setWork(v => { const n = { ...v }; delete n[row.id]; return n })
    }
  }
  async function send() {
    const cleaned = text.trim()
    if (!cleaned || postingLock.current) return
    if (!sendAttempt.current || sendAttempt.current.text !== cleaned) sendAttempt.current = { id: crypto.randomUUID(), text: cleaned }
    postingLock.current = true; setPosting(true); setError(''); setNotice('')
    const id = sendAttempt.current.id
    try {
      const row = await addDiary(id, cleaned)
      if (!live.current) return
      sendAttempt.current = null; setText(current => current.trim() === cleaned ? '' : current); setClarification(''); revealNote.current = row.id; update(row)
      setNotice('Message sent.'); setInlineAnswer(null)
      if (consent && provider && row.status === 'pending') void run(row, dashboard ? scope : initialScope(), dashboard)
    } catch {
      if (live.current) setError('Couldn’t verify delivery. Retry the same message; it won’t be added twice.')
    } finally { postingLock.current = false; if (live.current) setPosting(false) }
  }
  async function perform(action: () => Promise<DiaryRow>, original: DiaryRow, confirmed = false) {
    try {
      const saved = await action()
      update(saved); setEditing(null); setNotice(confirmed ? savedLabel(saved.draft) : 'Draft saved for later.')
      if (confirmed) { setChangedLedger(n => n + 1); onConfirmed() }
    } catch (err) {
      const latest = await getDiary(original.id).catch(() => null)
      if (latest) update(latest)
      if (latest?.status === 'confirmed' && confirmed) {
        setEditing(null); setNotice('Already confirmed. No duplicate was added.'); setChangedLedger(n => n + 1); onConfirmed(); return
      }
      if (err instanceof ApiError && err.status === 409) { setEditing(null); setError('This entry changed on another device. Check the latest details before saving.'); reload() }
      throw new Error('Could not verify this change. Check your connection and retry.')
    }
  }
  function addDetail(previous: string, question: string) {
    if (text.trim()) return
    setText(previous.slice(0,1199) + ' '); setClarification(question)
    input.current?.focus()
  }
  if (editing && !dashboard) return <QuickAddPage key={editing.row.id} members={members} onAccountChanged={onAccountChanged} onCreateCategory={onCreateCategory}
    diaryReview={{ initial: editing.draft, categoryReviewed: editing.categoryReviewed, close: () => setEditing(null), keep: d => perform(() => patchDiary(editing.row, 'pending', { format: 'review-v1', value: d, categoryReviewed: Boolean(d.category), ...retainedDuplicate(editing.row.draft,resumeDraft(editing.row),d), ...(d.sourceAccountId != null ? {paymentAccountReviewed:true} : {}) }, null), editing.row) }}
    onConfirm={d => perform(() => confirmDiary(editing.row, d), editing.row, true)} />
  const optIn = (provider || canShowSkipped) && <details className="money-options" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open=false}} onKeyDown={e=>{if(e.key==='Escape'){e.currentTarget.open=false;e.currentTarget.querySelector('summary')?.focus()}}}>
    <summary title="Chat options" aria-label="Chat options"><Ellipsis size={22} aria-hidden="true"/></summary>
    <div className="money-options-panel"><strong>Chat preferences</strong>
    {canShowSkipped && <label><input type="checkbox" checked={showSkipped} onChange={e=>setShowSkipped(e.target.checked)}/>Show skipped messages</label>}
    {provider && <><label><input type="checkbox" checked={consent} onChange={e => {
      if (!e.target.checked) controllers.current.forEach(c => c.abort())
      if (!setMoneyConsent(consentKey, e.target.checked)) setError('This browser couldn’t save your assistant preference. The assistant is off on this page.')
    }} /> Use the assistant in this browser</label>
    <p>{agentStatus?.provider} reads messages you send and the selected month. For drafts, it also receives account names, types, IDs and category labels. Only you can confirm a transaction.</p></>}</div>
  </details>
  const tools = <MoneyAssistantPanel scope={dashboard ? scope : initialScope()} openReceipt={openReceipt}
    chatState={provider ? 'available' : statusFailed ? 'unknown' : agentStatus ? 'disabled' : 'checking'} version={changedLedger}/>
  const composer = (attachment?: AttachmentControls) => <>{clarification && <p className="money-muted">Add the missing detail, then send: {clarification}</p>}<form className="money-compose" onSubmit={e => { e.preventDefault(); if (posting || attachment?.busy) return; if(attachment?.send) attachment.send(); else void send() }}>
    {attachment?.picker}
    <label className="sr-only" htmlFor="money-input">{dashboard ? 'Ask about this view' : provider && consent ? 'Payment or question' : 'Payment details'}</label>
    <input id="money-input" name="message" ref={input} placeholder={dashboard ? 'Ask about this view…' : provider && consent ? 'Try “65 chai”…' : 'What did you pay for?'} value={text} autoComplete="off" maxLength={1200}
      onKeyDown={e => { if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault() }} onChange={e => setText(e.target.value)} />
    <button className="money-send" aria-label={attachment?.send ? 'Send screenshot' : dashboard ? 'Send question' : 'Send message'} disabled={posting || attachment?.busy || (!attachment?.send && !text.trim()) || (dashboard && !consent)}><ArrowUp size={20} aria-hidden="true"/></button>
  </form></>
  return <div className="money-workspace">
    <nav className="money-tabs" aria-label="Money workspace"><AppLink to="/money" aria-current={!dashboard ? 'page' : undefined}><MessageCircle size={17}/>Money chat</AppLink>
      <AppLink to="/money/dashboard" aria-current={dashboard ? 'page' : undefined}><BookOpen size={17}/>Dashboard</AppLink></nav>
    <header className="money-heading"><div className="money-heading-row"><h1>{dashboard ? 'Dashboard' : view === 'archive' ? 'Chat archive' : 'Money chat'}</h1>{optIn}</div>
      <p>{dashboard ? 'Your confirmed entries, at a glance.' : view === 'archive' ? 'Older conversations stay here. Nothing is deleted after 30 days.' : 'Log a payment or ask about your money.'}</p></header>
    {error && <p role="alert" className="money-warning">{error} <button onClick={()=>{setError('');reload()}}>Refresh chat</button></p>}
    <p role="status" className="sr-only">{notice}</p>
    {dashboard ? <MoneyDashboard scope={scope} setScope={s => { setScope(s); setInlineAnswer(null) }} ctx={context} refresh={changedLedger} onOpen={openReceipt}>
      {tools}{provider && consent && composer()}{Object.values(work).map((s,i) => <p role="status" key={i}>{s}</p>)}{inlineAnswer && <><Answer card={inlineAnswer} open={openReceipt}/>{inlineAnswer.kind === 'clarify' && <button disabled={!!text.trim()} onClick={()=>addDetail(inlineQuestion.current,inlineAnswer.text)}>Add a detail</button>}</>}
    </MoneyDashboard> : <>
      <div className="money-toolbar"><button onClick={() => { setView(view === 'recent' ? 'archive' : 'recent'); setQuery(''); setTypedQuery(''); setNotice('') }}><Archive size={16}/>{view === 'recent' ? 'Archive' : 'Recent chat'}</button>
        <button onClick={()=>{setError('');reload()}} aria-label="Refresh chat history"><RefreshCw size={16}/></button></div>
      {view === 'recent' && <details className="money-companion"><summary>Reports from your ledger</summary>{tools}</details>}
      {view === 'archive' && <form className="money-compose" onSubmit={e => { e.preventDefault(); setQuery(typedQuery.trim()) }}>
        <input aria-label="Search archive" placeholder="Search older conversations…" value={typedQuery} onChange={e=>setTypedQuery(e.target.value)} maxLength={120}/><button>Search</button></form>}
      {loading && <p role="status">Loading messages…</p>}
      {!visibleRows.length && !more && !loading && !error && <div className="money-empty"><span aria-hidden="true">✳</span><h2>{view === 'archive' ? 'No matching messages' : 'Your next purchase starts here.'}</h2><p>{view === 'archive' ? 'Completed conversations older than 30 days move here.' : provider && consent ? 'Try “65 chai from Cash”. Check the amount and payment account, then tap Save.' : 'Type what you paid, then choose Add transaction details.'}</p></div>}
      {more && <Button variant="ghost" disabled={loading} onClick={() => void moreRows()}>Load older messages</Button>}
      <div className="money-stream">{[...visibleRows].reverse().map(row => <article className="money-turn" key={row.id} id={'money-turn-'+row.id}>
        <div className="money-user"><small>{stamp(row.created_at)}</small><p>{row.text}</p></div>
        <div className="money-reply">
          {row.status === 'confirmed' ? <SavedEntry row={row} ctx={context} open={openReceipt}/>
          : row.status === 'cancelled' ? <small className="money-muted">Skipped</small>
          : row.status === 'answered' && isAnswer(row.draft) ? <><Answer card={row.draft} open={openReceipt}/>
            {view === 'recent' && row.draft.kind === 'clarify' && <button disabled={!!text.trim()} onClick={()=>addDetail(row.text,row.reply || 'What detail would you add?')}>Add a detail</button>}</>
          : row.status === 'pending' ? work[row.id] ? <p role="status">{work[row.id]}</p>
          : <MoneyPendingEntry key={row.version} id={row.id} draft={resumeDraft(row)} stored={row.draft} ctx={context} connected={connected}
              onAccountChanged={onAccountChanged} onCreateCategory={onCreateCategory} onViewReceipt={openReceipt}
              onEdit={(draft,categoryReviewed)=>{setError('');setEditing({row,draft,categoryReviewed})}}
              onSave={draft=>perform(()=>confirmDiary(row,draft),row,true)}
              onSkip={async()=>{update(await patchDiary(row,'cancelled',null,null));setNotice('Skipped.');input.current?.focus({preventScroll:true})}}
              onRetry={consent && provider && !row.draft ? ()=>void run(row,initialScope(),false) : undefined}/>
          : <p>{row.reply || 'This reply is unavailable.'}</p>}
        </div>
      </article>)}</div>
      {view === 'recent' && <div className="money-composer-area">{connected && consentKey && consent && agentStatus?.image_preview === true
        ? <MoneyScreenshot key={consentKey} consentKey={consentKey} defaultOn={defaultOn} provider={agentStatus.provider} text={text} onUse={s=>{setText(s);input.current?.focus()}}>{composer}</MoneyScreenshot>
        : composer()}</div>}
    </>}
    <footer className="money-foot"><AppLink to="/transactions">All transactions</AppLink><AppLink to="/shared">Shared balances</AppLink><AppLink to="/add">Add a transaction</AppLink><AppLink to="/settings">Accounts &amp; settings</AppLink></footer>
  </div>
}
