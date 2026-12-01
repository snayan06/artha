import { mapDraftMetadata } from './api'
import type { TransactionDraft } from '../types'

const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)

// Diary drafts use the editor's camelCase shape. Restore each optional annotation
// through the same bounded validator as capture responses before rendering it.
export function restoreReviewAnnotations(v: { metadata?: unknown; categorySuggestion?: unknown }):
  Pick<TransactionDraft, 'metadata' | 'categorySuggestion'> {
  const result: Pick<TransactionDraft, 'metadata' | 'categorySuggestion'> = {}
  if (v.categorySuggestion != null) {
    try { result.categorySuggestion = mapDraftMetadata({category_suggestion:v.categorySuggestion}).categorySuggestion }
    catch { /* An unreadable old suggestion does not discard the transaction. */ }
  }
  const m = v.metadata
  if (!record(m) || m.version !== 1 || !record(m.evidence) || !Array.isArray(m.attributes)
    || m.attributes.length > 8 || Object.keys(m.evidence).length > 6) return result
  const evidence = (e: unknown) => record(e)
    ? {source:e.source, confidence:e.confidence, review_status:e.reviewStatus} : e
  try {
    result.metadata = mapDraftMetadata({metadata:{
      version:m.version, evidence:Object.fromEntries(Object.entries(m.evidence).map(([k,e])=>[k,evidence(e)])),
      attributes:m.attributes.map(a=>record(a)
        ? {key:a.key, value:a.value, source:a.source, confidence:a.confidence, review_status:a.reviewStatus} : a),
    }}).metadata
  } catch { /* Unknown annotations are never passed through to the editor. */ }
  return result
}
