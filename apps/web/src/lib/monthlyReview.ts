import { request } from './api'

export type ReviewKind = 'expense'|'income'|'refund'|'refund_needs_review'|'card_repayment'|'transfer'|'settlement_in'|'settlement_out'
export type ReviewEntry = {
  id:string; date:string; kind:ReviewKind; label:string; account:string; destination_account:string|null
  amount_paise:number; personal_share_paise:number|null
}
export type MonthlyReport = {
  month:string; purchase_count:number; spend_paise:number; income_paise:number; refund_paise:number; card_repaid_paise:number
  categories:{label:string;amount_paise:number;entries:ReviewEntry[]}[]; other_activity:ReviewEntry[]
}
export type MonthlyStory = {
  mode:'analyst'|'calculated'; paragraphs:{text:string;entries:string[]}[]
  previous_spend_paise:number|null; previous_purchase_count:number|null; comparison_available:boolean
}
export async function readMonthlyStory(month:string, signal:AbortSignal):Promise<MonthlyStory> {
  const v=await request<unknown>('/api/v1/money-chat/monthly-story?month='+encodeURIComponent(month),{method:'POST',signal,cache:'no-store'})
  if (!object(v) || (v.mode!=='analyst' && v.mode!=='calculated') || !Array.isArray(v.paragraphs)
    || !v.paragraphs.every(p=>object(p) && typeof p.text==='string' && Array.isArray(p.entries) && p.entries.every(id=>typeof id==='string'))
    || typeof v.comparison_available!=='boolean'
    || ![v.previous_spend_paise,v.previous_purchase_count].every(n=>nonnegative(n) || (!v.comparison_available && n===null))) {
    throw new Error('Invalid monthly story')
  }
  return v as MonthlyStory
}
const object = (v:unknown):v is Record<string,unknown> => typeof v==='object' && v!==null
const nonnegative = (n:unknown):n is number => typeof n==='number' && Number.isSafeInteger(n) && n>=0
const kinds = new Set(['expense','income','refund','refund_needs_review','card_repayment','transfer','settlement_in','settlement_out'])
const row = (v:unknown):v is ReviewEntry => object(v) && typeof v.id==='string' && typeof v.date==='string'
  && /^\d{4}-\d{2}-\d{2}$/.test(v.date) && typeof v.kind==='string' && kinds.has(v.kind)
  && typeof v.label==='string' && typeof v.account==='string' && (v.destination_account===null || typeof v.destination_account==='string')
  && nonnegative(v.amount_paise) && (['income','expense','refund','refund_needs_review'].includes(v.kind)?nonnegative(v.personal_share_paise):v.personal_share_paise===null)
export function validMonth(month:unknown,latest:string):month is string {
  return typeof month==='string' && /^(?:19|20)\d{2}-(?:0[1-9]|1[0-2])$/.test(month) && month<=latest
}
export function previousMonth(month:string) {
  const date=new Date(month+'-01T00:00:00Z')
  date.setUTCMonth(date.getUTCMonth()-1)
  return date.toISOString().slice(0,7)
}
export async function readReview(month:string, signal:AbortSignal):Promise<MonthlyReport> {
  const v=await request<unknown>('/api/v1/money-chat/monthly-review?month='+encodeURIComponent(month),{signal,cache:'no-store'})
  if(!object(v) || v.month!==month || ![v.purchase_count,v.spend_paise,v.income_paise,v.refund_paise,v.card_repaid_paise].every(nonnegative)
    || !Array.isArray(v.categories) || !v.categories.every(g=>object(g) && typeof g.label==='string' && nonnegative(g.amount_paise) && Array.isArray(g.entries) && g.entries.every(row))
    || !Array.isArray(v.other_activity) || !v.other_activity.every(row)) throw new Error('Invalid monthly report')
  return v as MonthlyReport
}
