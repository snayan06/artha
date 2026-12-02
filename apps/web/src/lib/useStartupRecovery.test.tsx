import {act,cleanup,renderHook} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {useStartupRecovery} from './useStartupRecovery'
afterEach(()=>{cleanup();vi.useRealTimers();vi.restoreAllMocks()})
it('retries checked reads when visible, backs off, and stops after success',async()=>{
  vi.useFakeTimers()
  const read=vi.fn().mockResolvedValue(undefined)
  const {rerender}=renderHook(({failed,busy}:{failed:boolean;busy:boolean})=>useStartupRecovery(failed?'setup':null,failed,busy,read),{initialProps:{failed:true,busy:false}})
  await act(()=>vi.advanceTimersByTimeAsync(3000));expect(read).toHaveBeenCalledTimes(1)
  rerender({failed:false,busy:true});rerender({failed:true,busy:false})
  await act(()=>vi.advanceTimersByTimeAsync(9999));expect(read).toHaveBeenCalledTimes(1)
  await act(()=>vi.advanceTimersByTimeAsync(1));expect(read).toHaveBeenCalledTimes(2)
  rerender({failed:false,busy:false})
  await act(()=>vi.advanceTimersByTimeAsync(65000));expect(read).toHaveBeenCalledTimes(2)
})
it('waits while offline then retries once on reconnection; a duplicate wake cannot start a second read',async()=>{
  vi.useFakeTimers()
  const online=vi.spyOn(navigator,'onLine','get').mockReturnValue(false)
  let done!:()=>void; const read=vi.fn(()=>new Promise<void>(r=>{done=r}))
  renderHook(()=>useStartupRecovery('ledger',true,false,read))
  await act(()=>vi.advanceTimersByTimeAsync(60000));expect(read).not.toHaveBeenCalled()
  online.mockReturnValue(true)
  act(()=>{window.dispatchEvent(new Event('online'));window.dispatchEvent(new Event('focus'))})
  expect(read).toHaveBeenCalledTimes(1); await act(async()=>done())
})
it('does not automatically retry a denied or expired session',async()=>{
  vi.useFakeTimers(); const read=vi.fn().mockResolvedValue(undefined)
  const {result}=renderHook(()=>useStartupRecovery('ledger',false,false,read))
  window.dispatchEvent(new Event('online'));await act(()=>vi.advanceTimersByTimeAsync(120000));expect(read).not.toHaveBeenCalled()
  await act(()=>result.current());expect(read).toHaveBeenCalledTimes(1)
})
