import {describe,it,expect} from 'vitest'
import {accountReplies} from './accountReply'
const accounts=[{id:'b',name:'Cedar Bank',kind:'bank' as const},{id:'c',name:'Cedar Platinum',kind:'credit_card' as const}]
describe('answers to the payment picker',()=>{
  it('never silently chooses a bank over a card at the same institution',()=>{
    expect(accountReplies('cedar',accounts)).toEqual(accounts)
    expect(accountReplies('  CEDAR Platinum ',accounts)).toEqual([accounts[1]])
  })
  it.each(['credit card','cc','bank','Cedar?','50 Cedar','show my balances',''])('does not swallow a new turn: %s',text=>{
    expect(accountReplies(text,accounts)).toEqual([])
  })
})
