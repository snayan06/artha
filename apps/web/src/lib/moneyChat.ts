import { openMoneyStream, request, toApiDraft } from './api'
import type { TransactionDraft } from '../types'

export type DiaryStatus = 'pending' | 'answered' | 'cancelled' | 'confirmed'
export interface DiaryRow {
  id: string; text: string; status: DiaryStatus; version: number; created_at: string; updated_at: string
  draft: unknown; reply: string | null; receipt_id: string | null
}
export type DiaryView = 'recent' | 'archive'
export type Scope = { month: string; category?: string; account_id?: string; search?: string }
export type EntrySource = { id: string; label: string; amount_paise: number }
export type PreviousReport = {operation:ReportQuestion; scope:Scope}
export type AnswerCard = { kind: 'answer' | 'clarify'; title: string; text: string; rows: EntrySource[]; source_count?: number; amount_paise?: number | null; operation?:ReportQuestion; scope?:Scope; scope_label?:string; calculated_at?:string; destination?:'balances'; surface?:'dashboard'|'chat' }
export type AgentDraft = { kind: 'draft'; title: string; text: string; draft: { kind: 'expense' | 'income' | 'transfer'; amount_paise: number; description: string; occurred_on: string; account_id?: string | null; to_account_id?: string | null; category?: string | null; tags?: string[] }}
export type AgentResult = AnswerCard | AgentDraft
export type ReportQuestion = 'spending' | 'income' | 'merchants' | 'compare' | 'refunds'
export type AgentStatus = { configured: boolean; private_reports: boolean; provider: string; model: string; image_preview?: boolean; default_on?: boolean }
export type Overview = {
  month: string; income_paise: number; spend_paise: number; income_count: number; expense_count: number
  merchants: Array<{ label: string; amount_paise: number; source_count: number }>
  categories?: Array<{ label: string; amount_paise: number; source_count: number }>
  entries: Array<EntrySource & { kind: string; category: string; occurred_on: string }>
  source_count: number; has_more: boolean
}
const base = '/api/v1/money-chat'
const body = (method: string, value: object) => ({ method, body: JSON.stringify(value) })

export function listDiary(view: DiaryView, q: string, cursor?: DiaryRow) {
  return request<{ items: DiaryRow[]; has_more: boolean }>(base + '/messages/search', body('POST', {
    view, q, limit: 30, ...(cursor ? { before: cursor.created_at, before_id: cursor.id } : {})
  }))
}
export function addDiary(id: string, text: string) {
  return request<DiaryRow>(base + '/messages', body('POST', { id, text }))
}
export function patchDiary(row: DiaryRow, status: Exclude<DiaryStatus, 'confirmed'>, draft: unknown, reply: string | null) {
  return request<DiaryRow>(base + '/messages/' + encodeURIComponent(row.id), body('PATCH', { version: row.version, status, draft, reply }))
}
export function confirmDiary(row: DiaryRow, draft: TransactionDraft) {
  // The ledger stores expense tags inside the reviewed metadata envelope.
  const reviewed: TransactionDraft = draft.kind === 'debit' && !draft.metadata && draft.tags?.some(t => t.selected)
    ? {...draft,metadata:{version:1,evidence:{},attributes:[]}} : draft
  return request<DiaryRow>(base + '/messages/' + encodeURIComponent(row.id) + '/confirm', body('POST', { version: row.version, draft: toApiDraft(reviewed) }))
}
export const getDiary = (id: string) => request<DiaryRow>(base + '/messages/' + encodeURIComponent(id))
export const getMoneyAgentStatus = () => request<AgentStatus>(base + '/agent/status')
export async function getPrivateReport(question: ReportQuestion, scope: Scope): Promise<AnswerCard> {
  const result = await request<unknown>(base + '/assistant/report', body('POST', { question, scope }))
  if (!isAnswer(result)) throw new Error('The report could not be verified.')
  return result
}
export const getMoneyOverview = (scope: Scope & { kind?: 'income' | 'expense'; merchant?: string }, offset = 0) =>
  request<Overview>(base + '/overview', body('POST', { ...scope, offset }))
export function indiaDate(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Kolkata' }).format(now)
}
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const safePaise = (v: unknown): v is number => Number.isSafeInteger(v)
const source = (v: unknown): v is EntrySource => object(v) && typeof v.id === 'string' && typeof v.label === 'string' && safePaise(v.amount_paise)
const validScope = (v:unknown):boolean => object(v) && typeof v.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v.month) &&
  ['category','account_id','search'].every(k=>v[k]==null || typeof v[k]==='string')

export function isAnswer(v: unknown): v is AnswerCard {
  return object(v) && (v.kind === 'answer' || v.kind === 'clarify') && typeof v.title === 'string' && typeof v.text === 'string' &&
    Array.isArray(v.rows) && v.rows.every(source) && (v.amount_paise == null || safePaise(v.amount_paise)) &&
    (v.scope_label == null || typeof v.scope_label === 'string') && (v.calculated_at == null || typeof v.calculated_at === 'string') &&
    (v.scope == null || validScope(v.scope))
}
export function previousReport(card:unknown):PreviousReport | undefined {
  if (!isAnswer(card) || card.kind!=='answer' || !card.scope || !card.operation || !['spending','income','merchants','compare','refunds'].includes(card.operation)) return
  const {month,category,account_id,search}=card.scope
  return {operation:card.operation,scope:{month,...(category?{category}:{}),...(account_id?{account_id}:{}),...(search?{search}:{})}}
}
export function priorChatReport(rows:DiaryRow[],current:DiaryRow): PreviousReport | undefined {
  const prior=rows.find(r=>r.id!==current.id && (r.created_at<current.created_at || (r.created_at===current.created_at && r.id<current.id)))
  return prior?.status==='answered' && isAnswer(prior.draft) && prior.draft.surface==='chat' ? previousReport(prior.draft) : undefined
}
function isAgentDraft(v: unknown): v is AgentDraft {
  if (!object(v) || v.kind !== 'draft' || typeof v.text !== 'string' || typeof v.title !== 'string' || !object(v.draft)) return false
  const d = v.draft
  return ['expense','income','transfer'].includes(String(d.kind)) && safePaise(d.amount_paise) &&
    typeof d.description === 'string' && typeof d.occurred_on === 'string' &&
    (d.tags == null || (Array.isArray(d.tags) && d.tags.every(t => typeof t === 'string')))
}
// Consume only completed typed events with the expected turn ID. Partial model text never becomes money.
export async function runMoneyAgent(id: string, message: string, scope: Scope, signal: AbortSignal, progress: (s: string) => void, provider?: string, prior?:PreviousReport): Promise<AgentResult> {
  const res = await openMoneyStream({ turn_id: id, message, scope, allow_private_model: true, expected_provider: provider,...(prior?{previous_report:prior}:{}) }, signal)
  const reader = res.body?.getReader()
  if (!reader) throw new Error('No response stream.')
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      if (buffer.length > 131072) throw new Error('Response too large.')
      let boundary: RegExpExecArray | null
      while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
        const frame = buffer.slice(0, boundary.index)
        buffer = buffer.slice(boundary.index + boundary[0].length)
        const lines = frame.split(/\r?\n/), type = lines.find(l => l.startsWith('event:'))?.slice(6).trim()
        const raw = lines.filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n')
        if (!raw) continue
        const item: unknown = JSON.parse(raw)
        if (!object(item) || item.turn_id !== id) throw new Error('Mismatched assistant response.')
        if (type === 'progress' && typeof (item.text ?? item.message) === 'string') progress(String(item.text ?? item.message))
        if (type === 'error') throw new Error('The assistant could not finish. Your original note is safe.')
        if (type === 'result') {
          const result = item.result ?? item
          if (isAnswer(result) || isAgentDraft(result)) return result
          throw new Error('Unverified assistant response.')
        }
      }
      if (done) throw new Error('The assistant disconnected. Your note is safe.')
    }
  } finally { await reader.cancel().catch(() => undefined) }
}
