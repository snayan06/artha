import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from './api'
import * as usage from './productUsage'
import { prepareScreenshot, readScreenshot } from './screenshotPreview'

it('accepts bounded multi-row expense lists, never a single row or embedded markup',async()=>{
  const text='• Test store – ₹55\n• Test rail – ₹98 (Refund | Test bank)\nRefund: ₹98'
  const req=vi.spyOn(api,'request')
  const jpg={type:'image/jpeg',size:4,arrayBuffer:async()=>new Uint8Array([255,216,255,217]).buffer} as Blob
  try {
    req.mockResolvedValue({kind:'expense_list',suggestion:'Review',list_text:text})
    await expect(readScreenshot(jpg,new AbortController().signal)).resolves.toEqual({kind:'expense_list',suggestion:'Review',listText:text})
    for(const value of ['• only one',text+'<html>',text.repeat(50),null]){
      req.mockResolvedValue({kind:'expense_list',suggestion:'Review',list_text:value})
      await expect(readScreenshot(jpg,new AbortController().signal)).rejects.toThrow('Unverified list')
    }
  } finally {req.mockRestore()}
})
const png = (w:number,h:number)=>{const bytes=new Uint8Array(24),v=new DataView(bytes.buffer);v.setUint32(0,0x89504e47);v.setUint32(4,0x0d0a1a0a);v.setUint32(12,0x49484452);v.setUint32(16,w);v.setUint32(20,h);return bytes.buffer}
describe('image boundary',()=>{
  afterEach(()=>vi.restoreAllMocks())
  it.each([
    ['image/gif',12,png(10,10)],['image/png',11*1024*1024,png(10,10)],['image/png',24,png(10000,10000)],
    ['image/png',24,new ArrayBuffer(24)],['image/jpeg',24,png(10,10)]
  ])('rejects oversized, unsupported and mismatched data before decoding',async(type,size,bytes)=>{
    await expect(prepareScreenshot({type,size,arrayBuffer:async()=>bytes} as File)).rejects.toThrow()
  })
  it('sends exactly the resized JPEG only by explicit operation and validates model output',async()=>{
    const counted=vi.spyOn(usage,'trackUsage')
    const jpg={type:'image/jpeg',size:4,arrayBuffer:async()=>new Uint8Array([255,216,255,217]).buffer} as Blob
    const req=vi.spyOn(api,'request').mockResolvedValueOnce({kind:'balances',suggestion:'Check balance'}).mockResolvedValueOnce({kind:'write',suggestion:'unsafe'})
    const signal=new AbortController().signal
    await expect(readScreenshot(jpg,signal)).resolves.toEqual({kind:'balances',suggestion:'Check balance'})
    expect(req.mock.calls[0][0]).toBe('/api/v1/money-chat/agent/image-preview')
    expect(JSON.parse(String(req.mock.calls[0][1]?.body))).toEqual({mime_type:'image/jpeg',image_base64:'/9j/2Q==',consent:true})
    expect(req.mock.calls[0][1]?.signal).toBe(signal)
    await expect(readScreenshot(jpg,signal)).rejects.toThrow('Unverified')
    const ctrl=new AbortController();ctrl.abort()
    await expect(readScreenshot(jpg,ctrl.signal)).rejects.toThrow()
    expect(req).toHaveBeenCalledTimes(2)
    expect(counted.mock.calls).toEqual([['screenshot_sent'],['screenshot_read'],['screenshot_sent']])
  })
  it.each([
    ['transaction','2024-02-29','2024-02-29'],['transaction','2025-02-29',undefined],
    ['transaction','03/04/25',undefined],['transaction',null,undefined],['balances','2024-02-29',undefined],
  ])('does not guess a transaction date: %s %s',async(kind,occurred_on,expected)=>{
    vi.spyOn(api,'request').mockResolvedValue({kind,suggestion:'Sample',occurred_on})
    const jpg={type:'image/jpeg',size:4,arrayBuffer:async()=>new Uint8Array([255,216,255,217]).buffer} as Blob
    expect((await readScreenshot(jpg,new AbortController().signal)).occurredOn).toBe(expected)
  })
  it('sends caption and normalized image in the same consented request and refuses a caption-unaware response',async()=>{
    const jpg={type:'image/jpeg',size:4,arrayBuffer:async()=>new Uint8Array([255,216,255,217]).buffer} as Blob
    const req=vi.spyOn(api,'request').mockResolvedValueOnce({kind:'transaction',suggestion:'Paid ₹87',caption_context:'coffee from Practice card'}).mockResolvedValue({kind:'transaction',suggestion:'Paid ₹87'})
    const args=[jpg,new AbortController().signal,'Cloudflare Workers AI','  ₹87 coffee from Practice card  '] as const
    expect((await readScreenshot(...args)).captionContext).toBe('coffee from Practice card')
    expect(JSON.parse(String(req.mock.calls[0][1]?.body))).toEqual({mime_type:'image/jpeg',image_base64:'/9j/2Q==',caption:'₹87 coffee from Practice card',consent:true})
    await expect(readScreenshot(...args)).rejects.toThrow('Unverified caption')
  })
  it('retains a receipt with an unresolved card, dropping even a stray caption from the draft',async()=>{
    vi.spyOn(api,'request').mockResolvedValue({kind:'transaction',suggestion:'Paid ₹87',review_payment_account:true,caption_context:'stale card'})
    const jpg={type:'image/jpeg',size:4,arrayBuffer:async()=>new Uint8Array([255,216,255,217]).buffer} as Blob
    const result=await readScreenshot(jpg,new AbortController().signal,undefined,'paid via Cedar credit card')
    expect(result).toMatchObject({kind:'transaction',reviewPaymentAccount:true})
    expect(result.captionContext).toBeUndefined()
  })
  it('requires a bounded repayment amount, accepts verified date parts, and never imports a caption from an image-only read',async()=>{
    const jpg={type:'image/jpeg',size:4,arrayBuffer:async()=>new Uint8Array([255,216,255,217]).buffer} as Blob
    const repayment={amount_paise:99550,card_issuer:'Cobalt',funding:'multiple',funding_sources:['wallet','UPI'],printed_day:9,printed_month:5}
    const result={kind:'card_repayment',suggestion:'Card payment',repayment,caption_context:'discard this'}
    vi.spyOn(api,'request').mockResolvedValueOnce(result).mockResolvedValueOnce({...result,repayment:{...repayment,amount_paise:0}})
      .mockResolvedValueOnce({...result,caption_context:null}).mockResolvedValueOnce({...result,repayment:{...repayment,printed_day:31,printed_month:2}})
    const read=(caption='')=>readScreenshot(jpg,new AbortController().signal,undefined,caption)
    await expect(read()).resolves.toEqual({kind:'card_repayment',suggestion:'Card payment',repayment:{amountPaise:99550,cardIssuer:'Cobalt',funding:'multiple',fundingSources:['wallet','UPI'],printedDay:9,printedMonth:5}})
    await expect(read()).rejects.toThrow('Unverified repayment');await expect(read('from bank')).rejects.toThrow('Unverified caption')
    await expect(read()).resolves.not.toHaveProperty('repayment.printedDay')
  })
})
