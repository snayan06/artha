import { useEffect, useState } from 'react'
import { getAssistantStatus } from '../lib/api'
import { getMoneyAgentStatus, type AgentStatus } from '../lib/moneyChat'
import type { AssistantRuntimeStatus } from '../types'
import { moneyConsentKey, useMoneyConsent } from '../lib/moneyConsent'

// These are independent server policies. A legacy provider status does not
// describe Money Chat or its permission in this browser.
export function QuickAddStatus() {
  const [status,setStatus]=useState<AssistantRuntimeStatus | null | undefined>()
  useEffect(()=>{let active=true
    getAssistantStatus().then(s=>{if(active)setStatus(s)}).catch(()=>{if(active)setStatus(null)})
    return ()=>{active=false}
  },[])
  const message=status===undefined?'Checking automatic entry availability…':!status?
    'Automatic entry status is unknown. You can enter the details manually.':
    !(status.isDemo || status.personalDataEnabled) ? 'Use manual entry here, or open Money Chat to check its separate assistant options.':
    !status.available?'Automatic entry is unavailable. Manual entry still works.':
    'Automatic entry sends the text you submit and relevant ledger choices to the configured provider for a draft. You review it before saving.'
  return <div role="note" aria-label="AI-assisted capture" className="mb-4 text-sm leading-6 tone-muted"><strong>Quick Add: </strong>{message} <a className="underline" href="/settings">Privacy settings</a></div>
}

export function ChatPrivacyStatus({ownerId}:{ownerId?:string}) {
  const [status,setStatus]=useState<AgentStatus | null | undefined>()
  useEffect(()=>{let active=true
    getMoneyAgentStatus().then(s=>{if(active)setStatus(s)}).catch(()=>{if(active)setStatus(null)})
    return ()=>{active=false}
  },[])
  const allowed=!!status?.configured && status.private_reports===true
  const key=moneyConsentKey(ownerId,allowed?status?.provider:undefined)
  const enabled=useMoneyConsent(key,status?.provider==='Cloudflare Workers AI' && status.default_on===true)
  return <section aria-label="Money Chat privacy"><p className="font-semibold text-ink">Money Chat</p>
    <p>{status===undefined?'Checking Money Chat…':!status?'Could not verify Money Chat availability.':!allowed?'Free-form questions are not enabled for this account.':!ownerId?'Check your assistant preference in Money Chat.':enabled?
      'On in this browser. Sending a message shares its text and selected month with '+status.provider+'. Drafts also use account and category choices.':
      'Off in this browser. Your typed messages are not sent to the Money Chat model.'} Built-in reports read your ledger without an AI provider.</p></section>
}
