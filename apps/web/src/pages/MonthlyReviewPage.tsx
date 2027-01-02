import { useEffect, useRef, useState } from 'react'
import { CategoryLabel } from '../components/CategoryLabel'
import { indiaDate } from '../lib/moneyChat'
import { formatMoney } from '../lib/money'
import { request } from '../lib/api'
import { previousMonth, readMonthlyStory, readReview, validMonth, type MonthlyReport, type MonthlyStory, type ReviewEntry } from '../lib/monthlyReview'
import { AppLink, useRouter } from '../lib/router'
import './monthlyReview.css'

const monthName = new Intl.DateTimeFormat('en-IN',{month:'long',year:'numeric',timeZone:'Asia/Kolkata'})
const dayName = new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',timeZone:'Asia/Kolkata'})
const dateAtNoon=(date:string)=>new Date(date+'T12:00:00+05:30')
const periodName=(month:string)=>monthName.format(dateAtNoon(month+'-01'))
const kindName = {expense:'Purchase',income:'Income',refund:'Refund received',refund_needs_review:'Refund to check · not counted as received',card_repayment:'Card bill payment',transfer:'Transfer',settlement_in:'Settlement received',settlement_out:'Settlement paid'}

function Source({row}:{row:ReviewEntry}) {
  const {navigate}=useRouter()
  return <button className="review-source" onClick={()=>navigate('/transactions',{selectedTransactionId:row.id})}
    aria-label={'Open entry: '+row.label+', '+dayName.format(dateAtNoon(row.date))}>{row.label}</button>
}

function Entries({rows}:{rows:ReviewEntry[]}) {
  return <ul className="review-rows">{rows.map(r=><li key={r.id}>
    <span><Source row={r}/><small>{dayName.format(dateAtNoon(r.date))} · {r.account}{r.destination_account && ' → '+r.destination_account} · {kindName[r.kind]}</small></span>
    <strong>{formatMoney(r.personal_share_paise ?? r.amount_paise)}{r.personal_share_paise!==null && r.personal_share_paise!==r.amount_paise && <small>your share of {formatMoney(r.amount_paise)}</small>}</strong>
  </li>)}</ul>
}

function Download({path,label,disabled=false}:{path:string;label:string;disabled?:boolean}) {
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState('')
  async function download(){
    if(disabled || busy)return
    setBusy(true);setNotice('')
    try{
      const report=await request<{html:string;filename:string}>(path,{cache:'no-store'})
      if(typeof report.html!=='string' || !report.html || typeof report.filename!=='string')throw new Error('Invalid export')
      const url=URL.createObjectURL(new Blob([report.html],{type:'text/html;charset=utf-8'}))
      const a=document.createElement('a');a.href=url;a.download=report.filename;document.body.appendChild(a);a.click();a.remove()
      window.setTimeout(()=>URL.revokeObjectURL(url),30000);setNotice('Download requested. This file contains your private ledger data.')
    }catch{setNotice('Could not download the report. Please try again.')}
    finally{setBusy(false)}
  }
  return <div><button className="review-action" disabled={disabled||busy} onClick={()=>void download()}>{busy?'Preparing report…':label}</button>
    <p role="status">{notice}</p></div>
}
type RangeFindings={mode:'analyst'|'calculated';findings:{key:string;label:string;count:number;amount_paise:number;denominator_paise:number;entries:string[]}[]}
function RangeInsights({start,end}:{start:string;end:string}) {
  const {navigate}=useRouter()
  const pending=useRef<AbortController|null>(null)
  const [result,setResult]=useState<RangeFindings|null>(null),[status,setStatus]=useState<'idle'|'loading'|'failed'>('idle')
  useEffect(()=>()=>pending.current?.abort(),[])
  async function generate(){
    if(pending.current)return
    const c=new AbortController();pending.current=c;setStatus('loading');setResult(null)
    try {
      const data=await request<RangeFindings>('/api/v1/money-chat/review-insights?'+new URLSearchParams({start,end,allow_gemini:'true'}),{method:'POST',cache:'no-store',signal:c.signal})
      if(!c.signal.aborted){setResult(data);setStatus('idle')}
    }catch{if(!c.signal.aborted)setStatus('failed')}
    finally{if(pending.current===c)pending.current=null}
  }
  return <div><p>Gemini can select findings from calculated totals if it is enabled for your account.</p>
    <button className="review-action" disabled={status==='loading'} onClick={()=>void generate()}>Generate insights</button>
    {status==='loading' && <p role="status">Checking the selected dates…</p>}
    {status==='failed' && <p role="alert">Could not load insights for these dates. Please try again.</p>}
    {result && <section aria-label="Custom range insights"><h2>Insights for your date range</h2><p>{start} to {end} · {result.mode==='analyst'?'Selected by Gemini':'Calculated from your ledger'}</p>
      {!result.findings.length && <p>No findings for these dates.</p>}
      {result.findings.map(f=><details key={f.key}><summary>{f.label} · {formatMoney(f.amount_paise)}</summary>
        <p>{f.count} {f.count===1?'purchase':'purchases'} · {formatMoney(f.amount_paise)} of {formatMoney(f.denominator_paise)} recorded personal spending.</p>
        {f.entries.map((id,i)=><button key={id} className="review-action" onClick={()=>navigate('/transactions',{selectedTransactionId:id})}>View purchase {i+1}</button>)}
      </details>)}</section>}</div>
}
function ExportReview({month,today,hasRows}:{month:string;today:string;hasRows:boolean}) {
  const last=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).toISOString().slice(0,10)
  const [start,setStart]=useState(month+'-01'),[end,setEnd]=useState(last<today?last:today)
  const valid=!!start && !!end && start<=end && end<=today && Date.parse(end)-Date.parse(start)<=365*86400000
  return <section className="review-export"><h2>Keep a copy</h2><p>The HTML file contains private entries. No email is sent.</p>
    {hasRows && <Download path={'/api/v1/money-chat/monthly-story-export?month='+month} label="Download monthly HTML report"/>}
    <details><summary>Explore or export a custom date range</summary>
      <div className="review-period"><label>From<input type="date" value={start} max={end||today} onChange={e=>setStart(e.target.value)}/></label>
      <label>Through<input type="date" value={end} min={start} max={today} onChange={e=>setEnd(e.target.value)}/></label></div>
      {!valid && <p>Choose a valid range of up to 366 days, ending no later than today.</p>}
      {valid && (start!==month+'-01' || end!==(last<today?last:today)) && <RangeInsights key={start+'/'+end} start={start} end={end}/>}
      <Download path={'/api/v1/money-chat/review-export?'+new URLSearchParams({start,end})} label="Download date range as HTML" disabled={!valid}/>
    </details></section>
}

function ReportBody({report}:{report:MonthlyReport}) {
  const [story,setStory]=useState<MonthlyStory|null>(null)
  const [failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0)
  const month=report.month, period=periodName(month), previous=periodName(previousMonth(month))
  useEffect(()=>{
    const c=new AbortController()
    void readMonthlyStory(month,c.signal).then(result=>{if(!c.signal.aborted)setStory(result)})
      .catch(()=>{if(!c.signal.aborted)setFailed(true)})
    return ()=>c.abort()
  },[month,attempt])
  const ledger=[...report.categories.flatMap(g=>g.entries),...report.other_activity].sort((a,b)=>b.date.localeCompare(a.date))
  const byId=new Map(ledger.map(r=>[r.id,r]))
  const bills=report.other_activity.filter(r=>r.kind==='card_repayment')
  const sections=[['overview','Overview'],['compare','Compare'],['spending','Spending'],['bills','Card bills'],['checks','Checks'],['ledger','Ledger']]
  return <>
    <nav aria-label="Report sections">{sections.map(([id,label])=><a key={id} href={'#review-'+id}>{label}</a>)}</nav>
    <section id="review-overview" className="review-focus" aria-label="Recorded spending"><div>
      <p className="review-cap">Recorded spending</p><p className="review-amount">{formatMoney(report.spend_paise)}</p>
      <p>{report.purchase_count} {report.purchase_count===1?'purchase':'purchases'} · your share</p></div>
      <dl>{([['Income received',report.income_paise],['Refunds received',report.refund_paise],['Card bills paid',report.card_repaid_paise]] as const).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{formatMoney(value)}</dd></div>)}</dl></section>
    <section><h2>Your month in words</h2>
      {!story && !failed && <p role="status">Preparing your monthly story…</p>}
      {failed && <p role="status">The story is unavailable. Your recorded figures are below. <button onClick={()=>{setFailed(false);setAttempt(n=>n+1)}}>Retry story</button></p>}
      {story && <div className="review-box"><p className="review-cap">{story.mode==='analyst'?'Gemini analysis of recorded figures':'Calculated from your ledger'}</p>
        {story.paragraphs.length===0 && <p>No findings for this month.</p>}
        {story.paragraphs.map((p,i)=>{
          const sources=[...new Set(p.entries)].flatMap(id=>byId.has(id)?[byId.get(id)!]:[])
          return <div className="review-paragraph" key={i}><p>{p.text}</p>{sources.length>0 && <details><summary>Supporting entries ({sources.length})</summary><Entries rows={sources}/></details>}</div>
        })}</div>}
    </section>
    <section id="review-compare"><h2>Compared with {previous}</h2>
      {!story ? <p>{failed?'Comparison unavailable.':'Checking coverage…'}</p>
        : !story.comparison_available || story.previous_spend_paise===null ? <p className="review-note">There is not enough comparable data for both months. The records do not tell us whether spending rose or fell.</p>
        : <dl className="review-box">{[[period,report.spend_paise,report.purchase_count],[previous,story.previous_spend_paise,story.previous_purchase_count]] .map(([name,spend,count])=><div key={String(name)}><dt>{name} · {count} purchases</dt><dd>{formatMoney(Number(spend))}</dd></div>)}</dl>}
    </section>
    <section id="review-spending"><h2>Where the money went</h2>
      {!report.categories.length?<p>No recorded purchases.</p>:<div className="review-box">{report.categories.map(g=><details key={g.label} className="review-category">
        <summary><span><CategoryLabel name={g.label}/></span><strong>{formatMoney(g.amount_paise)}</strong></summary><Entries rows={g.entries}/></details>)}</div>}</section>
    <section id="review-bills"><h2>Card bills</h2><div className="review-box"><dl><div><dt>Recorded repayments</dt><dd>{formatMoney(report.card_repaid_paise)}</dd></div></dl>
      <p>Repayments move money to your card account. They do not count as purchases or establish the amount still due.</p>
      {bills.length>0 && <details><summary>View repayments ({bills.length})</summary><Entries rows={bills}/></details>}</div></section>
    <section id="review-checks"><h2>Before you close the month</h2><div className="review-box review-checks">
      {['Check that your purchases and personal shares match your receipts.','Match card repayments to your statements.','Check missing entries and refunds before comparing months.'].map(item=><label key={item}><input type="checkbox"/>{item}</label>)}
      <p className="review-muted">These checks stay on this screen. They do not change your ledger.</p></div></section>
    <section id="review-ledger"><h2>{period} ledger</h2><div className="review-box"><details><summary>View all {ledger.length} confirmed {ledger.length===1?'entry':'entries'}</summary><Entries rows={ledger}/></details></div></section>
  </>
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
  function choose(value:string) { if(validMonth(value,latest))setMonth(value) }
  useEffect(()=>{
    const url=new URL(window.location.href)
    url.searchParams.set('month',month)
    window.history.replaceState({...window.history.state,month},'',url)
    const controller=new AbortController()
    void readReview(month,controller.signal).then(report=>{if(!controller.signal.aborted)setState({month,report})})
      .catch(()=>{if(!controller.signal.aborted)setState({month,failed:true})})
    return ()=>controller.abort()
  },[month,version])
  const rows=Boolean(report && (report.purchase_count || report.other_activity.length))
  return <article className="monthly-review"><AppLink to="/money/dashboard" className="review-back">← Dashboard</AppLink>
    <header><p className="review-cap">Monthly money review</p><h1>{periodName(month)} in review</h1><div className="review-period"><label>Report month<input aria-label="Report month" type="month" min="1900-01" max={latest} value={month} onChange={e=>choose(e.target.value)}/></label>
      <span>{month===latest?'Month to date through '+dayName.format(dateAtNoon(today)):'Completed month'} · India time</span></div></header>
    {!outcome && <p role="status">Reading confirmed entries for {periodName(month)}…</p>}
    {outcome?.failed && <p role="alert">Could not load your report. <button onClick={()=>{setState(null);setVersion(v=>v+1)}}>Try again</button></p>}
    {report && !rows && <section><h2>No recorded activity for {periodName(month)}</h2><p>No confirmed entries were found. This doesn’t mean you spent nothing.</p>{month!==latest && <button onClick={()=>choose(latest)}>View this month</button>}</section>}
    {report && rows && <ReportBody key={'story-'+month} report={report}/>}
    <ExportReview key={'export-'+month} month={month} today={today} hasRows={rows}/>
    <footer>Based on your confirmed ledger, not bank feeds. Unsaved drafts and expected salary are excluded.</footer>
  </article>
}
