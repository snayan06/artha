// An action is the entire payload. Do not add attributes, DOM events, URLs or identifiers.
export const USAGE_ACTIONS = [
  'chat_sent', 'dashboard_question_sent', 'draft_ready', 'batch_ready', 'clarification_shown',
  'answer_shown', 'assistant_failed', 'entry_saved', 'screenshot_sent', 'screenshot_read',
  'dashboard_filters_opened', 'dashboard_entry_opened'
] as const
type UsageAction = typeof USAGE_ACTIONS[number]
type Sink = (action: UsageAction) => Promise<unknown>
const names = new Set<string>(USAGE_ACTIONS)
const key = 'artha.privacy.usage.v1'
let sink: Sink | null = null
let inFlight = 0
let volatileOptOut = false

export function browserPrivacySignal(): boolean {
  return typeof navigator === 'undefined' || navigator.doNotTrack === '1'
    || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true
}
export function usageAllowed(): boolean {
  if (volatileOptOut || browserPrivacySignal()) return false
  try { return localStorage.getItem(key) !== 'off' } catch { return false }
}
export function setUsageAllowed(allow: boolean) {
  volatileOptOut = !allow
  try { localStorage.setItem(key, allow ? 'on' : 'off') } catch { /* Fail closed if storage is unavailable. */ }
}
export function configureUsageSink(next: Sink | null) { sink = next }
export function trackUsage(action: UsageAction): void {
  if (!sink || !names.has(action) || !usageAllowed() || navigator.onLine === false || inFlight >= 4) return
  const submit = sink
  inFlight++
  // Never block capture, retry, log, or put the event into offline storage.
  void Promise.resolve().then(() => sink === submit && usageAllowed() ? submit(action) : undefined)
    .catch(() => undefined).finally(() => { inFlight-- })
}
