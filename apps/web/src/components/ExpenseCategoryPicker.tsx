import { useId, useRef, useState } from 'react'
import { expenseCategoryHint, matchExpenseCategory } from '../lib/expenseCategoryHint'
import type { CaptureCategory } from '../types'

type Props = {
  categories: CaptureCategory[]; value: string; description: string; disabled?: boolean
  onChange: (name: string) => void
  onCreate?: (name: string) => Promise<CaptureCategory>
  onEditingChange?: (editing:boolean) => void
}
const createOption = '\u0001new-category'
const fieldStyle = 'min-h-11 w-full min-w-0 rounded-xl border border-line bg-white px-3 text-base text-ink outline-none focus-visible:ring-2 focus-visible:ring-moss-400 disabled:opacity-60 dark:border-night-border dark:bg-night-input sm:text-sm'
const actionStyle = 'inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-moss-800 underline-offset-4 hover:bg-moss-50 hover:underline focus-visible:outline-moss-500 disabled:opacity-60 dark:text-moss-200 dark:hover:bg-night-raised'

export function ExpenseCategoryPicker({categories,value,description,disabled=false,onChange,onCreate,onEditingChange}:Props) {
  const id = useId(), [editing,setEditing]=useState(false), [name,setName]=useState('')
  const [busy,setBusy]=useState(false), [error,setError]=useState('')
  const locked = useRef(false), select = useRef<HTMLSelectElement>(null)
  const available = categories.filter(c=>c.kind === 'expense' || c.kind === 'both')
  const selected = matchExpenseCategory(value,available)
  const hint = expenseCategoryHint(description,available), suggested = hint && matchExpenseCategory(hint,available)
  const canSuggest = !selected || selected.name.trim().toLowerCase() === 'other'
  function close(){
    setEditing(false);onEditingChange?.(false);setError('');setName('')
    requestAnimationFrame(()=>select.current?.focus())
  }
  async function add(candidate:string){
    const label=candidate.trim().replace(/\s+/gu,' ')
    if (!onCreate || disabled || locked.current || !label || label.length>80) return
    locked.current=true;setBusy(true);setError('')
    try {
      const chosen = matchExpenseCategory(label,available) ?? await onCreate(label)
      if (chosen.kind === 'income' || !chosen.name.trim()) throw new Error('invalid category')
      onChange(chosen.name);close()
    } catch {
      setError('Couldn’t add that expense category. Try again or choose another name.')
    } finally { locked.current=false;setBusy(false) }
  }
  return <div className="my-1 grid min-w-0 gap-1">
    <div className="flex flex-wrap items-baseline gap-x-2">
      <label htmlFor={id} className="text-xs font-semibold text-ink">Category</label>
      {selected && suggested && selected.id===suggested.id && <span className="tone-muted text-xs">Suggested from your description</span>}
    </div>
    <select ref={select} id={id} name="expense-category" className={fieldStyle} disabled={disabled || busy}
      value={editing ? createOption : selected?.name ?? ''} onChange={e=>{
        const v=e.target.value;setError('')
        if (v===createOption) {setEditing(true);onEditingChange?.(true);setName('');return}
        setEditing(false);onEditingChange?.(false);setName('');onChange(v)
      }}>
      <option value="" disabled>Choose a category</option>
      {available.map(c=><option key={c.id} value={c.name}>{c.name}</option>)}
      {onCreate && <option value={createOption}>＋ New category…</option>}
    </select>
    {!editing && canSuggest && hint && (!suggested || selected?.id!==suggested.id) && (suggested || onCreate) &&
      <button type="button" className={actionStyle+' justify-self-start px-0'} disabled={disabled || busy}
        onClick={()=>suggested ? onChange(suggested.name) : void add(hint)}>
        {suggested ? 'Use '+suggested.name : (busy ? 'Adding…' : 'Add '+hint+' category')}
      </button>}
    {editing && <div className="mt-1 grid gap-1">
      <label htmlFor={id+'-new'} className="text-xs font-semibold text-ink">New category name</label>
      <input id={id+'-new'} autoFocus autoComplete="off" maxLength={80} value={name} placeholder="e.g. Weekend trips"
        className={fieldStyle} disabled={disabled || busy} onChange={e=>{setName(e.target.value);setError('')}}
        onKeyDown={e=>{
          if(e.key==='Enter' && !e.nativeEvent.isComposing){e.preventDefault();void add(name)}
          if(e.key==='Escape' && !busy){e.preventDefault();e.stopPropagation();close()}
        }}/>
      <div className="flex flex-wrap gap-1">
        <button type="button" className={actionStyle} disabled={!name.trim() || disabled || busy} onClick={()=>void add(name)}>{busy ? 'Adding…' : 'Use category'}</button>
        <button type="button" className={actionStyle} disabled={disabled || busy} onClick={close}>Cancel</button>
      </div>
    </div>}
    {error && <p role="alert" className="text-sm text-red-800 dark:text-red-200">{error}</p>}
  </div>
}
