import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configureUsageSink, setUsageAllowed, trackUsage, usageAllowed } from './productUsage'
import { sanitizeTelemetryEvent } from './telemetry'

const send = vi.fn<(action:string)=>Promise<void>>().mockResolvedValue(undefined)
const tick = () => new Promise(r => setTimeout(r, 0))
beforeEach(() => { setUsageAllowed(true); configureUsageSink(send); send.mockClear() })
afterEach(() => { configureUsageSink(null); vi.unstubAllGlobals(); vi.restoreAllMocks(); setUsageAllowed(true); localStorage.clear() })

describe('aggregate usage boundary', () => {
  it('emits only one fixed action, without properties or a retry', async () => {
    send.mockRejectedValueOnce(new Error('offline'))
    trackUsage('entry_saved')
    await tick()
    expect(send.mock.calls).toEqual([['entry_saved']])
    trackUsage('receipt-private-name' as 'entry_saved')
    await tick()
    expect(send).toHaveBeenCalledTimes(1)
  })
  it('does not collect a queued event if privacy changes or the owner signs out', async () => {
    trackUsage('draft_ready')
    setUsageAllowed(false)
    await tick()
    expect(usageAllowed()).toBe(false)
    expect(sanitizeTelemetryEvent({url:'/money'})).toBeNull()
    setUsageAllowed(true)
    trackUsage('entry_saved')
    configureUsageSink(null)
    await tick()
    expect(send).not.toHaveBeenCalled()
  })
  it.each([{doNotTrack:'1'}, {globalPrivacyControl:true}])('honors browser signals regardless of the saved switch', async signal => {
    vi.stubGlobal('navigator',{...signal,onLine:true})
    setUsageAllowed(true)
    trackUsage('screenshot_read')
    expect(usageAllowed()).toBe(false)
    expect(sanitizeTelemetryEvent({url:'/money'})).toBeNull()
    await tick()
    expect(send).not.toHaveBeenCalled()
  })
  it('never collects when storage cannot be checked, offline, or signed out', async () => {
    vi.spyOn(localStorage, 'getItem').mockImplementationOnce(() => {throw new Error('blocked')})
    trackUsage('chat_sent')
    await tick()
    expect(send).not.toHaveBeenCalled()
    vi.stubGlobal('navigator',{onLine:false})
    trackUsage('chat_sent')
    configureUsageSink(null)
    await tick()
    expect(send).not.toHaveBeenCalled()
  })
  it('bounds concurrent requests and drops overload instead of queuing history', async () => {
    let finish = () => {}
    const pending = new Promise<void>(resolve => {finish=resolve})
    const busy = vi.fn(() => pending)
    configureUsageSink(busy)
    for(let i=0;i<8;i++) trackUsage('dashboard_filters_opened')
    await tick()
    expect(busy).toHaveBeenCalledTimes(4)
    finish(); await tick()
    expect(busy).toHaveBeenCalledTimes(4)
  })
})
