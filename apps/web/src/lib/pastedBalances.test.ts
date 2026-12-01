import {describe,expect,it} from 'vitest'
import type {ManagedAccount} from '../types'
import {parsePastedBalances} from './pastedBalances'
function account(name:string,kind:ManagedAccount['kind']='bank',isArchived=false):ManagedAccount{return {name,kind,isArchived,id:name,currency:'INR',openingBalancePaise:0,currentBalancePaise:0,creditLimitPaise:null,statementDay:null,paymentDueDay:null}}
const accounts=[account('Daily Bank'),account('Spare Card','credit_card'),account('Closed bank','bank',true)]
describe('pasted balance snapshot',()=>{
  it('uses exact names, integer paise, explicit new banks and card liability signs',()=>{
    expect(parsePastedBalances(' DAILY  BANK | ₹1,27,630.02\nSpare Card | 19.20\nNew bank: Trip Savings | 0',accounts).map(r=>[r.name,r.target,r.account?.kind]))
      .toEqual([['Daily Bank',12763002,'bank'],['Spare Card',-1920,'credit_card'],['Trip Savings',0,undefined]])
    expect(parsePastedBalances('Spare Card | credit ₹13.03',accounts)[0].target).toBe(1303)
    expect(parsePastedBalances('Daily Bank | -13.03',accounts)[0].target).toBe(-1303)
  })
  it.each(['Daily | 25','Daily Bank | 20.123','Daily Bank | 1,2.03','Daily Bank | 12e3',
    'Daily Bank | 5\ndaily BANK | 5','New bank: closed bank | 0','Closed bank | 0','New bank: Daily Bank | 2',
    'Spare Card | -10','Daily Bank | credit 25','Daily Bank | 900719925474100','New bank: | 3'])('rejects ambiguous, malformed or conflicting inputs: %s',text=>{
    expect(()=>parsePastedBalances(text,accounts)).toThrow(/Line [12]:/)
  })
})
