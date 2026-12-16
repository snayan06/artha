const labels = {
  model_route: 'Understand the request', model_extract: 'Read the entries',
  model_check: 'Check the interpretation', ledger_context: 'Read your ledger context',
  ledger_day: 'Check existing transactions', ledger_report: 'Read the report',
  account_alias: 'Check payment names',
} as const
const states = ['running','done','timeout','capacity','failed','cancelled'] as const
type Status = typeof states[number]
type Step = {stage:keyof typeof labels; status:Status; start_ms:number; duration_ms:number}
export type MoneyTrace = {id:string; status:Status; elapsed_ms:number; steps:Step[]}
export const stageName = (s:Step) => labels[s.stage]
const obj=(v:unknown):v is Record<string,unknown>=>v!=null && typeof v==='object'
const ms=(v:unknown):v is number=>typeof v==='number' && Number.isSafeInteger(v) && v>=0 && v<=300_000
const state=(v:unknown):v is Status=>states.some(s=>s===v)
export function readMoneyTrace(v:unknown):MoneyTrace|undefined {
  if (!obj(v) || typeof v.id!=='string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v.id) || !state(v.status) || !ms(v.elapsed_ms) || !Array.isArray(v.steps) || v.steps.length>40) return
  const steps:Step[]=[]
  for (const s of v.steps) {
    if (!obj(s) || typeof s.stage!=='string' || !Object.hasOwn(labels,s.stage) || !state(s.status) || !ms(s.start_ms) || !ms(s.duration_ms)) return
    steps.push({stage:s.stage as keyof typeof labels,status:s.status,start_ms:s.start_ms,duration_ms:s.duration_ms})
  }
  return {id:v.id,status:v.status,elapsed_ms:v.elapsed_ms,steps}
}
