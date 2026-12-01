import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, ChevronDown, ReceiptText, Tag, UsersRound } from 'lucide-react'
import type { Transaction } from '../types'
import { formatMoney } from '../lib/money'

const categoryEmoji: Record<string, string> = {
  groceries: '🛒', 'food & dining': '🍜', transport: '🚕', travel: '🧳', salary: '↙', bills: '⌁', entertainment: '🎬'
}
const rowDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' })
type Props = {
  transaction: Transaction; compact?: boolean; onSelect?: () => void
  onEditCategory?: () => void; suggestedCategory?: string | null; editingCategory?: boolean
}

export function TransactionRow({ transaction, compact = false, onSelect, onEditCategory, suggestedCategory, editingCategory = false }: Props) {
  const isIncome = transaction.kind === 'credit'
  const isTransfer = transaction.kind === 'transfer'
  const isSettlement = transaction.kind === 'settlement'
  const isAdjustment = transaction.kind === 'adjustment'
  const isIncoming = isIncome || ((isSettlement || isAdjustment) && transaction.movementDirection === 'in')
  const MovementIcon = isTransfer ? ArrowLeftRight : isIncoming ? ArrowDownLeft : ArrowUpRight
  const triggerProps = {
    type: 'button' as const, onClick: onEditCategory, 'aria-expanded': editingCategory,
    'aria-controls': editingCategory ? 'expense-category-editor-' + transaction.id : undefined,
    id: 'expense-category-trigger-' + transaction.id
  }

  return <article className={`relative grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-2.5 rounded-xl text-left sm:gap-x-3 ${compact ? 'py-3' : 'px-1 py-3 sm:px-2 sm:py-4'}`}>
    <div className={`row-span-2 grid h-9 w-9 place-items-center rounded-xl text-base sm:h-10 sm:w-10 ${isIncoming ? 'bg-moss-100 text-moss-800' : 'bg-[#f2f3ef] dark:bg-night-raised'}`} aria-hidden>
      {isTransfer ? <ArrowLeftRight className="h-5 w-5" /> : isSettlement ? <UsersRound className="h-5 w-5" /> : categoryEmoji[transaction.category.toLowerCase()] ?? <ReceiptText className="h-5 w-5" />}
    </div>
    {onSelect ? <button type="button" onClick={onSelect} aria-label={`View ${transaction.merchant} transaction details`} className="min-w-0 break-words text-left text-[15px] font-semibold leading-snug text-ink after:absolute after:inset-0 after:rounded-xl hover:underline focus:outline-none focus-visible:after:ring-2 focus-visible:after:ring-moss-400 sm:truncate">{transaction.merchant}</button>
      : <p className="min-w-0 truncate text-[15px] font-semibold text-ink">{transaction.merchant}</p>}
    <p className={`whitespace-nowrap text-right text-[15px] font-bold tabular-nums ${isIncoming ? 'text-moss-700' : 'text-ink'}`}>{isTransfer ? '' : isIncoming ? '+' : '−'}{formatMoney(transaction.amountPaise)}</p>
    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-[#68756e] tone-muted">
      {isTransfer ? <span className="break-words [overflow-wrap:anywhere]">{transaction.account} → {transaction.destinationAccount ?? 'Destination account'}</span> : <>
        {onEditCategory && !suggestedCategory
          ? <button {...triggerProps} aria-label={`Change category for ${transaction.merchant}: ${transaction.category}`} className="relative z-[1] inline-flex min-h-6 max-w-full items-center gap-0.5 rounded font-semibold text-moss-800 hover:underline focus-visible:outline-moss-500 dark:text-moss-200"><span className="truncate">{transaction.category}</span><ChevronDown className="h-3 w-3 shrink-0" aria-hidden /></button>
          : <span className="inline-flex max-w-full items-center gap-1"><MovementIcon className="h-3 w-3 shrink-0" aria-hidden /><span className="truncate">{transaction.category}</span></span>}
        <span aria-hidden>·</span><span className="min-w-0 break-words [overflow-wrap:anywhere]">{transaction.account}</span>
      </>}
    </div>
    <time dateTime={transaction.occurredAt} className="mt-1 whitespace-nowrap text-right text-xs tabular-nums text-[#68756e] tone-muted">{rowDate.format(new Date(transaction.occurredAt+'T12:00:00'))}</time>
    {suggestedCategory && onEditCategory && <button {...triggerProps} className="relative z-[1] col-span-2 col-start-2 mt-2 inline-flex min-h-8 max-w-full items-center gap-1.5 justify-self-start rounded-full border border-moss-200 bg-moss-50 px-2.5 text-xs font-semibold text-moss-800 hover:border-moss-400 focus-visible:outline-moss-500 dark:border-night-border dark:bg-night-raised dark:text-moss-200">
      <Tag className="h-3 w-3" aria-hidden /> Suggested: {suggestedCategory}<ChevronDown className="h-3 w-3 shrink-0" aria-hidden />
    </button>}
    {transaction.memberSplits.length > 0 && <p className="col-span-2 col-start-2 mt-2 flex items-center gap-1.5 text-xs font-medium text-moss-700"><UsersRound className="h-3.5 w-3.5 shrink-0" aria-hidden /> Split with {transaction.memberSplits.map(split => split.memberName).join(', ')} · your share {formatMoney(transaction.personalSharePaise)}</p>}
  </article>
}
