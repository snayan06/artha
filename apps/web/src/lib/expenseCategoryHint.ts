import type { CaptureCategory } from '../types'

const normalized = (s: string) => s.trim().toLowerCase().replace(/\s+/gu, ' ')
const equivalentsByLabel: Readonly<Record<string, readonly string[]>> = {
  Travel:['trip','trips','travel & trips','travel and trips','travel & holidays','travel and holidays'],
  'Food & Dining':['food and dining','dining','food'],
  Transport:['transportation','transit'], Health:['healthcare'], Housing:['home & rent'],
}

/** Labels only, never a transaction parser. Prefer the item purchased over its venue or tender. */
export function expenseCategoryHint(description: string, categories: readonly CaptureCategory[] = []): string | null {
  const label = classifyPurchase(description)
  if (!label) return null
  const existing = matchExpenseCategory(label,categories)
  if (existing) return existing.name
  // Reuse equivalent household wording. Do not choose between two plausible
  // alternatives or treat a free-text custom name as equivalent during creation.
  const equivalents = categories.filter(c=>c.kind !== 'income' && equivalentsByLabel[label]?.includes(normalized(c.name)))
  return equivalents.length === 1 ? equivalents[0].name : equivalents.length ? null : label
}

function classifyPurchase(description: string): string | null {
  const text = normalized(description.slice(0, 1600))
    // A co-branded card can be named after a travel or food brand.
    .replace(/\b(?:paid\s+)?(?:via|using|with|on|by|from)\s+(?:[\w’-]+\s+){0,6}(?:credit\s+card|debit\s+card|card|upi|bank\s+account)\b/g, ' ')
  if (!text || /\b(?:salary|refund|reimbursement|transfer|card\s+(?:payment|bill|repayment))\b/.test(text)) return null
  // "Lunch at a hotel" is a meal. "A room and dinner" is a mixed purchase.
  if (/(?:\band\b|\+)/.test(text) && /\b(?:hotel|room|stay|lodging)\b/.test(text)
    && /\b(?:breakfast|lunch|dinner|taxi|flight)\b/.test(text)) return null
  if (/\b(?:rent|landlord|security deposit|lease)\b/.test(text)) return 'Housing'
  if (/\b(?:breakfast|lunch|dinner|brunch|snack|coffee|chai|paratha|poha|thali|pizza|biryani|restaurant|cafe|dining|swiggy|zomato)\b/.test(text)) return 'Food & Dining'
  if (/\b(?:cab|taxi|bus\s+(?:ticket|fare)|metro|rickshaw|petrol|uber|ola)\b/.test(text)) return 'Transport'
  if (/\b(?:hotel|hotels|motel|guest\s?house|homestay|resort|hostel|airbnb|lodging|accommodation|flights?|airfare|boarding pass)\b|\b(?:room\s+booking|booked\s+(?:a\s+)?room|overnight\s+stay)\b/.test(text)) return 'Travel'
  // Bare "room" is ambiguous (a living room, monthly rent, etc.); a trip or city cue makes lodging plausible.
  if (/\broom\b/.test(text) && /\b(?:trip|holiday|vacation|tour|nights?|jaipur|goa|mumbai|delhi|pune|bengaluru|bangalore|ahmedabad|udaipur|chennai|hyderabad|kolkata)\b/.test(text)) return 'Travel'
  if (/\b(?:grocer(?:y|ies)|supermarket|vegetables)\b/.test(text)) return 'Groceries'
  if (/\b(?:pharmacy|medicines?|doctor|clinic)\b/.test(text)) return 'Health'
  return null
}

/** Return a real expense-capable household category, retaining its chosen casing. */
export function matchExpenseCategory(name: string, categories: readonly CaptureCategory[]): CaptureCategory | undefined {
  const key = normalized(name)
  return key ? categories.find(c => c.kind !== 'income' && normalized(c.name) === key) : undefined
}
