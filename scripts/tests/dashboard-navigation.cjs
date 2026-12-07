// Local synthetic visual acceptance. Never points at a deployed ledger.
// Terminal 1, at the repo root:
// VITE_API_URL=http://127.0.0.1:43972 VITE_SUPABASE_URL=http://127.0.0.1:43972 VITE_SUPABASE_ANON_KEY=fictional-test-key VITE_MONEY_CHAT_ENABLED=true npm --prefix apps/web run dev -- --host 127.0.0.1 --port 43971 --strictPort
// Terminal 2: node scripts/tests/dashboard-navigation.cjs
// Requires Playwright and installed Chrome; set PLAYWRIGHT_MODULE if not on the Node path.
// Optional: QA_OUTPUT=/absolute/output/folder captures the synthetic dashboard at each width.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const ui='http://127.0.0.1:43971', api='http://127.0.0.1:43972'
const out=process.env.QA_OUTPUT
const fixtureSession={access_token:'fictional-local-only',refresh_token:'fictional-local-only',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,token_type:'bearer',
  user:{id:'00000000-0000-4000-8000-000000000001',aud:'authenticated',role:'authenticated',email:'fixture@example.invalid',user_metadata:{},app_metadata:{},created_at:'2026-01-01T00:00:00Z'}}
const accounts=[{id:'00000000-0000-4000-8000-000000000002',name:'Everyday bank',kind:'bank',current_balance_paise:63800},
  {id:'00000000-0000-4000-8000-000000000003',name:'Everyday card',kind:'credit_card',current_balance_paise:-21700,statement_day:4,payment_due_day:22}]
const groups=[{label:'Food & Dining',amount_paise:14500,source_count:1},{label:'Transport',amount_paise:21700,source_count:1}]
async function check(browser,width,height,theme,stress=false){
  const c=await browser.newContext({viewport:{width,height},colorScheme:theme,serviceWorkers:'block'})
  await c.addInitScript(s=>{localStorage.setItem('artha.auth',JSON.stringify(s));localStorage.setItem('artha.privacy.usage.v1','off')},fixtureSession)
  const p=await c.newPage(), faults=[], writes=[]
  const extra=stress ? Array.from({length:50},(_,i)=>({label:'Long-category-'+String(i).padStart(2,'0')+'x'.repeat(45),amount_paise:99999999999990-i,source_count:20})): []
  const activeAccounts=stress ? [...accounts,...Array.from({length:9},(_,i)=>({id:'account-'+i,name:'Long-card-name-'+'q'.repeat(48)+i,kind:'credit_card',current_balance_paise:-9999999999990}))] : accounts
  p.setDefaultTimeout(4500)
  p.on('pageerror',e=>faults.push(e.message))
  p.on('console',m=>{if(['error','warning'].includes(m.type()))faults.push(m.text())})
  await p.route(/^https?:\/\//,async r=>{
    const req=r.request(),u=new URL(req.url()),endpoint=u.pathname
    if(u.origin===ui && !endpoint.startsWith('/_vercel/'))return r.continue()
    if(u.origin!==api)return r.fulfill({status:200,body:'',contentType:'text/plain'})
    if(!['GET','OPTIONS'].includes(req.method())&&!['/api/v1/money-chat/messages/search','/api/v1/money-chat/overview','/api/v1/transactions/search'].includes(endpoint))writes.push(endpoint)
    const filter=req.method()==='POST' ? req.postDataJSON()?.category : null
    const available=[...groups,...extra],shown=filter?available.filter(g=>g.label===filter):available
    const n=shown.reduce((s,g)=>s+g.source_count,0)
    const json=endpoint.endsWith('/overview')?{month:'2026-12',income_paise:0,spend_paise:shown.reduce((s,g)=>s+g.amount_paise,0),income_count:0,expense_count:n,merchants:[],categories:shown,entries:stress?Array.from({length:Math.min(100,n)},(_,i)=>({id:'e'+i,kind:'expense',occurred_on:'2026-12-01',amount_paise:100,category:shown[0].label,label:'Description-'+i+'z'.repeat(126)})):shown.map((g,i)=>({id:'e'+i,kind:'expense',occurred_on:'2026-12-01',amount_paise:g.amount_paise,category:g.label,label:g.label==='Transport'?'Train ticket':'Lunch'})),source_count:n,has_more:stress&&n>100}:
      endpoint.endsWith('/profile')?{display_name:'Fixture',household_name:'Fixture household',members:[],is_demo:false}:
      endpoint.endsWith('/capture-context')?{accounts:activeAccounts.map(({id,kind,name})=>({id,kind,name})),members:[],categories:available.map((g,i)=>({id:String(i),kind:'expense',name:g.label}))}:
      endpoint.endsWith('/accounts/position')?{accounts:activeAccounts,available_paise:63800,card_owed_paise:activeAccounts.filter(a=>a.kind==='credit_card').reduce((s,a)=>s-a.current_balance_paise,0),card_credit_paise:0}:
      endpoint.endsWith('/accounts')?activeAccounts:endpoint.endsWith('/agent/status')?{configured:false,private_reports:true,provider:'None',model:''}:
      endpoint.endsWith('/search')?{items:[],has_more:false}:/\/(members|transactions)$/.test(endpoint)?[]:{}
    await r.fulfill({status:200,json,headers:{'access-control-allow-origin':ui,'access-control-allow-headers':'content-type,authorization'}})
  })
  try {
    await p.goto(ui+'/money/dashboard')
    assert.equal(await p.title(),'Artha')
    const nav=p.getByRole('navigation',{name:'Money workspace'})
    await nav.waitFor()
    assert.equal(await nav.count(),1)
    const food=p.getByRole('button',{name:'Food & Dining ₹145'})
    const category=p.getByRole('region',{name:'Spending by category'})
    const balances=p.getByRole('button',{name:/Bank accounts & cash/})
    const cards=p.getByRole('button',{name:/Credit cards.*Currently owed/})
    const tx=p.getByRole('region',{name:'Transactions'})
    await category.waitFor();await balances.waitFor()
    const box=await nav.boundingBox()
    assert.ok(box && (width<768 ? Math.abs(box.y+box.height-height)<2 : box.y<65))
    assert.equal(await balances.getAttribute('aria-expanded'),width>=768?'true':'false')
    if(width<768 && !stress && height>=700) {
      const row=await tx.getByRole('button').first().boundingBox()
      assert.ok(row && row.y+row.height<box.y,'First transaction is fully visible above the bottom navigation on arrival')
      assert.ok(row.height>=44,'First transaction remains an adequate tap target')
    }
    assert.equal(await p.getByRole('button',{name:'Recorded income Not recorded'}).count(),1)
    const headerContrast=await p.locator('header .tone-subtle').first().evaluate(el=>{
      const lum=str=>str.match(/\d+(?:\.\d+)?/g).slice(0,3).map((s)=>Number(s)/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0)
      const fg=lum(getComputedStyle(el).color),bg=lum(getComputedStyle(el.closest('header')).backgroundColor)
      return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)
    })
    assert.ok(headerContrast>=4.5,'Header subtitle must have at least 4.5:1 contrast')
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
    assert.equal(await p.locator('html').getAttribute('data-theme'),theme)
    if(out){fs.mkdirSync(out,{recursive:true});await p.screenshot({path:path.join(out,`overview-${width}-${theme}${stress?'-large':''}.png`)})}
    assert.equal(await balances.innerText().then(t=>t.includes('₹638')),true)
    if(width<768){await balances.click();await p.getByRole('listitem').filter({hasText:'Everyday bank'}).waitFor();await balances.click();await cards.click()}
    await p.getByText('Statement on the 4th · Due on the 22nd').waitFor()
    if (!stress && out && width===390){await cards.scrollIntoViewIfNeeded();await p.screenshot({path:path.join(out,`cards-${width}-${theme}.png`)})}
    if(stress) {
      await p.getByText('More categories (49)').click()
      await balances.click()
      assert.equal(await p.getByRole('region',{name:'Tracked account balances'}).getByRole('listitem').count(),11)
      assert.equal(await p.getByText(/Description-\d+zz/).count(),3)
      await tx.getByRole('button',{name:'Show more entries'}).click()
      assert.equal(await p.getByText(/Description-\d+zz/).count(),100)
    }
    await p.getByRole('link',{name:'Skip to Main Content'}).focus();await p.keyboard.press('Enter')
    assert.equal(await p.evaluate(()=>document.activeElement.id),'main-content')
    await food.click()
    await p.getByText('Showing: Food & Dining').waitFor()
    await p.getByRole('button',{name:'Reset view'}).click()
    await category.waitFor()
    await nav.getByRole('link',{name:'Activity'}).click()
    await p.getByRole('heading',{level:1,name:'Transactions'}).waitFor()
    assert.equal(await nav.getByRole('link',{name:'Activity'}).getAttribute('aria-current'),'page')
    await p.goto(ui+'/shared');await p.getByRole('heading',{level:1,name:'Fixture household'}).waitFor()
    await p.getByRole('button',{name:'Add a shared expense'}).click()
    await p.getByRole('heading',{name:/Review the details|Enter a transaction|Add an entry|Review your entry/i}).first().waitFor()
    assert.equal(new URL(p.url()).pathname,'/add')
    assert.equal(await p.locator('vite-error-overlay').count(),0)
    assert.deepEqual(writes,[])
    assert.deepEqual(faults,[])
    console.log(`${width}×${height} ${theme}${stress?' 1,002-expense display stress':''} PASS: totals, balance, category drill, persistent nav, shared → manual form; no writes, overflow or console errors`)
  }catch(e){console.error('At',p.url(),(await p.locator('body').innerText()).slice(0,350));throw e}
  finally{await c.close()}
}
;(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{for(const [w,h] of [[320,740],[360,740],[390,844],[740,360],[1440,900]])for(const t of ['light','dark'])await check(browser,w,h,t);await check(browser,320,740,'dark',true)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
