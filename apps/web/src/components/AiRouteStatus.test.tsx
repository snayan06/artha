import { afterEach,expect,it,vi } from 'vitest'
import { cleanup,render,screen } from '@testing-library/react'
import { QuickAddStatus,ChatPrivacyStatus } from './AiRouteStatus'
import * as api from '../lib/api'
import * as chat from '../lib/moneyChat'
import { moneyConsentKey,setMoneyConsent } from '../lib/moneyConsent'
afterEach(()=>{cleanup();vi.restoreAllMocks();localStorage.clear()})
it('describes an approved chat owner without enabling the separate Quick Add model',async()=>{
  vi.spyOn(chat,'getMoneyAgentStatus').mockResolvedValue({configured:true,private_reports:true,default_on:true,provider:'Cloudflare Workers AI',model:'example'})
  vi.spyOn(api,'getAssistantStatus').mockResolvedValue({configured:false,available:false,provider:'gemini',personalDataEnabled:false,isDemo:false,dataPolicy:'sample_only',model:null})
  render(<><ChatPrivacyStatus ownerId="fixture"/><QuickAddStatus/></>)
  expect(await screen.findByText(/On in this browser.*Cloudflare Workers AI/)).toBeVisible()
  expect(await screen.findByText(/Use manual entry here/)).toBeVisible()
})
it('honors a browser opt-out even when the account defaults on',async()=>{
  vi.spyOn(chat,'getMoneyAgentStatus').mockResolvedValue({configured:true,private_reports:true,default_on:true,provider:'Cloudflare Workers AI',model:'example'})
  setMoneyConsent(moneyConsentKey('fixture','Cloudflare Workers AI'),false)
  render(<ChatPrivacyStatus ownerId="fixture"/>)
  expect(await screen.findByText(/Off in this browser/)).toBeVisible()
})
it('distinguishes a failed capability request from a privacy guarantee',async()=>{
  vi.spyOn(chat,'getMoneyAgentStatus').mockRejectedValue(new Error('offline'))
  render(<ChatPrivacyStatus ownerId="fixture"/>)
  expect(await screen.findByText(/Could not verify Money Chat availability/)).toBeVisible()
  expect(screen.queryByText(/not sent/)).toBeNull()
})
