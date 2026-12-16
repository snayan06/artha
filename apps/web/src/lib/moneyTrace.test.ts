import { describe, expect, it } from 'vitest'
import {readMoneyTrace} from './moneyTrace'

describe('request details',()=>{
  const trace={id:'02907f99-ae50-4bcf-8a5f-a6ac9e9de343',elapsed_ms:1200,status:'timeout',
    steps:[{stage:'model_route',status:'timeout',duration_ms:1200,start_ms:0}]}
  it('returns only safe fields, including on a timeout',()=>{
    expect(readMoneyTrace({...trace,text:'private question',steps:[{...trace.steps[0],output:'secret'}]})).toEqual(trace)
  })
  it('rejects unrecognized names, unknown references and invalid timings',()=>{
    for(const v of [{...trace,id:'private'},{...trace,steps:[{...trace.steps[0],stage:'private'}]},
      {...trace,elapsed_ms:-1},{...trace,steps:Array(41).fill(trace.steps[0])}]) expect(readMoneyTrace(v)).toBeUndefined()
  })
})
