import { categoryEmoji } from '../lib/categoryEmoji'

export function CategoryLabel({ name }: { name: string }) {
  const emoji = categoryEmoji(name)
  return <>{emoji && <span aria-hidden="true">{emoji}{' '}</span>}{name}</>
}
