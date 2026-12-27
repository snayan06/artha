import { webcrypto } from 'node:crypto'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import * as diary from '../lib/moneyChat'
import * as usage from '../lib/productUsage'
import { RouterProvider } from '../lib/router'
import type { CaptureContext } from '../types'
import { MoneyChatPage } from './MoneyChatPage'

const context: CaptureContext = {
  accounts: [{id:'bank', name:'Birch', kind:'bank'}],
  categories: [{id:'transport', name:'Transport', kind:'expense'}],
}
const stamp = '2026-05-03T08:00:00Z'
const listEvidence = 'Also in this list: Parking · ₹50 · 03 May 2026 · 07:12 IST · Birch'
const ledgerEvidence = 'Similar entry already in ledger: Petrol · ₹87 · 03 May 2026 · time not recorded · Birch'
function item(name: string, amount: number, evidence: string) {
  return {
    text: name + ' from Birch', comparison: 'possible' as const, match_context: evidence,
    draft: {kind:'expense' as const, amount_paise:amount, description:name, account_id:'bank',
      category:'Transport', occurred_on:'2026-05-03'},
  }
}
const parking = item('Parking', 5000, listEvidence)
const petrol = item('Petrol', 8700, ledgerEvidence)
const plan: diary.AgentBatch = {
  kind:'batch_draft', reconciliation:'2 possible matches.', items:[parking, petrol],
}
const mount = () => render(<RouterProvider>
  <MoneyChatPage ownerId="match-context-fixture" members={[]} context={context}
    onConfirmed={vi.fn()} onAccountChanged={vi.fn()}/>
</RouterProvider>)

describe('possible-match evidence', () => {
  beforeAll(() => {
    if (!crypto.subtle) Object.defineProperty(globalThis, 'crypto', {value:webcrypto, configurable:true})
  })
  afterEach(() => {cleanup(); vi.restoreAllMocks()})

  it('accepts optional single-line evidence only for a possible match in a verified comparison', () => {
    expect(diary.isAgentBatch(plan)).toBe(true)
    expect(diary.isAgentBatch({...plan,items:[{...parking,match_context:undefined}]})).toBe(true)
    expect(diary.isAgentBatch({...plan,items:[{...parking,match_context:'a'.repeat(240)}]})).toBe(true)
    for (const bad of ['', '  ', null, 123, {}, 'a'.repeat(241), 'first\nsecond', 'first\rsecond',
      'first\u2028second', 'first\u2029second']) {
      expect(diary.isAgentBatch({...plan,items:[{...parking,match_context:bad}]})).toBe(false)
    }
    for (const comparison of ['missing', 'account', undefined]) {
      expect(diary.isAgentBatch({...plan,items:[{...parking,comparison}]})).toBe(false)
    }
    expect(diary.isAgentBatch({...plan,reconciliation:undefined})).toBe(false)
    expect(diary.isAgentBatch({...plan,items:[petrol,{
      text:'Unverified line', needs_review:true, comparison:'possible', match_context:listEvidence,
    }]})).toBe(false)
  })

  it('keeps each source with its own unsaved draft after a reload; skips never confirm money', async () => {
    const parent: diary.DiaryRow = {id:'fixture-parent', text:'Fictional payments for 3 May',
      created_at:stamp, updated_at:stamp, version:2, status:'pending', draft:plan, reply:null, receipt_id:null}
    const rows = new Map([[parent.id, parent]])
    vi.spyOn(usage, 'trackUsage').mockImplementation(() => {})
    vi.spyOn(diary, 'getMoneyAgentStatus').mockResolvedValue({
      configured:false, private_reports:false, provider:'fixture', model:'fixture',
    })
    vi.spyOn(diary, 'listDiary').mockImplementation(async () => ({items:[...rows.values()], has_more:false}))
    vi.spyOn(diary, 'addDiary').mockImplementation(async (id, text) => {
      const child: diary.DiaryRow = {...parent, id, text, version:1, draft:null}
      rows.set(id, child)
      return child
    })
    vi.spyOn(diary, 'patchDiary').mockImplementation(async (previous, status, draft, reply) => {
      const next = {...previous, draft, reply, status, version:previous.version + 1}
      rows.set(next.id, next)
      return next
    })
    const confirm = vi.spyOn(diary, 'confirmDiary').mockRejectedValue(new Error('unexpected ledger write'))
    const parse = vi.spyOn(diary, 'runMoneyAgent').mockRejectedValue(new Error('unexpected model request'))
    const first = mount()
    await userEvent.click(await screen.findByRole('button', {name:'Continue preparing drafts'}))
    await screen.findByText(ledgerEvidence)
    await vi.waitFor(() => expect(rows.get(parent.id)?.status).toBe('answered'))
    const children = [...rows.values()].filter(r => r.id !== parent.id)
    expect(children.map(r => r.draft)).toMatchObject([
      {comparison:'possible', match_context:listEvidence}, {comparison:'possible', match_context:ledgerEvidence},
    ])
    first.unmount()
    const second = mount()
    for (const [name, display] of [['Parking',listEvidence], ['Petrol',ledgerEvidence]]) {
      const heading = await screen.findByRole('heading', {name})
      const card = within(heading.closest('article')!)
      expect(card.getByText(display)).toBeVisible()
      expect(card.getByRole('button', {name:'Save from Birch'})).toBeEnabled()
      expect(card.queryByRole('combobox', {name:'Category'})).toBeNull()
    }
    expect(parse).not.toHaveBeenCalled()
    expect(confirm).not.toHaveBeenCalled()
    // A malformed historical record must not print evidence under a missing row.
    second.unmount()
    const [a,b] = children
    rows.set(a.id, {...a, draft:{...a.draft as object, comparison:'missing'}})
    rows.set(b.id, {...b, draft:{...b.draft as object, match_context:'x'.repeat(241)}})
    mount()
    await screen.findByRole('heading', {name:'Parking'})
    expect(screen.queryByText(listEvidence)).toBeNull()
    expect(screen.queryByText('x'.repeat(241))).toBeNull()
    expect(screen.getByText(/There’s a similar entry in your list or ledger/)).toBeVisible()
    await userEvent.click(screen.getByRole('button', {name:'Same payment — skip this entry'}))
    await vi.waitFor(() => expect(rows.get(b.id)?.status).toBe('cancelled'))
    expect(rows.get(a.id)?.status).toBe('pending')
    expect(confirm).not.toHaveBeenCalled()
  })
})
