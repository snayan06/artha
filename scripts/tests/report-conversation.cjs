// Browser integration against an isolated diary. Run with the Vite test origin
// as both VITE_API_URL and REPORT_TEST_URL. No Artha account or hosted AI needed.
const assert=require('node:assert/strict')
const { chromium }=require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const path=require('node:path')
const origin=process.env.REPORT_TEST_URL || 'http://127.0.0.1:5296'
assert.equal(new URL(origin).hostname,'127.0.0.1')
const uid='10000000-0000-4000-8000-000000000001',acct='20000000-0000-4000-8000-000000000001'
const month='2026-12', category='Food & Dining', now='2026-12-02T05:15:00Z'
const source={id:'30000000-0000-4000-8000-000000000001',label:'Meal',amount_paise:14500}
async function journey(b,width,height) {
  const ctx=await b.newContext({viewport:{width,height},serviceWorkers:'block',reducedMotion:'reduce'})
  try{
    await ctx.addInitScript(({uid})=>localStorage.setItem('artha.auth',JSON.stringify({access_token:'fixture-only',refresh_token:'fixture-only',token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+3600,expires_in:3600,user:{id:uid,email:'fixture@example.invalid',role:'authenticated',aud:'authenticated',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'}})),{uid})
    const p=await ctx.newPage(),diary=[],faults=[],requests=[],unexpected=[]
    p.setDefaultTimeout(6000)
    p.on('pageerror',e=>faults.push(e.message))
    p.on('console',m=>{if(['error','warning'].includes(m.type()))faults.push(m.text())})
    await p.route(/^https?:\/\//,async r=>{
      const req=r.request(),u=new URL(req.url())
      if(u.origin!==origin || u.pathname.startsWith('/_vercel/'))return r.fulfill({status:200,contentType:'text/plain',body:''})
      if(!u.pathname.startsWith('/api/v1/'))return r.continue()
      const key=u.pathname.slice(8),input=req.postDataJSON(),json=async data=>r.fulfill({json:data})
      if(key==='money-chat/messages/search')return json({items:diary.slice().reverse(),has_more:false})
      if(key==='money-chat/messages'){
        const date=new Date(Date.parse(now)+1000*(diary.length+1)).toISOString()
        const row={...input,status:'pending',draft:null,reply:null,receipt_id:null,version:1,created_at:date,updated_at:date}
        diary.push(row);return json(row)
      }
      if(key.startsWith('money-chat/messages/') && req.method()==='PATCH'){
        const row=diary.find(x=>x.id===key.split('/').at(-1));Object.assign(row,input,{version:row.version+1});return json(row)
      }
      if(key==='money-chat/agent/stream'){
        requests.push(input)
        const food=requests.length===2
        const card={kind:'answer',operation:'spending',title:'Recorded spending',text:'From confirmed entries.',scope:{month,...(food?{category}:{})},scope_label:(food?category:'All categories')+' · December 2026 · All accounts',calculated_at:now,rows:food?[source]:[],amount_paise:food?14500:36200}
        return r.fulfill({contentType:'text/event-stream',body:'event: result\ndata: '+JSON.stringify({turn_id:input.turn_id,result:card})+'\n\n'})
      }
      if(req.method()!=='GET')unexpected.push(key)
      if(key==='money-chat/agent/status')return json({configured:true,default_on:true,private_reports:true,image_preview:false,provider:'Cloudflare Workers AI',model:'fixture'})
      if(key==='capture-context')return json({accounts:[{id:acct,name:'Practice bank',kind:'bank'}],categories:[{id:'food',name:category,kind:'expense'}],members:[]})
      if(key==='accounts')return json([{id:acct,name:'Practice bank',kind:'bank',current_balance_paise:63800}])
      if(key==='profile')return json({display_name:'Fixture',household_name:'QA',members:[]})
      return json(['members','transactions'].includes(key)?[]:{})
    })
    await p.goto(origin+'/money')
    const composer=p.getByRole('textbox',{name:'Payment or question'})
    await composer.fill('What did I spend this month?');await composer.press('Enter')
    await p.getByText('₹362',{exact:true}).waitFor()
    await composer.fill('How much of that was food?');await composer.press('Enter')
    const label='Food & Dining · December 2026 · All accounts'
    await p.getByText(label,{exact:true}).waitFor()
    assert.equal(requests[0].previous_report,undefined)
    assert.deepEqual(requests[1].previous_report,{operation:'spending',scope:{month}})
    assert.equal(await p.title(),'Artha');await p.reload()
    await p.getByText(label,{exact:true}).waitFor()
    await p.locator('strong.money-total').filter({hasText:/^₹145$/}).waitFor()
    await p.getByText('Supporting entries (1)',{exact:true}).click()
    const entry=p.getByRole('button',{name:/Meal.*145/})
    await entry.waitFor()
    await p.waitForFunction(()=>{const entry=document.querySelector('details[open] .money-source'),composer=document.querySelector('.money-composer-area');return entry && composer && entry.getBoundingClientRect().bottom<=composer.getBoundingClientRect().top+1})
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false)
    if(process.env.QA_OUTPUT)await p.screenshot({path:path.join(process.env.QA_OUTPUT,'followup-'+width+'.png')})
    const longList='8 May expenses\n'+'Bluebird bookshop ₹42 (Maple bank)\n'.repeat(58)
    assert.ok(longList.length>2000)
    await composer.fill(longList)
    await p.getByText(/Your full text is still here/).waitFor()
    assert.equal(await composer.inputValue(),longList)
    assert.equal(await p.getByRole('button',{name:'Send message'}).isDisabled(),true)
    await composer.press('Enter')
    assert.equal(requests.length,2)
    if(process.env.QA_OUTPUT)await p.screenshot({path:path.join(process.env.QA_OUTPUT,'paste-'+width+'.png')})
    await composer.fill(longList.slice(0,1500))
    assert.equal(await p.getByRole('button',{name:'Send message'}).isEnabled(),true)
    assert.deepEqual(unexpected,[]);assert.deepEqual(faults,[])
    console.log(width+'×'+height+' PASS: two-turn context, visible scoped history after reload, supporting entry, no ledger writes/browser errors')
  }finally{await ctx.close()}
}
;(async()=>{const b=await chromium.launch({channel:'chrome'});try{for(const [w,h] of [[360,740],[390,844],[1440,900]])await journey(b,w,h)}finally{await b.close()}})().catch(e=>{console.error(e.message);process.exitCode=1})
