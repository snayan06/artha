import { useEffect, useRef, useState } from 'react'
import { ExpenseCategoryPicker } from './ExpenseCategoryPicker'
import { matchExpenseCategory } from '../lib/expenseCategoryHint'
import { Button } from './ui'
import type { CaptureCategory, Transaction } from '../types'

type Props = {
  transaction: Transaction; categories: CaptureCategory[]; suggestion: string | null
  onCreate?: (name: string) => Promise<CaptureCategory>
  onSave: (category: CaptureCategory) => Promise<void>; onClose: () => void
}

export function SavedExpenseCategoryEditor({transaction, categories, suggestion, onCreate, onSave, onClose}: Props) {
  const [choice,setChoice] = useState(() => (suggestion && matchExpenseCategory(suggestion,categories)?.name) || transaction.category)
  const [added,setAdded] = useState<CaptureCategory[]>([])
  const [working,setWorking] = useState(false)
  const [naming,setNaming] = useState(false)
  const [error,setError] = useState('')
  const locked = useRef(false), heading = useRef<HTMLHeadingElement>(null)
  const available = [...categories,...added.filter(c => !categories.some(existing => existing.id === c.id))]
  const selected = matchExpenseCategory(choice,available)
  useEffect(() => { heading.current?.focus({preventScroll:true}) }, [])

  async function create(name:string) {
    if (!onCreate || locked.current) throw new Error('The category is unavailable.')
    locked.current = true; setWorking(true)
    try {
      const category = await onCreate(name)
      setAdded(previous => [...previous.filter(c => c.id !== category.id),category])
      return category
    } finally { locked.current = false; setWorking(false) }
  }
  async function save() {
    if (!selected || naming || locked.current || selected.name === transaction.category) return
    setError(''); locked.current = true; setWorking(true)
    try { await onSave(selected) }
    catch { setError('Couldn’t verify the category change. Check your connection or refresh the ledger before trying again.') }
    finally { locked.current = false; setWorking(false) }
  }
  return <section id={'expense-category-editor-'+transaction.id} aria-label={'Choose a category for '+transaction.merchant}
    onKeyDown={event=>{if(event.key==='Escape' && !locked.current){event.preventDefault();onClose()}}}
    className="mx-1 mb-3 grid gap-2 rounded-xl border border-line bg-[#f8faf8] p-3 dark:border-night-border dark:bg-night-raised sm:ml-14 sm:max-w-md">
    <h2 ref={heading} tabIndex={-1} className="text-sm font-semibold outline-none">Change category</h2>
    <p className="tone-muted text-xs">Only the category changes. The amount and account stay the same.</p>
    <ExpenseCategoryPicker categories={available} value={choice} description={transaction.merchant} disabled={working}
      onChange={name=>{setChoice(name);setError('')}} onCreate={onCreate ? create : undefined} onEditingChange={setNaming} />
    {error && <p className="text-sm text-red-800 dark:text-red-200" role="alert">{error}</p>}
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" disabled={working || naming || !selected || selected.name===transaction.category} onClick={()=>void save()}>Save category</Button>
      <Button type="button" variant="ghost" disabled={working} onClick={onClose}>Close</Button>
    </div>
  </section>
}
