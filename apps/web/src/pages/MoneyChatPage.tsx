import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { ArrowUp, Check, Ellipsis } from 'lucide-react'
import { Button } from '../components/ui'
import { ApiError } from '../lib/api'
import { formatMoney } from '../lib/money'
import { stageName, type MoneyTrace } from '../lib/moneyTrace'
import { isLedgerClock, isValidTransactionDate } from '../lib/date'
import { trackUsage } from '../lib/productUsage'
import { AppLink, useRouter } from '../lib/router'
import { addDiary, batchChildId, confirmDiary, getDiary, getMoneyAgentStatus, indiaDate, isAgentBatch, isAnswer, isBatchChildId, isRefundDescription, listDiary, patchDiary, runMoneyAgent } from '../lib/moneyChat'
import type { AgentBatch, AgentDraft, AgentStatus, AnswerCard, DiaryRow, DiaryView, Scope } from '../lib/moneyChat'
import { AgentUnavailable, PossibleDuplicate, previousReport, priorChatReport } from '../lib/moneyChat'
import { moneyConsentEnabled, moneyConsentKey, setMoneyConsent, useMoneyConsent } from '../lib/moneyConsent'
import type { CaptureContext, HouseholdMember, ManagedAccount, TransactionDraft } from '../types'
import { QuickAddPage } from './QuickAddPage'
import { restoreReviewAnnotations } from '../lib/storedAnnotations'
import { MoneyDashboard } from './MoneyDashboard'
import { MoneyPendingEntry } from './MoneyPendingEntry'
import { MoneyListReview } from './MoneyListReview'
import { MoneyAnswer as Answer, MoneyAssistantPanel } from './MoneyAssistantPanel'
import { MoneyScreenshot, ScreenshotUnavailable, type AttachmentControls } from './MoneyScreenshot'
import { ConnectionContext } from '../lib/network'
import './moneyWorkspace.css'
import './moneyChatLayout.css'
import { useChatViewport } from './useChatViewport'
import { indiaTimestamp } from '../lib/indiaTimestamp'
import { accountReplies } from '../lib/accountReply'
import { isCardPurchase } from '../lib/cardPurchase'

type Props = { ownerId?: string; dashboard?: boolean; initialQuestion?: string; context: CaptureContext; members: HouseholdMember[]; onConfirmed: () => void; onAccountChanged: (account: ManagedAccount) => void }
const initialScope = () => ({ month: indiaDate().slice(0, 7) })
const merged = (rows: DiaryRow[], next: DiaryRow) => rows.some(r=>r.id===next.id && r.version>next.version) ? rows :
  [next, ...rows.filter(r => r.id !== next.id)].sort((a,b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
const emptyDraft = (row: DiaryRow): TransactionDraft => ({ kind: 'debit', sourceText: row.text, amountPaise: 0, occurredAt: indiaDate(), account: '', category: '', merchant: '', note: '', confidence: 'review', memberSplits: [] })
function isUnverifiedLine(v: unknown):v is {format:'unverified-line-v1';sharedDay?:string|null} {
  return !!v && typeof v==='object' && 'format' in v && v.format==='unverified-line-v1' &&
    (!('sharedDay' in v) || v.sharedDay==null || (typeof v.sharedDay==='string' && isValidTransactionDate(v.sharedDay)))
}

// Restore only the editor fields that we produced; saved JSON is data, never UI/code.
function resumeDraft(row: DiaryRow): TransactionDraft {
  const blank = emptyDraft(row), d = row.draft
  if (!d || typeof d !== 'object' || !('format' in d) || d.format !== 'review-v1' || !('value' in d) || !d.value || typeof d.value !== 'object') return blank
  const v = d.value as Partial<TransactionDraft>
  if (!['debit','credit','transfer'].includes(v.kind ?? '') || typeof v.merchant !== 'string' || !Number.isSafeInteger(v.amountPaise) ||
      typeof v.category !== 'string' || typeof v.occurredAt !== 'string' || typeof v.account !== 'string') return blank
  return { ...blank, kind: v.kind!, amountPaise: v.amountPaise!, merchant: v.merchant, category: v.category, occurredAt: v.occurredAt,
    ...(isLedgerClock(v.occurredTimeIST) ? {occurredTimeIST:v.occurredTimeIST} : {}),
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
  if (kind==='income' && stored && typeof stored==='object' && 'description' in stored && isRefundDescription(stored.description)) return 'Refund saved'
  return kind === 'expense' ? 'Expense saved' : kind === 'income' ? 'Income saved' : kind === 'transfer' ? 'Transfer saved' : 'Transaction saved'
}
function expenseReceiptLine(stored: unknown, ctx: CaptureContext) {
  if (!stored || typeof stored !== 'object' || !('kind' in stored)) return null
  if (!('amount_paise' in stored) || typeof stored.amount_paise !== 'number' || !Number.isSafeInteger(stored.amount_paise) || stored.amount_paise <= 0 ||
      !('description' in stored) || typeof stored.description !== 'string' || !stored.description.trim()) return null
  const account = 'source_account_id' in stored ? ctx.accounts.find(a => String(a.id) === String(stored.source_account_id)) : undefined
  if (stored.kind==='income' && isRefundDescription(stored.description)) return formatMoney(stored.amount_paise)+(account ? ' received in '+account.name : ' received')
  if (stored.kind!=='expense') return null
  return formatMoney(stored.amount_paise)+' for '+stored.description+(account ? ' · '+account.name : '')
}
function SavedEntry({row, ctx, open}: {row: DiaryRow; ctx: CaptureContext; open: (id: string)=>void}) {
  const line = expenseReceiptLine(row.draft,ctx)
  return <><span className="money-state"><Check size={15} aria-hidden="true"/>{savedLabel(row.draft)}</span>
    {line && <p>{line}</p>}{row.receipt_id && <button onClick={()=>open(row.receipt_id!)}>View transaction</button>}</>
}
function suggestedDraft(row: DiaryRow, d: AgentDraft['draft'], ctx: CaptureContext): TransactionDraft {
  const from = ctx.accounts.find(a => a.id === d.account_id), to = ctx.accounts.find(a => a.id === d.to_account_id)
  return { ...emptyDraft(row), kind: d.kind === 'expense' ? 'debit' : d.kind === 'income' ? 'credit' : 'transfer',
    amountPaise: d.amount_paise, merchant: d.description, occurredAt: d.occurred_on, account: from?.name ?? '',
    ...(isLedgerClock(d.occurred_time) ? {occurredTimeIST:d.occurred_time} : {}),
    sourceAccountId: from?.id, destinationAccountId: to?.id, destinationAccount: to?.name,
    category: d.kind === 'transfer' ? 'Transfer' : ctx.categories.find(c => (c.kind==='both' || c.kind===d.kind) && c.name.toLowerCase() === d.category?.toLowerCase())?.name ?? '',
    tags: [...new Set((d.tags ?? []).map(t => t.toLocaleLowerCase().trim()).filter(Boolean))].map(name => ({ name, normalizedName: name, source: 'model_suggested', reviewStatus: 'needs_review', selected: true, confidence: .5 })) }
}

// Reconcile a lost acknowledgement or a competing reviewer. Never overwrite a newer row.
async function patchBatchRow(row: DiaryRow, status:'pending'|'answered', draft:unknown, reply:string|null) {
  try { return await patchDiary(row,status,draft,reply) } catch (err) {
    const latest = await getDiary(row.id).catch(()=>null)
    if (latest && latest.version > row.version) return latest
    throw err
  }
}

// A receipt plan contains only the reviewed transfer facts; never store its image,
// OCR or caption. Retain display names so a renamed account does not change the
// immutable child message on retry. Resolve IDs/types against today's ledger.
const receiptFormat='receipt-transfers-v1'
const receiptParentText='Prepare card repayment from screenshot'
const receiptParentId=(id:string)=>'a47a85'+id.slice(6)
const isReceiptPlan=(v:unknown):v is {format:typeof receiptFormat;legs?:unknown} =>
  !!v && typeof v==='object' && 'format' in v && v.format===receiptFormat
const isReceiptShell=(r:DiaryRow)=>r.id.startsWith('a47a85') && r.text===receiptParentText
function checkedReceiptLegs(value:unknown,ctx:CaptureContext):TransactionDraft[]|null {
  if(!Array.isArray(value) || value.length<1 || value.length>2) return null
  const result:TransactionDraft[]=[]
  const safeLabel=(s:unknown):s is string=>typeof s==='string' && !!s.trim() && s.length<=160 && !/[\r\n]/.test(s)
  const today=indiaDate()
  for(const leg of value){
    if(!leg || typeof leg!=='object') return null
    const {sourceAccountId,destinationAccountId,account,destinationAccount,amountPaise,occurredAt}=leg
    const from=ctx.accounts.find(a=>a.id===sourceAccountId),to=ctx.accounts.find(a=>a.id===destinationAccountId)
    if(!from || !to || !['bank','cash','wallet'].includes(from.kind) || to.kind!=='credit_card'
      || from.id===to.id || !Number.isSafeInteger(amountPaise) || amountPaise<=0
      || amountPaise>9_999_999_999 || !safeLabel(account) || !safeLabel(destinationAccount)
      || typeof occurredAt!=='string' || !isValidTransactionDate(occurredAt) || occurredAt>today
      || (value.length===2 && (result.length===0 ? from.kind!=='bank' : from.kind!=='wallet'))
      || result.some(d=>d.destinationAccountId!==to.id || d.occurredAt!==occurredAt || d.sourceAccountId===from.id)) return null
    result.push({kind:'transfer',merchant:'Card repayment · '+destinationAccount,category:'Transfer',confidence:'review',
      memberSplits:[],note:'',amountPaise,occurredAt,account,destinationAccount,sourceAccountId:from.id,destinationAccountId:to.id,
      sourceText:`Card bill repayment: ${formatMoney(amountPaise)} from ${account} to ${destinationAccount} on ${occurredAt}`})
  }
  return result.reduce((n,d)=>n+d.amountPaise,0)<=9_999_999_999 ? result : null
}

export function MoneyChatPage({ ownerId, dashboard = false, initialQuestion = '', context, members, onConfirmed, onAccountChanged }: Props) {
  const { navigate, state: routeState } = useRouter(), openReceipt = (id: string) => navigate('/transactions', { selectedTransactionId: id })
  const [view, setView] = useState<DiaryView>('recent'), [query, setQuery] = useState(''), [typedQuery, setTypedQuery] = useState('')
  const [rows, setRows] = useState<DiaryRow[]>([]), [more, setMore] = useState(false), [loading, setLoading] = useState(true)
  const [showSkipped,setShowSkipped] = useState(false)
  const [pendingOnly,setPendingOnly] = useState(false)
  useEffect(()=>{
    if (!dashboard && routeState && typeof routeState==='object' && 'pendingOnly' in routeState && routeState.pendingOnly === true) {
      setView('recent'); setPendingOnly(true)
    }
  },[dashboard,routeState])
  // Filter only the presentation: storage, archive membership and pagination cursors stay intact.
  const canShowSkipped = !dashboard && view === 'recent' && rows.some(r => r.status === 'cancelled')
  const pendingCount=rows.filter(r=>r.status==='pending').length
  const visibleRows = pendingOnly && view==='recent' ? rows.filter(r=>r.status==='pending') : view === 'archive' || showSkipped ? rows : rows.filter(r => r.status !== 'cancelled')
  const timeline=[...visibleRows].reverse()
  const [text, setText] = useState(initialQuestion), [posting, setPosting] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [deliveryFailed, setDeliveryFailed] = useState(false)
  const [scope, setScope] = useState<Scope>(initialScope), [inlineAnswer, setInlineAnswer] = useState<AnswerCard | null>(null)
  const [clarification, setClarification] = useState(''), input = useRef<HTMLTextAreaElement>(null), inlineQuestion = useRef('')
  const [agentStatus, setAgentStatus] = useState<AgentStatus | null>(null)
  // Do not enable arbitrary user text on an older server that lacks this release's capabilities.
  const consentKey = moneyConsentKey(ownerId, agentStatus?.private_reports === true && agentStatus.configured ? agentStatus.provider : undefined)
  const provider = consentKey !== null
  const defaultOn = agentStatus?.default_on === true && agentStatus.provider === 'Cloudflare Workers AI'
  const consent = useMoneyConsent(consentKey, defaultOn)
  const connection = useContext(ConnectionContext), connected = connection === 'online'
  const [statusFailed, setStatusFailed] = useState(false)
  const [statusCheck, setStatusCheck] = useState(0)
  const checkAssistant = useCallback(() => setStatusCheck(n => n + 1), [])
  const [work, setWork] = useState<Record<string,string>>({}), controllers = useRef(new Map<string,AbortController>())
  const [traces,setTraces] = useState<Record<string,MoneyTrace>>({})
  const batchesInFlight = useRef(new Set<string>())
  const [batchProgress,setBatchProgress] = useState<Record<string,string>>({})
  const [failure, setFailure] = useState<{row:DiaryRow;scope:Scope;dashboard:boolean;message:string;batch?:AgentBatch}|null>(null)
  useEffect(() => {
    if (!consent) controllers.current.forEach(c => c.abort())
  }, [consent])
  useEffect(() => {
    if (connection === 'unreachable') controllers.current.forEach(c => c.abort('connection-lost'))
  }, [connection])
  const [editing, setEditing] = useState<{row: DiaryRow; draft: TransactionDraft} | null>(null)
  const [listReview,setListReview]=useState<{parentId:string;cached:DiaryRow[]}|null>(null)
  const [duplicate,setDuplicate]=useState<{row:DiaryRow;draft:TransactionDraft;existing:{id:string;label:string}}|null>(null)
  const [replyChoices,setReplyChoices]=useState<{row:DiaryRow;account:CaptureContext['accounts'][number]}[]>([])
  const duplicateLock=useRef(false)
  const [epoch, setEpoch] = useState(0), [changedLedger, setChangedLedger] = useState(0)
  const gen = useRef(0), live = useRef(true), postingLock = useRef(false), sendAttempt = useRef<{id:string;text:string}|null>(null)
  const activeView = useRef(view), activeQuery = useRef(query), scopeRef = useRef(scope)
  const viewport = useChatViewport(!editing && !listReview && !dashboard && view === 'recent', visibleRows.length ? visibleRows[0].id+':'+visibleRows[0].version : '',loading,pendingOnly?'pending':view)
  const lastLoad = useRef('')
  const updatesDuringLoad = useRef<Map<string,DiaryRow> | null>(null)
  useEffect(() => { activeView.current = view; activeQuery.current = query; scopeRef.current = scope }, [view, query, scope])
  useEffect(() => {
    live.current = true
    const activeControllers = controllers.current
    return () => { live.current = false; activeControllers.forEach(c => c.abort()); activeControllers.clear() }
  }, [])
  useEffect(() => {
    let current = true
    setStatusFailed(false)
    void getMoneyAgentStatus().then(s => { if (current) setAgentStatus(s) })
      .catch(() => { if (current) { setAgentStatus(null); setStatusFailed(true) } })
    return () => { current = false }
  }, [statusCheck])
  useEffect(() => {
    if (!statusFailed) return
    const resume = () => { if (!document.hidden && navigator.onLine !== false) checkAssistant() }
    window.addEventListener('online', resume)
    document.addEventListener('visibilitychange', resume)
    return () => { window.removeEventListener('online', resume); document.removeEventListener('visibilitychange', resume) }
  }, [statusFailed, checkAssistant])
  const reload = useCallback(() => setEpoch(n => n + 1), [])
  useEffect(() => {
    function resume() { if (!document.hidden) reload() }
    document.addEventListener('visibilitychange', resume)
    return () => document.removeEventListener('visibilitychange', resume)
  }, [reload])
  useEffect(() => {
    const key = ++gen.current
    setLoading(true)
    const dataset=JSON.stringify([view,query])
    if (lastLoad.current!==dataset) {setRows([]); setMore(false); lastLoad.current=dataset}
    // A history response may have been read before a just-sent message or draft update.
    const updates = new Map<string,DiaryRow>()
    updatesDuringLoad.current = view==='recent' && !query ? updates : null
    void listDiary(view, query).then(p => { if (gen.current === key) { setRows([...updates.values()].reduce(merged,p.items)); setMore(p.has_more) } })
      .catch(() => { if (gen.current === key) setError('Your chat couldn’t load. Refresh to try again.') })
      .finally(() => { if (gen.current === key) {updatesDuringLoad.current=null;setLoading(false)} })
    return () => { gen.current = key + 1; updatesDuringLoad.current=null }
  }, [view, query, epoch])
  function update(row: DiaryRow) {
    if (!live.current) return
    const during=updatesDuringLoad.current
    if (during && (during.get(row.id)?.version ?? -1)<=row.version) during.set(row.id,row)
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
  async function prepareBatch(parent:DiaryRow, plan:AgentBatch) {
    if (dashboard || !live.current || batchesInFlight.current.has(parent.id)) return
    batchesInFlight.current.add(parent.id)
    try {
      // The immutable plan is already in the diary. Sequential delivery bounds requests;
      // these are plain diary writes, never additional model calls or confirmations.
      for (const [index,item] of plan.items.entries()) {
        if (!live.current) return
        setBatchProgress(v=>({...v,[parent.id]:`Preparing draft ${index+1} of ${plan.items.length}…`}))
        const id = await batchChildId(parent.id,index)
        if (!live.current) return
        const note = await addDiary(id,item.text)
        if (!live.current) return
        const ready = note.status === 'pending' && note.version === 1 && note.draft == null
          ? await patchBatchRow(note,'pending',item.needs_review
            ? {format:'unverified-line-v1',batchParent:parent.id,listReviewV1:true,sharedDay:item.shared_day ?? null}
            : {format:'review-v1',batchParent:parent.id,listReviewV1:true,value:suggestedDraft(note,item.draft,context),
              ...(plan.reconciliation?{comparison:item.comparison,accountGroundedV1:!!item.draft.account_id,
                ...(item.comparison==='possible' && item.match_context?{match_context:item.match_context}:{})}:{})},null)
          : note
        update(ready)
      }
      if (!live.current) return
      const missing=plan.items.filter(item=>item.needs_review).length
      const reply = plan.reconciliation ? plan.reconciliation+' Review the remaining drafts before saving.' : missing ? `${plan.items.length-missing} ready to review. ${missing} need a closer look. Nothing has been added to your ledger.`
        : `${plan.items.length} separate drafts prepared. Select the purchases you want to save.`
      // Keep the verified positions in the original message. Child drafts can
      // then be opened past a history-page boundary or after a partial save.
      update(await patchBatchRow(parent,'answered',plan,reply))
      if (live.current) { trackUsage('batch_ready'); setNotice(reply) }
    } catch {
      // Leave the saved plan resumable here and after a reload. A replay cannot
      // reinterpret the source, duplicate a child, or reset an edited or saved entry.
      if (live.current) setNotice('Some drafts still need preparing. Continue from the original message.')
    } finally {
      batchesInFlight.current.delete(parent.id)
      if (live.current) setBatchProgress(v=>{const next={...v};delete next[parent.id];return next})
    }
  }
  async function run(row: DiaryRow, askScope: Scope, fromDashboard: boolean, cachedBatch?:AgentBatch) {
    if (!consent || !moneyConsentEnabled(consentKey, defaultOn) || controllers.current.has(row.id)) return
    const abort = new AbortController(); controllers.current.set(row.id, abort)
    let timedOut=false
    const longRequest = row.text.split('\n').length >= 5 || row.text.length >= 400
    const timer = window.setTimeout(() => {timedOut=true;abort.abort()}, longRequest ? 75_000 : 45_000)
    let batch = cachedBatch
    setFailure(null)
    setWork(v => ({ ...v, [row.id]: batch ? 'Preparing drafts…' : 'Contacting Artha…' }))
    try {
      const prior=fromDashboard?previousReport(inlineAnswer):priorChatReport(rows,row)
      const result = batch ?? await runMoneyAgent(row.id, row.text, askScope, abort.signal, s => { if (live.current) setWork(v => ({ ...v, [row.id]: s })) }, agentStatus?.provider,prior??undefined,
        t=>{if(live.current) setTraces(prev=>({...Object.fromEntries(Object.entries(prev).filter(([id])=>id!==row.id).slice(-29)),[row.id]:t}))})
      if (!live.current || abort.signal.aborted || !moneyConsentEnabled(consentKey, defaultOn)) return
      if (result.kind === 'batch_draft' && !fromDashboard) {
        // Persist the exact validated plan before creating its first child. On a
        // competing update, only the plan which actually won may be materialized.
        batch = result
        const parent = await patchBatchRow(row,'pending',{kind:'batch_draft',items:result.items,...(result.reconciliation?{reconciliation:result.reconciliation}:{})},null)
        update(parent)
        if (parent.status === 'pending' && isAgentBatch(parent.draft)) void prepareBatch(parent,parent.draft)
      } else if (result.kind === 'draft' && !fromDashboard) {
        const grounded = result.account_grounded === true && result.draft.kind === 'expense' && result.draft.account_id != null
        const reviewed = await patchDiary(row, 'pending', { format: 'review-v1', value: suggestedDraft(row, result.draft, context), ...(grounded ? {accountGroundedV1:true} : {}) }, null)
        update(reviewed)
        if (live.current) { trackUsage('draft_ready'); setNotice('Draft ready to review. Nothing has been added to the ledger.') }
      } else if (result.kind !== 'draft' && result.kind !== 'batch_draft') {
        const accountName=result.scope?.account_id ? context.accounts.find(a=>String(a.id)===result.scope?.account_id)?.name : undefined
        const answer={...result,surface:fromDashboard?'dashboard' as const:'chat' as const,
          ...(accountName && result.scope_label?{scope_label:result.scope_label.replace(/\bSelected account\b/i,()=>accountName)}:{})}
        update(await patchDiary(row, 'answered', answer, result.text))
        if (live.current && (!fromDashboard || JSON.stringify(scopeRef.current) === JSON.stringify(askScope))) {
          trackUsage(result.kind === 'clarify' ? 'clarification_shown' : 'answer_shown')
          setNotice(result.kind === 'clarify' ? 'One more detail is needed. Read the new reply.' :
            typeof result.amount_paise === 'number' ? `Answer ready: ${formatMoney(result.amount_paise)}. Details are in the report.` : 'Answer ready. Read the new report.')
        }
        if (live.current && fromDashboard && JSON.stringify(scopeRef.current) === JSON.stringify(askScope)) {
          inlineQuestion.current = row.text; setInlineAnswer(answer)
        }
      } else {
        setNotice('This view is read-only. Open Money chat to record a payment.')
      }
    } catch (err) {
      if (live.current && (!abort.signal.aborted || timedOut)) trackUsage('assistant_failed')
      if (live.current && moneyConsentEnabled(consentKey,defaultOn)) setFailure({row,scope:askScope,dashboard:fromDashboard,batch,
        message:batch ? 'Couldn’t verify the draft list. Retry without reading your message again.' : err instanceof AgentUnavailable && err.reason==='capacity'?'The assistant is at capacity. Your message is here; retry later or enter the details manually.':timedOut || err instanceof AgentUnavailable && err.reason==='timeout'?'The assistant took too long. Your message is still here.':abort.signal.reason==='connection-lost'?'Connection interrupted. Your message is still here.':abort.signal.aborted?'Stopped. Your message is still here.':'The assistant couldn’t finish. Your message is still here.'})
    } finally {
      window.clearTimeout(timer); controllers.current.delete(row.id)
      if (live.current) setWork(v => { const n = { ...v }; delete n[row.id]; return n })
    }
  }
  async function applyAccountReply(row:DiaryRow,account:CaptureContext['accounts'][number],original:string) {
    if(postingLock.current || !connected) return
    postingLock.current=true;setPosting(true);setError('')
    try {
      const d=resumeDraft(row)
      update(await patchDiary(row,'pending',{...(row.draft as object),paymentAccountReviewed:true,value:{...d,account:account.name,sourceAccountId:account.id}},null))
      if(live.current){setText(current=>current===original?'':current);setNotice(d.kind==='credit'?'Receiving account selected. Review and save the refund.':'Payment account selected. Review and save the expense.')}
    } catch {setError('Couldn’t update that draft. Your reply is still here.');reload()}
    finally {postingLock.current=false;setPosting(false);setReplyChoices([])}
  }
  async function send(original = text) {
    if (!original.trim() || original.length>2000 || postingLock.current || !connected) return
    // A bare saved account name can answer just the latest outstanding question.
    // Never attach a reply across a report, upload, or several possible drafts.
    if(!dashboard && view==='recent' && original===text && !clarification && !loading) {
      const waiting=rows.filter(row=>{const d=resumeDraft(row);return row.status==='pending' && (d.kind==='debit'||(d.kind==='credit' && isRefundDescription(d.merchant))) && d.amountPaise>0 && d.sourceAccountId==null})
      if(waiting.length && waiting[0]===rows[0]) {
        const matches=waiting.flatMap(row=>accountReplies(original,isCardPurchase(resumeDraft(row)) ? context.accounts.filter(a=>a.kind==='credit_card') : context.accounts).map(account=>({row,account})))
        if(waiting.length===1 && matches.length===1) {await applyAccountReply(matches[0].row,matches[0].account,original);return}
        if(matches.length) {setReplyChoices(matches);return}
      }
    }
    if (!sendAttempt.current || sendAttempt.current.text !== original) sendAttempt.current = { id: crypto.randomUUID(), text: original }
    postingLock.current = true; setPosting(true); setDeliveryFailed(false); setError(''); setNotice('')
    const id = sendAttempt.current.id
    try {
      const row = await addDiary(id, original)
      if (!live.current) return
      trackUsage(dashboard ? 'dashboard_question_sent' : 'chat_sent')
      sendAttempt.current = null; setText(current => current === original ? '' : current); setClarification(''); setPendingOnly(false); viewport.jump(); update(row)
      setNotice('Message sent.'); setInlineAnswer(null)
      // A delivery retry can return the same note after another tab already reviewed it.
      if (consent && provider && row.status === 'pending' && row.draft == null) void run(row, dashboard ? scope : initialScope(), dashboard)
    } catch {
      if (live.current) setDeliveryFailed(true)
    } finally { postingLock.current = false; if (live.current) setPosting(false) }
  }
  async function finishReceiptPlan(parent:DiaryRow){
    if(!live.current) throw new Error('Unavailable')
    update(parent)
    if(parent.status==='answered') return // previous completion acknowledgement was lost
    const drafts=isReceiptPlan(parent.draft) ? checkedReceiptLegs(parent.draft.legs,context) : null
    if(parent.status!=='pending' || !drafts) throw new Error('Unverified plan')
    let unsaved=0
    for(const [index,draft] of drafts.entries()){
      if(!live.current) throw new Error('Unavailable')
      const row=await addDiary(await batchChildId(parent.id,index),draft.sourceText)
      if(!live.current) throw new Error('Unavailable')
      const ready=row.status==='pending' && row.version===1 && row.draft==null
        ? await patchBatchRow(row,'pending',{format:'review-v1',receiptParent:parent.id,value:draft},null) : row
      if(!live.current) throw new Error('Unavailable')
      // Never resurrect a transfer already confirmed, edited or skipped on another device.
      if(ready.status==='pending' && resumeDraft(ready).kind!=='transfer') throw new Error('Unverified transfer')
      update(ready)
      if(ready.status==='pending') unsaved++
    }
    const reply=drafts.length===1?'Transfer draft prepared.':'Two transfer drafts prepared.'
    const completed=await patchBatchRow(parent,'answered',null,reply)
    if(!live.current) throw new Error('Unavailable')
    if(completed.status!=='answered') throw new Error('Refresh the repayment review')
    update(completed)
    setPendingOnly(false);viewport.jump()
    setNotice(unsaved===drafts.length
      ? (unsaved===1?'Transfer draft ready to review. Nothing saved yet.':'Two transfer drafts ready to review. Nothing saved yet.')
      : 'Repayment preparation completed. Previously reviewed entries were not changed.')
  }
  async function prepareReceiptTransfers(id:string,drafts:TransactionDraft[]){
    if (!connected || dashboard || postingLock.current || !live.current || !drafts.every(d=>d.kind==='transfer')) throw new Error('Unavailable')
    const legs=drafts.map(({sourceAccountId,destinationAccountId,account,destinationAccount,amountPaise,occurredAt})=>
      ({sourceAccountId,destinationAccountId,account,destinationAccount,amountPaise,occurredAt}))
    if(!checkedReceiptLegs(legs,context)) throw new Error('Invalid transfer')
    postingLock.current=true;setPosting(true)
    try {
      const shell=await addDiary(receiptParentId(id),receiptParentText)
      if(!live.current) throw new Error('Unavailable')
      const parent=shell.status==='pending' && shell.version===1 && shell.draft==null
        ? await patchBatchRow(shell,'pending',{format:receiptFormat,legs},null) : shell
      await finishReceiptPlan(parent)
      if(live.current){setText(current=>current===text?'':current);setClarification('')}
    } finally {postingLock.current=false;if(live.current)setPosting(false)}
  }
  async function resumeReceipt(parent:DiaryRow){
    if(!connected || dashboard || postingLock.current || !live.current) return
    postingLock.current=true;setPosting(true);setError('')
    try {await finishReceiptPlan(parent)}
    catch {if(live.current)setError('Couldn’t finish preparing this repayment. Reconnect and continue this same plan.')}
    finally {postingLock.current=false;if(live.current)setPosting(false)}
  }
  async function perform(action: () => Promise<DiaryRow>, original: DiaryRow, confirmed = false) {
    try {
      const saved = await action()
      update(saved); setEditing(null); setNotice(confirmed ? savedLabel(saved.draft) : 'Draft saved for later.')
      if (confirmed) { if(saved.status==='confirmed' && saved.receipt_id) trackUsage('entry_saved'); setChangedLedger(n => n + 1); onConfirmed() }
    } catch (err) {
      if(err instanceof PossibleDuplicate) throw err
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
    setText(previous + (previous.includes('\n')?'\n':' ')); setClarification(question)
    input.current?.focus()
  }
  async function saveReviewed(row:DiaryRow,draft:TransactionDraft) {
    try { await perform(()=>confirmDiary(row,draft),row,true) }
    catch(err) {
      if(!(err instanceof PossibleDuplicate)) throw err
      setError('');setDuplicate({row,draft,existing:err.existing})
    }
  }
  async function resolveDuplicate(separate:boolean) {
    if(!duplicate || duplicateLock.current || !connected)return
    duplicateLock.current=true;setPosting(true);setError('')
    const {row,draft}=duplicate
    try {
      await perform(()=>separate ? confirmDiary(row,draft,true) : patchDiary(row,'cancelled',null,null),row,separate)
      setDuplicate(null);setNotice(draft.kind==='credit' ? (separate?'Separate refund saved.':'Kept the existing refund. No new refund added.') : (separate?'Separate payment saved.':'Kept the existing expense. No new payment added.'))
    } catch {setDuplicate(null);setEditing(null);reload();setError('Couldn’t verify that change. Check the draft before retrying.')}
    finally {duplicateLock.current=false;setPosting(false)}
  }
  if(listReview && !dashboard) return <MoneyListReview key={listReview.parentId} {...listReview} ctx={context} connected={connected} restore={resumeDraft}
    onRow={update} onLedger={()=>{setChangedLedger(n=>n+1);onConfirmed()}} onReceipt={openReceipt}
    onBack={row=>{if(row){update(row);viewport.remember(row.id)}setListReview(null)}}/>
  if(duplicate && !dashboard) return <section className="money-workspace money-match"><header className="money-heading"><h1>Already recorded?</h1>
    <p>You already have a {duplicate.draft.kind==='credit'?'refund':'payment'} with this amount, account and date.</p></header>
    <div className="money-entry"><div className="money-entry-heading"><h2>{duplicate.existing.label}</h2><strong>{formatMoney(duplicate.draft.amountPaise)}</strong></div>
    <p className="money-muted">{duplicate.draft.account} · <time dateTime={duplicate.draft.occurredAt}>{duplicate.draft.occurredAt}</time></p></div>
    <p>Is <strong>{duplicate.draft.merchant}</strong> {duplicate.draft.kind==='credit'?'this refund or a separate refund?':'this payment or a separate purchase?'}</p><div className="money-actions">
      <button disabled={posting||!connected} onClick={()=>void resolveDuplicate(false)}>Same {duplicate.draft.kind==='credit'?'refund':'payment'} · keep existing</button>
      <button disabled={posting||!connected} onClick={()=>void resolveDuplicate(true)}>Separate {duplicate.draft.kind==='credit'?'refund':'payment'} · save both</button>
      <button disabled={posting} onClick={()=>{setEditing({row:duplicate.row,draft:duplicate.draft});setDuplicate(null)}}>Back to review</button></div></section>
  if (editing && !dashboard) return <QuickAddPage key={editing.row.id} members={members} onAccountChanged={onAccountChanged}
    diaryReview={{ initial: editing.draft, close: () => setEditing(null), keep: d => perform(() => patchDiary(editing.row, 'pending', { format: 'review-v1', value: d, ...(d.sourceAccountId != null ? {paymentAccountReviewed:true} : {}) }, null), editing.row) }}
    onConfirm={d => saveReviewed(editing.row,d)} />
  const switchView = () => {setView(view === 'recent' ? 'archive' : 'recent');setPendingOnly(false);setQuery('');setTypedQuery('');setError('');setNotice('')}
  const secondaryLinks = <footer className="money-foot"><AppLink to="/transactions">All transactions</AppLink><AppLink to="/shared">Shared balances</AppLink><AppLink to="/add">Add a transaction</AppLink><AppLink to="/settings">Accounts &amp; settings</AppLink></footer>
  const optIn = <details className="money-options" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open=false}} onKeyDown={e=>{if(e.key==='Escape'){e.currentTarget.open=false;e.currentTarget.querySelector('summary')?.focus()}}}>
    <summary title="Chat options" aria-label="Chat options"><Ellipsis size={22} aria-hidden="true"/></summary>
    <div className="money-options-panel"><strong>Chat preferences</strong>
    {!dashboard && <div className="money-actions"><button onClick={e=>{e.currentTarget.closest('details')!.open=false;switchView()}}>{view==='recent'?'Archive':'Recent chat'}</button><button onClick={e=>{e.currentTarget.closest('details')!.open=false;setError('');reload()}}>Refresh chat history</button></div>}
    {!dashboard && secondaryLinks}
    {canShowSkipped && <label><input type="checkbox" checked={showSkipped} onChange={e=>setShowSkipped(e.target.checked)}/>Show skipped messages</label>}
    {provider && <><label><input type="checkbox" checked={consent} onChange={e => {
      if (!e.target.checked) controllers.current.forEach(c => c.abort())
      if (!setMoneyConsent(consentKey, e.target.checked)) setError('This browser couldn’t save your assistant preference. The assistant is off on this page.')
    }} /> Use the assistant in this browser</label>
    <p>{agentStatus?.provider} reads messages you send and the selected month. For drafts, it also receives account names, types, IDs and category labels. Only you can confirm a transaction.</p></>}</div>
  </details>
  const tools = <MoneyAssistantPanel scope={dashboard ? scope : initialScope()} openReceipt={openReceipt}
    chatState={provider ? consent?'available':'off' : statusFailed ? 'unknown' : agentStatus ? 'disabled' : 'checking'} version={changedLedger}/>
  const limitedChatText = !agentStatus
    ? statusFailed ? 'Couldn’t connect to the assistant.' : 'Connecting to the assistant…'
    : !provider ? 'Custom questions aren’t available for this account. You can still log payments.'
    : !consent ? 'To ask a question, enable the assistant in Chat options.' : null
  const composer = (attachment?: AttachmentControls) => {
    const tooLong=text.length>(attachment?.send?1200:2000)
    return <>{clarification && <p className="money-muted">Add the missing detail, then send: {clarification}</p>}
    {tooLong && <p id="chat-length-warning" role="alert">Your full text is still here. Shorten it to {attachment?.send?'1,200':'2,000'} characters before sending.</p>}
    {limitedChatText && <small className="money-muted" id="chat-assistant-limit">{limitedChatText}
      {statusFailed && <button className="money-tools-link" type="button" onClick={checkAssistant}>Retry assistant</button>}</small>}
    {!!replyChoices.length && <div className="money-actions" aria-label="Choose the matching draft and account"><p>Which payment did you mean?</p>
      {replyChoices.map(({row,account})=><button key={row.id+':'+account.id} type="button" disabled={posting||!connected}
        onClick={()=>void applyAccountReply(row,account,text)}>{row.text} · {account.name}</button>)}</div>}
    {posting && <p className="money-muted" role="status">Sending message…</p>}
    {deliveryFailed && <p className="money-warning" role="alert">Couldn’t verify delivery. Retry the same message; it won’t be added twice.
      {' '}<button type="button" disabled={!connected || !!attachment?.busy || !!attachment?.send || sendAttempt.current?.text !== text} onClick={()=>void send()}>Retry send</button></p>}
    <form className="money-compose" onSubmit={e => { e.preventDefault(); if (!connected || posting || attachment?.busy || tooLong) return; if(attachment?.send) attachment.send(); else void send() }}>
    {attachment?.picker}
    <label className="sr-only" htmlFor="money-input">{dashboard ? 'Ask about this view' : provider && consent ? 'Payment or question' : 'Payment details'}</label>
    <textarea id="money-input" aria-describedby={tooLong?'chat-length-warning':limitedChatText?'chat-assistant-limit':undefined} name="message" ref={input} rows={Math.min(3,Math.max(1,text.split('\n').length))} placeholder={dashboard ? 'Ask about this view…' : provider && consent ? 'Try “65 chai”…' : 'What did you pay for?'} value={text} autoComplete="off"
      onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode!==229) {e.preventDefault();if (connected && !posting && !attachment?.busy && (!dashboard || consent)) e.currentTarget.form?.requestSubmit()} }} onChange={e => {setText(e.target.value);setReplyChoices([])}} />
    <button className="money-send" aria-label={attachment?.send ? 'Send screenshot' : dashboard ? 'Send question' : 'Send message'} disabled={!connected || posting || tooLong || attachment?.busy || (!attachment?.send && !text.trim()) || (dashboard && !consent)}><ArrowUp size={20} aria-hidden="true"/></button>
  </form></>}
  function retryAssistant(rowId?: string) {
    if (!failure || failure.dashboard !== dashboard || (rowId!=null && failure.row.id!==rowId) || !consent || !provider) return null
    if (dashboard && JSON.stringify(scope) !== JSON.stringify(failure.scope)) return null
    return <div className="money-warning" role="alert"><p>{failure.message}</p><button type="button" disabled={!connected} onClick={()=>void run(failure.row,failure.scope,failure.dashboard,failure.batch)}>{failure.batch?'Retry preparing drafts':'Retry assistant'}</button></div>
  }
  const progress = (id:string,label:string) => <div key={id} className="money-actions"><span role="status">{label}</span><button type="button" onClick={()=>controllers.current.get(id)?.abort()}>Stop</button></div>
  // Show the action near the newest child as well as the original message.
  // With a long paste the original message may be on an older history page.
  const listActionAt=new Map<string,string>(), seenLists=new Set<string>()
  if(view==='recent' && !dashboard) for(const r of visibleRows){
    const d=r.draft
    if (r.status==='answered' && isAgentBatch(d)){listActionAt.set(r.id,r.id);continue}
    if(!d || typeof d!=='object' || !('listReviewV1' in d) || d.listReviewV1!==true || !('batchParent' in d) || typeof d.batchParent!=='string' || seenLists.has(d.batchParent))continue
    const parent=rows.find(x=>x.id===d.batchParent)
    if(!parent || parent.status==='answered' && isAgentBatch(parent.draft)){listActionAt.set(r.id,d.batchParent);seenLists.add(d.batchParent)}
  }
  return <div ref={viewport.frame} className={'money-workspace'+(!dashboard && view==='recent' ? ' money-chat-frame'+(viewport.pageFlow?' money-chat-page-flow':'') : '')}>
    <header className="money-heading"><div className="money-heading-row"><h1>{dashboard ? 'Dashboard' : view === 'archive' ? 'Chat archive' : 'Money chat'}</h1>
      {!dashboard && view==='recent' && (!!pendingCount || pendingOnly) && <button className="money-tools-link" aria-pressed={pendingOnly} onClick={()=>setPendingOnly(v=>!v)}>{pendingOnly?'All messages':`Drafts (${pendingCount}${more?'+':''})`}</button>}
      {optIn}</div>
      {!dashboard && <p>{view === 'archive' ? 'Older conversations stay here. Nothing is deleted after 30 days.' : 'Log a payment or ask about your money.'}</p>}</header>
    {!dashboard && view==='recent' && viewport.pageFlow && <button type="button" className="money-tools-link" onClick={viewport.jump}>Jump to message box ↓</button>}
    {error && <p role="alert" className="money-warning">{error} <button onClick={()=>{setError('');reload()}}>Refresh chat</button></p>}
    <p role="status" aria-atomic="true" className="sr-only">{notice}</p>
    {dashboard ? <MoneyDashboard scope={scope} setScope={s => { setScope(s); setInlineAnswer(null) }} ctx={context} refresh={changedLedger} onOpen={openReceipt}>
      {tools}{statusFailed && <button type="button" className="money-tools-link" onClick={checkAssistant}>Retry assistant</button>}{provider && consent && composer()}{Object.entries(work).map(([id,s])=>progress(id,s))}{retryAssistant()}{inlineAnswer && <><Answer card={inlineAnswer} open={openReceipt}/>{inlineAnswer.kind === 'clarify' && <button disabled={!!text.trim()} onClick={()=>addDetail(inlineQuestion.current,inlineAnswer.text)}>Add a detail</button>}</>}
    </MoneyDashboard> : <>
      <div ref={viewport.history} onScroll={viewport.track} className={view==='recent'?'money-chat-scroll':undefined} role="region" aria-label={pendingOnly?'Unsaved drafts':'Conversation history'} tabIndex={0}>
      {view==='archive' && <button className="money-tools-link" onClick={switchView}>Back to recent messages</button>}
      {view === 'recent' && <details className="money-companion"><summary>Reports from your ledger</summary>{tools}</details>}
      {view === 'archive' && <form className="money-compose" onSubmit={e => { e.preventDefault(); setQuery(typedQuery.trim()) }}>
        <input aria-label="Search archive" placeholder="Search older conversations…" value={typedQuery} onChange={e=>setTypedQuery(e.target.value)} maxLength={120}/><button>Search</button></form>}
      {loading && <p role="status">Loading messages…</p>}
      {!visibleRows.length && !loading && !error && <div className="money-empty"><span aria-hidden="true">✳</span><h2>{pendingOnly ? 'No drafts in these messages' : view === 'archive' ? 'No matching messages' : 'Your next purchase starts here.'}</h2><p>{pendingOnly ? (more?'Load older messages to check earlier drafts.':'Every message here has been reviewed.') : view === 'archive' ? 'Completed conversations older than 30 days move here.' : provider && consent ? 'Try “65 chai from Cash”. Check the amount and payment account, then tap Save.' : 'Type what you paid, then choose Add transaction details.'}</p></div>}
      {more && <Button variant="ghost" disabled={loading} onClick={() => void moreRows()}>Load older messages</Button>}
      <div className="money-stream">{timeline.map((row,i) => {
        const sent = indiaTimestamp(row.created_at)
        return <article className="money-turn" key={row.id} id={'money-turn-'+row.id} tabIndex={-1}>
        {sent && (!i || sent.date!==indiaTimestamp(timeline[i-1].created_at)?.date) && <p className="money-day">{sent.date} · IST</p>}
        <div className="money-user"><p>{row.text}</p>{sent && <time className="money-sent" dateTime={row.created_at} aria-label={'Sent '+sent.full} title={'Sent '+sent.full}>{sent.time}</time>}</div>
        <div className="money-reply">
          {row.status === 'confirmed' ? <SavedEntry row={row} ctx={context} open={openReceipt}/>
          : row.status === 'cancelled' ? <small className="money-muted">Skipped</small>
          : row.status === 'answered' && isAnswer(row.draft) ? <><Answer card={row.draft} open={openReceipt} accounts={context.accounts} savedAt={row.updated_at}/>
            {view === 'recent' && row.draft.kind === 'clarify' && <button disabled={!!text.trim()} onClick={()=>addDetail(row.text,row.reply || 'What detail would you add?')}>Add a detail</button>}</>
          : row.status==='pending' && isReceiptPlan(row.draft) ? <div className="money-entry">
              {checkedReceiptLegs(row.draft.legs,context)
                ? <><p>Your repayment details are saved. Continue preparing the same transfer drafts without uploading the screenshot again.</p>
                  <button type="button" disabled={!connected || posting} onClick={()=>void resumeReceipt(row)}>Continue preparing repayment</button></>
                : <p>This repayment plan can’t be verified against your current accounts. Check Accounts &amp; cards and review any existing transfer drafts. No new drafts will be created from this plan.</p>}
            </div>
          : row.status==='pending' && row.draft==null && isReceiptShell(row) ? <p>The repayment details didn’t finish uploading. No transfers were prepared from this request. Reattach the screenshot to start again.</p>
          : row.status === 'pending' && isAgentBatch(row.draft) ? <div className="money-entry">
            {batchProgress[row.id] ? <p role="status">{batchProgress[row.id]}</p> : <>
              <p>Preparing {row.draft.items.length} separate drafts hasn’t finished. Your original message and review details are here.</p>
              <button type="button" disabled={!connected} onClick={()=>{if(isAgentBatch(row.draft)) void prepareBatch(row,row.draft)}}>Continue preparing drafts</button></>}
          </div>
          : row.status === 'pending' && isUnverifiedLine(row.draft) ? <div className="money-entry">
              <p>I couldn’t verify this line. The other purchases can be saved separately.</p>
              <button type="button" onClick={()=>{const day=isUnverifiedLine(row.draft) && row.draft.sharedDay; const draft=emptyDraft(row); viewport.remember(row.id);setEditing({row,draft:{...draft,occurredAt:day || '',merchant:''}})}}>Review this line</button>
              <button type="button" disabled={!connected || posting} onClick={()=>void perform(()=>patchDiary(row,'cancelled',null,null),row).catch(()=>setError('Couldn’t skip this line. Try again.'))}>Skip this line</button>
            </div>
          : row.status === 'pending' && row.draft == null && isBatchChildId(row.id) ? <p>{row.text.startsWith('Card bill repayment:')?'Part of a card repayment.':'Part of a purchase list.'} Continue preparing drafts from the original message.</p>
          : row.status === 'pending' ? work[row.id] ? progress(row.id,work[row.id])
          : <MoneyPendingEntry key={row.version} id={row.id} draft={resumeDraft(row)} stored={row.draft} ctx={context} connected={connected}
              onAccountChanged={onAccountChanged}
              onEdit={draft=>{viewport.remember(row.id);setError('');setEditing({row,draft})}}
              onSave={draft=>saveReviewed(row,draft)}
              onSkip={async()=>{update(await patchDiary(row,'cancelled',null,null));setNotice('Skipped.');input.current?.focus({preventScroll:true})}}
              onRetry={consent && provider && !row.draft && failure?.row.id!==row.id ? ()=>void run(row,initialScope(),false) : undefined}/>
          : <p>{row.reply || 'This reply is unavailable.'}</p>}
          {listActionAt.has(row.id) && <button type="button" disabled={!connected} onClick={()=>{
            viewport.remember(row.id);setListReview({parentId:listActionAt.get(row.id)!,cached:rows})
          }}>Review purchases together</button>}
          {row.status==='pending' && retryAssistant(row.id)}
          {traces[row.id] && <details className="money-request-details"><summary>Request details</summary>
            <p>{traces[row.id].status === 'running' ? 'Last update from the server' : 'Server result: '+traces[row.id].status} · {(traces[row.id].elapsed_ms/1000).toFixed(1)} s</p>
            <ol>{traces[row.id].steps.map((step,index)=><li key={index}>{stageName(step)} · {step.status} · {(step.duration_ms/1000).toFixed(1)} s</li>)}</ol>
            <small>Support reference: {traces[row.id].id}</small>
          </details>}
        </div>
      </article>})}</div></div>
      {view==='recent' && viewport.away && !viewport.pageFlow && <button type="button" className="money-jump" onClick={viewport.jump}>Jump to latest ↓</button>}
      {view === 'recent' && <div className="money-composer-area">{connected && consentKey && consent && agentStatus?.image_preview === true
        ? <MoneyScreenshot key={consentKey} consentKey={consentKey} defaultOn={defaultOn} provider={agentStatus.provider} text={text} accounts={context.accounts} onPrepareTransfers={prepareReceiptTransfers} onUse={s=>{setText(s);void send(s);input.current?.focus()}}>{composer}</MoneyScreenshot>
        : <ScreenshotUnavailable reason={!connected?'Reconnect to upload a screenshot.':!agentStatus?(statusFailed?'Screenshot availability could not be checked. Type your payment details instead.':'Checking whether screenshots are available…'):provider && agentStatus.image_preview && !consent?'To attach a screenshot, turn on the assistant in Chat options.':'Screenshot reading isn’t enabled for this account. You can type payment details instead.'}>{composer}</ScreenshotUnavailable>}</div>}
    </>}
    {dashboard && secondaryLinks}
  </div>
}
