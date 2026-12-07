// Isolated headless browser acceptance. All data and sessions are invented.
// VITE_API_URL=http://127.0.0.1:5272 VITE_SUPABASE_URL=http://127.0.0.1:5272 VITE_SUPABASE_ANON_KEY=fictional-test-key npm --prefix apps/web run dev -- --host 127.0.0.1 --port 5271 --strictPort
// node scripts/tests/monthly-review-browser.cjs
// Optional: PLAYWRIGHT_MODULE, QA_OUTPUT (synthetic screenshots).
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path')
const web='http://127.0.0.1:5271', api='http://127.0.0.1:5272'
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const account={id:uid(50),kind:'bank',name:'Everyday bank',current_balance_paise:300000}
const session={access_token:'fictional-no-network',refresh_token:'fictional-no-network',expires_at:2222222222,expires_in:3600,token_type:'bearer',user:{id:uid(10),email:'demo@example.invalid',role:'authenticated',aud:'authenticated',app_metadata:{provider:'email'},user_metadata:{},created_at:'2025-01-01T00:00:00Z'}}
const row=(n,label,kind,amount,amountShare,source,dest=null)=>({id:uid(n),date:'2026-11-'+String(29-n).padStart(2,'0'),label,kind,amount_paise:amount,personal_share_paise:amountShare,account:source,destination_account:dest})
const blank=month=>({month,purchase_count:0,spend_paise:0,income_paise:0,refund_paise:0,card_repaid_paise:0,categories:[],other_activity:[]})
const sample={...blank('2026-11'),purchase_count:7,spend_paise:450000,income_paise:4000000,refund_paise:15000,card_repaid_paise:200000,
  categories:[{label:'Travel',amount_paise:300000,entries:[row(1,'Houseboat stay','expense',600000,300000,'Everyday card')]},
    {label:'Groceries',amount_paise:150000,entries:Array.from({length:6},(_,i)=>row(i+2,'Market visit '+(i+1),'expense',25000,25000,'Everyday bank'))}],
  other_activity:[row(9,'Card bill payment','card_repayment',200000,null,'Everyday bank','Everyday card'),row(10,'Purchase refund','refund',15000,15000,'Everyday bank'),row(11,'Salary received','income',4000000,4000000,'Everyday bank'),row(12,'Refund still pending','refund_needs_review',25000,25000,'Everyday bank')]}

async function check(browser,width,height,theme){
  const ctx=await browser.newContext({viewport:{width,height},colorScheme:theme,serviceWorkers:'block'})
  const p=await ctx.newPage(),errs=[],reviewGets=[],unexpected=[]
  p.setDefaultTimeout(9000)
  await p.clock.setFixedTime(new Date('2026-12-07T06:00:00Z'))
  await p.addInitScript(s=>{localStorage.setItem('artha.auth',JSON.stringify(s));localStorage.setItem('artha.privacy.usage.v1','off')},session)
  p.on('pageerror',e=>errs.push(e.message));p.on('console',m=>{if(['warning','error'].includes(m.type()))errs.push(m.text())})
  let invalidOnce=true
  await ctx.route('**/*',async r=>{
    const url=new URL(r.request().url()), ep=url.pathname, method=r.request().method()
    if(url.origin===web)return ep.startsWith('/_vercel/')?r.fulfill({status:204}):r.continue()
    if(['https://va.vercel-scripts.com','https://fonts.googleapis.com'].includes(url.origin))return r.fulfill({status:200,contentType:ep.endsWith('.js')?'application/javascript':'text/css',body:''})
    if(url.origin!==api){unexpected.push('blocked '+url.origin+ep);return r.abort()}
    const cors={'access-control-allow-origin':web,'access-control-allow-headers':'authorization,content-type,apikey,x-client-info,x-artha-provider','access-control-allow-methods':'GET,POST,OPTIONS'}
    if(method==='OPTIONS')return r.fulfill({status:204,headers:cors})
    let data
    if(ep==='/api/v1/money-chat/monthly-review'){
      assert.equal(method,'GET');const m=url.searchParams.get('month');reviewGets.push(m)
      data=m==='2026-11'?sample:blank(m)
      if(m==='2026-09' && invalidOnce){invalidOnce=false;data={...data,month:'1900-01'}}
    }else if(ep==='/health')data={status:'ok',version:'1'}
    else if(ep.endsWith('/profile'))data={display_name:'Fixture',household_name:'Fixture',members:[]}
    else if(ep.endsWith('/accounts'))data=[account]
    else if(ep.endsWith('/capture-context'))data={accounts:[{id:account.id,kind:account.kind,name:account.name}],categories:[],members:[]}
    else if(ep.endsWith('/accounts/position'))data={accounts:[account],available_paise:300000,card_owed_paise:0,card_credit_paise:0}
    else if(ep.endsWith('/overview'))data={month:'2026-12',income_paise:0,spend_paise:0,income_count:0,expense_count:0,merchants:[],categories:[],entries:[],source_count:0,has_more:false}
    else if(ep.endsWith('/agent/status'))data={configured:false,private_reports:true,provider:'None',model:''}
    else if(ep.endsWith('/search'))data={items:[],has_more:false}
    else{unexpected.push(method+' '+ep);data={}}
    return r.fulfill({json:data,headers:cors})
  })
  try{
    await p.goto(web+'/money/dashboard')
    await p.getByRole('button',{name:/open monthly money review/i}).click()
    await p.getByRole('heading',{name:'Monthly money review'}).waitFor()
    const month=p.getByRole('textbox',{name:'Report month'}).or(p.getByLabel('Report month')).first()
    assert.equal(await month.inputValue(),'2026-12')
    await p.getByRole('heading',{name:/No recorded activity for December 2026/}).waitFor()
    assert.equal(new URL(p.url()).searchParams.get('month'),'2026-12')
    await month.fill('2026-11');await p.getByRole('heading',{name:'Purchases by category'}).waitFor()
    assert.equal(new URL(p.url()).searchParams.get('month'),'2026-11')
    assert.equal(await p.getByRole('region',{name:'Recorded spending'}).getByText('₹4,500',{exact:true}).count(),1)
    for(const [label,amount]of [['Income received','₹40,000'],['Refunds received','₹150'],['Card bills paid','₹2,000']]){
      assert.equal(await p.locator('dl > div').filter({has:p.getByText(label,{exact:true})}).locator('dd').textContent(),amount)
    }
    await p.getByText(/not counted as received/).first().waitFor()
    await p.getByText('your share of ₹6,000',{exact:true}).waitFor()
    await p.getByText('Everyday bank → Everyday card',{exact:false}).waitFor()
    const detail=p.locator('summary').filter({hasText:'Show 1 more'});await detail.click()
    await p.getByRole('listitem').filter({hasText:'Market visit 6'}).waitFor()
    await detail.click()
    if(process.env.QA_OUTPUT){
      fs.mkdirSync(process.env.QA_OUTPUT,{recursive:true})
      await p.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}))
      await p.screenshot({path:path.join(process.env.QA_OUTPUT,`monthly-review-${width}-${theme}.png`),fullPage:width>=768})
    }
    assert.equal(await p.locator('vite-error-overlay').count(),0);assert.equal(await p.title(),'Artha')
    assert.ok(!(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth)))
    await p.reload();await p.getByRole('listitem').filter({hasText:'Houseboat stay'}).waitFor()
    await month.fill('2026-09');await p.getByRole('alert').waitFor()
    assert.equal(await p.getByRole('listitem').filter({hasText:'Houseboat stay'}).count(),0)
    await p.getByRole('button',{name:'Try again'}).click()
    await p.getByRole('heading',{name:/No recorded activity for September/}).waitFor()
    await p.getByRole('button',{name:'View this month'}).click()
    await p.getByText(/Month to date through/).waitFor()
    await p.goto(web+'/money/review');await p.getByRole('heading',{name:'Purchases by category'}).waitFor()
    assert.equal(await month.inputValue(),'2026-11')
    assert.ok(reviewGets.includes('2026-12') && reviewGets.includes('2026-11'))
    assert.deepEqual(unexpected,[]);assert.deepEqual(errs,[])
    console.log(`${width}×${height} ${theme}: dashboard → report; month, income/refund/repayment, share, expansion, refresh, invalid-response retry and empty states passed. No ledger writes or email requests.`)
  } catch(error) {
    console.error('Synthetic page on failure:',(await p.locator('body').innerText()).slice(0,1300),errs,unexpected)
    throw error
  } finally{await ctx.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,channel:'chrome'});try{await check(b,390,844,'light');await check(b,1440,900,'dark')}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
