import type { TransactionDraft } from '../types'

type Basis = 'description_account' | 'description' | 'account' | 'amount_day'
export type DuplicateCheck = {basis:'unavailable'} | {basis:Basis; id:string}
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i

// A match is a bounded server hint, never trusted copy or an external URL.
export function readDuplicateCheck(value: unknown): DuplicateCheck | undefined {
  if (!value || typeof value !== 'object' || !('basis' in value)) return
  if (value.basis === 'unavailable') return {basis:'unavailable'}
  if ((value.basis === 'description_account' || value.basis === 'description' || value.basis === 'account' || value.basis === 'amount_day')
    && 'id' in value && typeof value.id === 'string' && uuid.test(value.id)) return {basis:value.basis,id:value.id}
}

export function storedDuplicate(stored: unknown): DuplicateCheck | undefined {
  return stored && typeof stored === 'object' && 'duplicateCheck' in stored ? readDuplicateCheck(stored.duplicateCheck) : undefined
}

export function retainedDuplicate(stored: unknown, previous: TransactionDraft, next: TransactionDraft) {
  const match = storedDuplicate(stored)
  if (!match || next.kind !== 'debit' || next.amountPaise !== previous.amountPaise || next.occurredAt !== previous.occurredAt
    || next.merchant !== previous.merchant || (previous.sourceAccountId != null && previous.sourceAccountId !== next.sourceAccountId)) return {}
  return {duplicateCheck:match}
}

export const duplicateEvidence: Record<Basis,string> = {
  description_account:'The amount, date, description and payment account match a saved expense.',
  description:'The amount, date and description match a saved expense.',
  account:'There’s a saved expense for the same amount on the same day from this account.',
  amount_day:'There’s a saved expense for the same amount on the same day.',
}
