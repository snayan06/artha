import type { ManagedAccount } from '../types'

export type BalancePlanRow = {name:string; account?:ManagedAccount; target:number}
export const balanceNameKey=(value:string)=>value.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase()
const amount=/^(credit\s+)?(-?)(?:₹\s*)?(\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.(\d{1,2}))?$/iu

/** A deliberately strict input format. Never guess which saved account a name refers to. */
export function parsePastedBalances(text:string,accounts:ManagedAccount[]):BalancePlanRow[]{
  if(text.length>8000)throw new Error('Paste fewer than 8,000 characters at a time.')
  const lines=text.split(/\r?\n/u)
  if(!text.trim() || lines.filter(l=>l.trim()).length>50)throw new Error('Paste between 1 and 50 account rows.')
  const seen=new Set<string>()
  return lines.flatMap((line,index)=>{
    if(!line.trim())return []
    const fail=(message:string):never=>{throw new Error(`Line ${index+1}: ${message}`)}
    const parts=line.split('|')
    if(parts.length!==2)fail('use Account name | balance.')
    const raw=parts[0].normalize('NFKC').trim()
    const create=/^new bank\s*:/iu.test(raw)
    const name=(create?raw.replace(/^new bank\s*:/iu,''):raw).trim().replace(/\s+/gu,' ')
    if(!name || name.length>80 || /[\p{Cc}\p{Cf}]/u.test(name))fail('enter a valid account name (up to 80 characters).')
    const norm=balanceNameKey(name)
    if(seen.has(norm))fail('this account already appears in your snapshot.')
    seen.add(norm)
    const matches=accounts.filter(a=>balanceNameKey(a.name)===norm)
    const active=matches.filter(a=>!a.isArchived)
    const existing=active[0]
    if(active.length>1)fail('more than one account matches. Rename the accounts first.')
    if(create && matches.length)fail('that name already exists. For an active account, remove “New bank:”; restore it first if archived.')
    if(!create && !existing)fail(matches.length?'this account is archived. Restore it first.':'no saved account matches. Use its exact name or “New bank: Name”.')
    if(existing && existing.currency!=='INR')fail('only rupee balances are supported.')
    const m=amount.exec(parts[1].trim())
    if(!m)return fail('enter a rupee amount, e.g. 1,234.56 (up to two decimals).')
    const isCard=existing?.kind==='credit_card'
    if(isCard && m[2])fail('enter the outstanding amount as positive, or “credit 50” for an overpayment.')
    if(m[1] && !isCard)fail('“credit” only applies to credit cards.')
    const cents=Number(m[3].replaceAll(',','')+(m[4]??'').padEnd(2,'0'))
    if(!Number.isSafeInteger(cents))fail('amount is too large.')
    return [{name:existing?.name??name,account:existing,target:cents && (m[2] || (isCard && !m[1]))?-cents:cents}]
  })
}
