import { request } from './api'
import { trackUsage } from './productUsage'
import { isValidTransactionDate } from './date'

const MiB = 1024 * 1024
export const READABLE_IMAGE_TYPES = 'image/jpeg,image/png'
const invalid = () => new Error('Choose a PNG or JPEG screenshot under 10 MB.')
const tooBig = () => new Error('This image is too large. Crop it to the payment or balance you want to read.')
export type ImageSuggestion = { kind: 'transaction' | 'balances' | 'clarify'; suggestion: string; occurredOn?: string; captionContext?: string }

// Bound decoded pixel count before decoding. A tiny compressed PNG can represent a huge canvas.
function dimensions(bytes: ArrayBuffer, type: string): [number, number] {
  const v = new DataView(bytes)
  if (type === 'image/png' && v.byteLength >= 24 && v.getUint32(0) === 0x89504e47 && v.getUint32(4) === 0x0d0a1a0a && v.getUint32(12) === 0x49484452)
    return [v.getUint32(16),v.getUint32(20)]
  if (type === 'image/jpeg' && v.byteLength >= 12 && v.getUint16(0) === 0xffd8) {
    let pos = 2
    while (pos + 4 <= v.byteLength && v.getUint8(pos) === 0xff) {
      while (pos < v.byteLength && v.getUint8(pos) === 0xff) pos++
      if (pos + 3 > v.byteLength) break
      const marker = v.getUint8(pos++), size = v.getUint16(pos)
      if (marker === 0xda || marker === 0xd9 || size < 2 || pos + size > v.byteLength) break
      if ([0xc0,0xc1,0xc2].includes(marker) && size >= 8) return [v.getUint16(pos + 5),v.getUint16(pos + 3)]
      pos += size
    }
  }
  throw invalid()
}

export async function prepareScreenshot(file: File): Promise<Blob> {
  if (!['image/jpeg','image/png'].includes(file.type) || file.size <= 0 || file.size > 10 * MiB) throw invalid()
  const [w,h] = dimensions(await file.arrayBuffer(), file.type)
  if (!w || !h || Math.max(w,h) > 16000 || w * h > 20000000) throw tooBig()
  const url = URL.createObjectURL(file), img = new Image(), canvas = document.createElement('canvas')
  try {
    img.src = url
    await img.decode()
    if (!img.naturalWidth || !img.naturalHeight || img.naturalWidth * img.naturalHeight > 20000000) throw tooBig()
    // Render pixels into a new JPEG: no EXIF, GPS, original filename, or unrelated files leave the browser.
    for (const edge of [2160,1600,1200]) {
      const ratio = Math.min(1,edge / Math.max(img.naturalWidth,img.naturalHeight))
      canvas.width = Math.max(1,Math.round(img.naturalWidth * ratio)); canvas.height = Math.max(1,Math.round(img.naturalHeight * ratio))
      const ctx = canvas.getContext('2d'); if (!ctx) break
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0,0,canvas.width,canvas.height); ctx.drawImage(img,0,0,canvas.width,canvas.height)
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve,'image/jpeg',.84))
      if (blob?.type === 'image/jpeg' && blob.size > 0 && blob.size <= 2 * MiB) return blob
    }
    throw tooBig()
  } finally { URL.revokeObjectURL(url); canvas.width = 0; canvas.height = 0 }
}

export async function readScreenshot(blob: Blob, signal: AbortSignal, provider?: string, message = ''): Promise<ImageSuggestion> {
  if (blob.type !== 'image/jpeg' || !blob.size || blob.size > 2 * MiB) throw tooBig()
  const caption=message.trim()
  if (caption.length>1200) throw new Error('Shorten the message before sending the screenshot.')
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for(let i=0;i<bytes.length;i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192))
  signal.throwIfAborted()
  trackUsage('screenshot_sent')
  const data = await request<unknown>('/api/v1/money-chat/agent/image-preview',{method:'POST',cache:'no-store',signal,
    headers: provider ? {'X-Artha-Provider':provider} : {},
    body:JSON.stringify({mime_type:'image/jpeg', image_base64:btoa(binary), consent:true,...(caption?{caption}:{})})})
  if (!data || typeof data !== 'object' || !('kind' in data) || !['transaction','balances','clarify'].includes(String(data.kind))
    || !('suggestion' in data) || typeof data.suggestion !== 'string' || !data.suggestion.trim() || data.suggestion.length > 220 || /[\r\n]/.test(data.suggestion)) throw new Error('Unverified suggestion.')
  const occurredOn=data.kind==='transaction' && 'occurred_on' in data && typeof data.occurred_on==='string' && isValidTransactionDate(data.occurred_on) ? data.occurred_on : undefined
  const captionContext='caption_context' in data ? data.caption_context : undefined
  if (data.kind==='transaction' && caption && (typeof captionContext!=='string' || captionContext.length>1200)) throw new Error('Unverified caption.')
  trackUsage('screenshot_read')
  return {kind:data.kind as ImageSuggestion['kind'],suggestion:data.suggestion.trim(),...(occurredOn?{occurredOn}:{}),...(typeof captionContext==='string'?{captionContext}:{})}
}
