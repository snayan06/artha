import type { ManagedAccount } from '../types'

export function accountGroups(accounts: ManagedAccount[]) {
  return [
    {id:'money', title:'Bank accounts & cash', rows:accounts.filter(a=>a.kind==='bank' || a.kind==='cash' || a.kind==='wallet')},
    {id:'cards', title:'Credit cards', rows:accounts.filter(a=>a.kind==='credit_card')},
    {id:'other', title:'Other accounts', rows:accounts.filter(a=>a.kind==='other')},
  ] as const
}

export function cardCycle(account: ManagedAccount) {
  const day = (n: number) => String(n) + (n>=11 && n<=13 ? 'th' : ({1:'st',2:'nd',3:'rd'}[n%10] ?? 'th'))
  return [account.statementDay && `Statement on the ${day(account.statementDay)}`,
    account.paymentDueDay && `Due on the ${day(account.paymentDueDay)}`].filter(Boolean).join(' · ')
}
