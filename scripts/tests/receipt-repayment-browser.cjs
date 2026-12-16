// Isolated mock ledger: no real session, provider, money, or transaction. Run a local development server first:
// VITE_DEMO_MODE=false VITE_SUPABASE_URL=http://127.0.0.1:5680 VITE_SUPABASE_ANON_KEY=fictional VITE_API_URL=http://127.0.0.1:5217 npm --prefix apps/web run dev -- --host 127.0.0.1 --port 5217 --strictPort
// node scripts/tests/receipt-repayment-browser.cjs  (PLAYWRIGHT_MODULE, QA_OUTPUT and QA_BROWSER_CHANNEL are optional)
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const fs=require('node:fs'),path=require('node:path')
const assert=require('node:assert/strict')
const origin='http://127.0.0.1:5217',owner='11111111-1111-4111-8111-111111111111'
const acct=[{id:'22222222-2222-4222-8222-222222222220',name:'Birch',kind:'bank'},{id:'22222222-2222-4222-8222-222222222221',name:'Cedar',kind:'credit_card'},{id:'22222222-2222-4222-8222-222222222222',name:'Pocket',kind:'wallet'}]
async function check(browser,width,height,diary=false){
  const ctx=await browser.newContext({viewport:{width,height},reducedMotion:'reduce',serviceWorkers:'block'}),p=await ctx.newPage()
  p.setDefaultTimeout(5500)
  const reads=[],notes=new Map(),errs=[],unexpected=[],saves=[],stream=[]
  const imgLines='• Example Cafe – ₹43 (Food | Cedar)\n• Demo Rail – ₹55 (Refund | Birch)\nTotal Spending: ₹43\nRefund: ₹55'
  p.on('pageerror',e=>errs.push(e.message));p.on('console',m=>{if(m.type()==='error')errs.push(m.text())})
  await p.addInitScript(({owner})=>localStorage.setItem('artha.auth',JSON.stringify({access_token:'fictional',refresh_token:'fictional',token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+3600,expires_in:3600,user:{id:owner,email:'qa@example.test',role:'authenticated',aud:'authenticated',app_metadata:{provider:'email'},user_metadata:{},created_at:'2026-11-01T00:00:00Z'}})),{owner})
  await ctx.route('**/*',async r=>{
    const u=new URL(r.request().url()),path=u.pathname.replace('/api/v1/',''),method=r.request().method()
    if(u.origin!==origin||u.pathname.startsWith('/_vercel/'))return r.fulfill({status:204})
    const json=data=>r.fulfill({contentType:'application/json',body:JSON.stringify(data)})
    if(path==='/health')return json({status:'ok',version:'v1'})
    if(!u.pathname.startsWith('/api/'))return r.continue()
    const body=r.request().postDataJSON()
    if(path==='accounts')return json(acct)
    if(path==='profile')return json({display_name:'Demo owner',household_name:'Demo household',members:[]})
    if(path==='capture-context')return json({accounts:acct,categories:[]})
    if(path==='money-chat/agent/status')return json({configured:true,private_reports:true,default_on:true,image_preview:true,provider:'Cloudflare Workers AI',model:'fixture'})
    if(path==='money-chat/messages/search')return json({items:[...notes.values()].reverse(),has_more:false})
    if(path==='money-chat/agent/image-preview'){
      reads.push(body.caption)
      if(diary)return json({kind:'expense_list',suggestion:'Check the printed rows and date.',list_text:imgLines})
      if(width===390&&reads.length===1)return json({kind:'clarify',suggestion:'The amount does not match.',reason:'amount'})
      return json({kind:'card_repayment',suggestion:'Card payment found.',repayment:{amount_paise:99550,card_issuer:'Cedar',funding:'multiple',funding_sources:['UPI','wallet'],printed_day:9,printed_month:5},...(body.caption?{caption_context:body.caption}:{})})
    }
    if(diary && path==='money-chat/agent/stream'){
      stream.push(body)
      return r.fulfill({contentType:'text/event-stream',body:'event: error\ndata: {"message":"Synthetic verification stops after sending for reconciliation."}\n\n'})
    }
    if(path==='money-chat/messages'&&method==='POST'){
      if(!notes.has(body.id)){const at=new Date(Date.UTC(2026,11,7,8,0,notes.size)).toISOString();notes.set(body.id,{...body,created_at:at,updated_at:at,version:1,status:'pending',draft:null,reply:null,receipt_id:null})}
      return json(notes.get(body.id))
    }
    if(path.startsWith('money-chat/messages/')){
      const id=path.split('/')[2],row=notes.get(id);assert.ok(row)
      if(method==='PATCH'){assert.equal(body.version,row.version);notes.set(id,{...row,...body,version:row.version+1});return json(notes.get(id))}
      if(path.endsWith('/confirm')){saves.push(body);notes.set(id,{...row,version:row.version+1,status:'confirmed',draft:body.draft,receipt_id:owner});return json(notes.get(id))}
      if(method==='GET')return json(row)
    }
    if(path==='product-usage/events'||path.startsWith('product-usage/'))return json({})
    unexpected.push(path);return json({})
  })
  try{
    await p.goto(origin+'/money');const input=p.getByRole('textbox',{name:'Payment or question'});await input.waitFor()
    await input.fill(diary?'':width===390?'Conflicting amount':'Birch paid')
    const img=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=120;c.height=90;const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,120,90);g.fillStyle='black';g.fillText('TEST CARD PAYMENT',5,35);return c.toDataURL('image/png').split(',')[1]})
    await p.getByLabel('Choose screenshot').setInputFiles({name:'fictional.png',mimeType:'image/png',buffer:Buffer.from(img,'base64')})
    await p.getByRole('button',{name:'Send screenshot'}).click()
    if(diary){
      const compare=p.getByRole('button',{name:'Compare with my ledger'})
      await compare.waitFor();assert.equal(await compare.isEnabled(),false);assert.equal(notes.size,0)
      const area=p.getByLabel('Entries and printed totals');assert.equal(await area.inputValue(),imgLines)
      const edited=imgLines.replace('Example Cafe','Example Cafe 27')
      await area.fill(edited);await p.getByLabel('Date of these entries').fill('2025-11-06')
      await compare.scrollIntoViewIfNeeded();assert.ok(!(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth)))
      if(process.env.QA_OUTPUT){fs.mkdirSync(process.env.QA_OUTPUT,{recursive:true});await p.screenshot({path:path.join(process.env.QA_OUTPUT,'diary-review-'+width+'.png')})}
      const waitRequest=p.waitForRequest(req=>req.url().endsWith('/money-chat/agent/stream'))
      await compare.click();await waitRequest
      assert.equal(notes.size,1);assert.equal([...notes.values()][0].text,'2025-11-06\n'+edited)
      assert.deepEqual(reads,[undefined]);assert.deepEqual(saves,[]);assert.deepEqual(errs,[])
      console.log(width+'x'+height+': image-only diary reviewed and edited, date gated, ordinary reconciliation stream requested, zero ledger writes or overflow.')
      return
    }
    if(width===390){await p.getByRole('button',{name:'Read screenshot without message'}).click();await p.getByText(/original message is not included/).waitFor()}
    await p.getByRole('heading',{name:'Credit card repayment'}).waitFor()
    const source=p.getByRole('combobox',{name:'Bank you paid from'}),action=p.getByRole('button',{name:'Prepare transfer draft'})
    assert.equal(await p.getByRole('combobox',{name:'Card you paid off'}).inputValue(),acct[1].id)
    assert.equal(await source.inputValue(),width===390?'':acct[0].id);assert.equal(await action.isEnabled(),false)
    await p.getByLabel(/Which year was 9 May/).fill('2025')
    if(width===390){await source.selectOption(acct[0].id);await p.getByRole('button',{name:'All from bank'}).click()}
    else{await p.getByLabel(/How much came/).fill('3.01');await p.getByLabel('Wallet you paid from').selectOption(acct[2].id)}
    const go=p.getByRole('button',{name:width===390?'Prepare transfer draft':'Prepare two transfer drafts'})
    await go.scrollIntoViewIfNeeded();assert.equal(await go.isEnabled(),true);assert.ok(!(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth)))
    if(process.env.QA_OUTPUT){fs.mkdirSync(process.env.QA_OUTPUT,{recursive:true});await p.screenshot({path:path.join(process.env.QA_OUTPUT,'receipt-review-'+width+'.png')})}await go.click()
    await p.getByText(/drafts? ready to review\. Nothing saved yet/).waitFor()
    const drafts=[...notes.values()].filter(r=>r.status==='pending').map(r=>r.draft.value)
    assert.deepEqual(drafts.map(d=>d.kind),width===390?['transfer']:['transfer','transfer'])
    assert.deepEqual(drafts.map(d=>d.amountPaise),width===390?[99550]:[99249,301])
    assert.ok(drafts.every(d=>d.occurredAt==='2025-05-09'&&d.destinationAccountId===acct[1].id))
    assert.deepEqual(drafts.map(d=>d.sourceAccountId),width===390?[acct[0].id]:[acct[0].id,acct[2].id])
    assert.deepEqual(reads,width===390?['Conflicting amount',undefined]:['Birch paid'])
    assert.deepEqual(saves,[]);assert.deepEqual(unexpected,[]);assert.deepEqual(errs,[])
    await p.reload();await p.getByRole('button',{name:/Review transfer/i}).first().waitFor()
    assert.deepEqual(saves,[]);await p.getByRole('button',{name:/Review transfer/i}).first().click()
    const confirm=p.getByRole('button',{name:'Confirm and add transaction'});await confirm.waitFor();assert.equal(await confirm.isEnabled(),true)
    assert.equal(saves.length,0);await confirm.click();await p.getByText('Transfer saved',{exact:true}).first().waitFor()
    assert.equal(saves.length,1);assert.equal(saves[0].draft.kind,'transfer');assert.ok(drafts.some(d=>d.amountPaise===saves[0].draft.amount_paise))
    assert.equal(saves[0].draft.to_account_id||saves[0].draft.destination_account_id,acct[1].id)
    assert.deepEqual(errs,[]);console.log(width+'x'+height+': real upload and form, '+drafts.length+' transfer draft(s) survived refresh; exactly one synthetic confirm after review, no expense parser, overflow, or runtime errors.')
  }catch(e){console.error((await p.locator('body').innerText()).slice(-1250),unexpected,errs);throw e}finally{await ctx.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,channel:process.env.QA_BROWSER_CHANNEL || undefined});try{for(const [w,h]of [[390,844],[1440,900]]){await check(b,w,h);await check(b,w,h,true)}}finally{await b.close()}})().catch(e=>{console.error(e.message);process.exitCode=1})
