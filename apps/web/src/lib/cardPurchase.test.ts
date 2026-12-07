import { describe,expect,it } from 'vitest'
import { isCardPurchase,namedPurchaseCard } from './cardPurchase'

describe('credit card expenses',()=>{
  it.each([
    ['cab via credit card',true],['lunch on Atlas credit-card',true],['120 snack credit card',true],
    ['100 cash for replacement credit card',false],['credit card sleeve paid in cash',false],
    ['80 paid from Mint bank for a replacement credit card',false],['75 paid by debit card',false],
    ['65 photo of my replacement credit card',false],
    ['snack 175 Fern cc',true],['255 paid by CC',true],['60 cream paid in cash',false],
    ['40 for a cc sleeve paid from Moss bank',false],['70 from Fern bank',false],
  ] as const)('restricts the account picker only for a credit-card purchase: %s',(sourceText,expected)=>{
    expect(isCardPurchase({sourceText,kind:'debit'})).toBe(expected)
    expect(isCardPurchase({sourceText,kind:'transfer'})).toBe(false)
  })
  const cards=[{id:'a',name:'Mint',kind:'credit_card'},{id:'b',name:'Mint credit card',kind:'credit_card'},{id:'c',name:'Sage',kind:'credit_card'},{id:'d',name:'My credit card',kind:'credit_card'}] as const
  it.each([
    ['cab with Mint credit card',undefined],['cab with Sage credit-card','c'],['cab via credit card from Sage','c'],
    ['lunch at Sage paid by credit card',undefined],['cab by my credit card',undefined],['by Sage or Mint credit card',undefined],
    ['130 snack Sage cc','c'],['lunch at Sage paid by cc',undefined],['cab via cc from Sage','c'],
  ])('uses unique issuer evidence adjacent to the card mention: %s',(message,id)=>{
    expect(namedPurchaseCard(message,[...cards])?.id).toBe(id)
  })
})
