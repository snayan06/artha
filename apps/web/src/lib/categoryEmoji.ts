// Display only. Never use an emoji to identify, classify or save an entry.
const symbols = new Map(Object.entries({
  groceries: '🛒', 'food & dining': '🍽️', housing: '🏠', transport: '🚕',
  shopping: '🛍️', health: '🩺', entertainment: '🎬', other: '🏷️',
  salary: '💼', 'other income': '💰', bills: '🧾', travel: '🧳',
  education: '📚', utilities: '💡', fuel: '⛽', subscriptions: '🔁',
}))

export function categoryEmoji(name: string): string {
  const key = name.trim().toLowerCase().replace(/\s+(?:and|&)\s+/g, ' & ')
  if (!key || /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(name)) return ''
  return symbols.get(key) ?? '🏷️'
}

// Name first so native select menus keep keyboard type-ahead by category name.
export function categoryOptionText(name: string): string {
  const emoji = categoryEmoji(name)
  return emoji ? name + ' ' + emoji : name
}
