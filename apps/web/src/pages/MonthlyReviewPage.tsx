import { useEffect, useState } from 'react'
import { CategoryLabel } from '../components/CategoryLabel'
import { indiaDate } from '../lib/moneyChat'
import { formatMoney } from '../lib/money'
import { previousMonth, readReview, validMonth, type MonthlyReport, type ReviewEntry } from '../lib/monthlyReview'
import { AppLink } from '../lib/router'
import './monthlyReview.css'

const monthName = new Intl.DateTimeFormat('en-IN',{month:'long',year:'numeric',timeZone:'Asia/Kolkata'})
const dayName = new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',timeZone:'Asia/Kolkata'})
const dateAtNoon=(date:string)=>new Date(date+'T12:00:00+05:30')
const kindName = {expense:'Purchase',income:'Income',refund:'Refund received',refund_needs_review:'Review refund · not counted as received',card_repayment:'Card bill payment',transfer:'Transfer',settlement_in:'Settlement received',settlement_out:'Settlement paid'}
function EntryList({rows}:{rows:ReviewEntry[]}) {
  return <ul className="review-rows">{rows.map(r=><li key={r.id}>
    <span>{r.label}<small>{dayName.format(dateAtNoon(r.date))} · {r.account}{r.destination_account && ' → '+r.destination_account}{r.kind!=='expense' && ' · '+kindName[r.kind]}</small></span>
    <strong>{formatMoney(r.personal_share_paise ?? r.amount_paise)}{r.personal_share_paise!==null && r.personal_share_paise!==r.amount_paise && <small>your share of {formatMoney(r.amount_paise)}</small>}</strong>
  </li>)}</ul>
}
function Entries({rows}:{rows:ReviewEntry[]}) {
  return <><EntryList rows={rows.slice(0,5)}/>{rows.length>5 && <details><summary>Show {rows.length-5} more</summary><EntryList rows={rows.slice(5)}/></details>}</>
}
export default function MonthlyReviewPage({initialMonth}:{initialMonth?:string}) {
  const today=indiaDate(), latest=today.slice(0,7)
  const [month,setMonth]=useState(()=>{
    const candidate=new URLSearchParams(window.location.search).get('month') ?? initialMonth
    return validMonth(candidate,latest)?candidate:previousMonth(latest)
  })
  const [version,setVersion]=useState(0)
  const [state,setState]=useState<{month:string;report?:MonthlyReport;failed?:boolean}|null>(null)
  const outcome=state?.month===month?state:null, report=outcome?.report
  const period=monthName.format(dateAtNoon(month+'-01'))
  function choose(value:string) {
    if (!validMonth(value,latest)) return
    setMonth(value)
  }
  useEffect(()=>{
    const url=new URL(window.location.href)
    url.searchParams.set('month',month)
    window.history.replaceState({...window.history.state,month},'',url)
    const controller=new AbortController()
    void readReview(month,controller.signal).then(report=>{ if(!controller.signal.aborted)setState({month,report}) })
      .catch(()=>{ if(!controller.signal.aborted)setState({month,failed:true}) })
    return ()=>controller.abort()
  },[month,version])
  const rows=Boolean(report && (report.purchase_count || report.other_activity.length))
  return <article className="monthly-review">
    <AppLink to="/money/dashboard" className="review-back">← Dashboard</AppLink>
    <header><h1>Monthly money review</h1><div className="review-period"><label>Report month<input aria-label="Report month" type="month" min="1900-01" max={latest} value={month} onChange={e=>choose(e.target.value)}/></label>
      <span>{month===latest?'Month to date through '+dayName.format(dateAtNoon(today)):'Completed month'} · India time</span></div></header>
    {!outcome && <p role="status">Reading confirmed entries for {period}…</p>}
    {outcome?.failed && <p role="alert">Could not load your report. <button onClick={()=>{setState(null);setVersion(v=>v+1)}}>Try again</button></p>}
    {report && !rows && <section><h2>No recorded activity for {period}</h2><p>No confirmed entries were found. This doesn’t mean you spent nothing.</p>{month!==latest && <button onClick={()=>choose(latest)}>View this month</button>}</section>}
    {report && rows && <>
      <section className="review-focus" aria-label="Recorded spending"><p>Your recorded spending</p><p className="review-amount">{formatMoney(report.spend_paise)}</p>
        <p>{report.purchase_count} {report.purchase_count===1?'purchase':'purchases'} · your share{report.categories[0] && ' · Largest category: '+report.categories[0].label}</p></section>
      <section><h2>Money in and out</h2><dl>{([['Income received',report.income_paise],['Purchases · your share',report.spend_paise],['Refunds received',report.refund_paise],['Card bills paid',report.card_repaid_paise]] as const).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{formatMoney(value)}</dd></div>)}</dl><p className="review-muted">Card repayments and transfers aren’t purchases. Refunds are shown separately.</p></section>
      {report.categories.length>0 && <section><h2>Purchases by category</h2>{report.categories.map(g=><section key={g.label}><h3><span><CategoryLabel name={g.label}/></span> <span>{formatMoney(g.amount_paise)}</span></h3><Entries rows={g.entries}/></section>)}</section>}
      {report.other_activity.length>0 && <section><h2>Other activity</h2><Entries rows={report.other_activity}/></section>}
      <footer>Based on your confirmed ledger, not bank feeds. Unsaved drafts and expected salary are excluded.</footer>
    </>}
  </article>
}
