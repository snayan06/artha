// The private key is selected locally for a restore. Never upload it or cache it.
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
export async function openDriveFile(file: File, recoveryKey: File): Promise<Record<string, unknown>> {
  if (file.size > 12 * 1024 * 1024 || recoveryKey.size > 12000) throw Error('File exceeds the backup size limit.')
  const box = JSON.parse(await file.text())
  const pem = (await recoveryKey.text()).trim()
  if (box.format !== 'artha-drive' || box.version !== 1 || !pem.startsWith('-----BEGIN PRIVATE KEY-----')) {
    throw Error('Choose an Artha Drive file and its original recovery key.')
  }
  try {
    const der = bytes(pem.replace(/-----[^-]+-----|\s/g, ''))
    const priv = await crypto.subtle.importKey('pkcs8', der, {name:'RSA-OAEP', hash:'SHA-256'}, false, ['decrypt'])
    const aes = await crypto.subtle.decrypt({name:'RSA-OAEP'}, priv, bytes(box.key))
    const key = await crypto.subtle.importKey('raw', aes, 'AES-GCM', false, ['decrypt'])
    const raw = await crypto.subtle.decrypt({name:'AES-GCM', iv:bytes(box.iv), additionalData:new TextEncoder().encode('artha-drive/v1')}, key, bytes(box.data))
    const bundle = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(raw))
    if (bundle.format !== 'artha-recovery' || bundle.schema_version !== 2 || !Array.isArray(bundle.diary)) throw Error()
    return bundle
  } catch { throw Error('This backup could not be opened with that key. Nothing was restored.') }
}
