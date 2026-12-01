import {describe, expect, it} from 'vitest'
import {expenseCategoryHint,matchExpenseCategory} from './expenseCategoryHint'
import type {CaptureCategory} from '../types'

describe('review-only expense category suggestions',()=>{
  it.each([
    ['hotel booking','Travel'],['hotel jaipur','Travel'],['a room in Goa','Travel'],['overnight stay','Travel'],
    ['dinner at the hotel','Food & Dining'],['a cab to the hotel','Transport'],['monthly room rent','Housing'],
    ['apartment deposit paid to my landlord','Housing'],['vegetables from the supermarket','Groceries'],
    ['pharmacy via Cedar credit card','Health'],['paratha paid using Travel credit card','Food & Dining'],
    ['charger paid using Hotel Rewards credit card',null],['hotel refund',null],['unknown merchant',null],
    ['spare room shelf',null],['jaipur',null],['hotel room and dinner',null]
  ])('%s -> %s',(description,expected)=>expect(expenseCategoryHint(description as string)).toBe(expected))

  it('prefers a single existing household equivalent, not unrelated income or a guess between alternatives',()=>{
    const trips:CaptureCategory={id:'t',name:'Trips',kind:'expense'}
    const label=(categories:CaptureCategory[])=>expenseCategoryHint('hotel room',categories)
    expect(label([trips,{id:'i',name:'Travel',kind:'income'}])).toBe('Trips')
    expect(label([trips,{id:'t2',name:'Travel & Holidays',kind:'expense'}])).toBeNull()
    expect(label([trips,{id:'t3',name:'TRAVEL',kind:'both'}])).toBe('TRAVEL')
    expect(matchExpenseCategory(' trIPS ',[trips])).toBe(trips)
    expect(matchExpenseCategory('Travel',[trips])).toBeUndefined()
  })
})
