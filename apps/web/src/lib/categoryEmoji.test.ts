import { describe, expect, it } from 'vitest'
import { categoryEmoji, categoryOptionText } from './categoryEmoji'

describe('category display', () => {
  it('handles stored names, casing and common conjunctions without reclassifying purchases', () => {
    expect(categoryEmoji('Food & Dining')).toBe('🍽️')
    expect(categoryEmoji('  food AND dining ')).toBe('🍽️')
    expect(categoryEmoji('Travel')).toBe('🧳')
    expect(categoryEmoji('Salary')).toBe('💼')
    expect(categoryEmoji('Travel fund for next year')).toBe('🏷️')
  })
  it('preserves custom names, existing emojis, empty labels and keyboard lookup', () => {
    expect(categoryOptionText('Travel')).toBe('Travel 🧳')
    expect(categoryOptionText('Ceramics')).toBe('Ceramics 🏷️')
    expect(categoryOptionText('🎨 Crafts')).toBe('🎨 Crafts')
    expect(categoryOptionText('')).toBe('')
  })
})
