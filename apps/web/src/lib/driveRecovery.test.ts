import { generateKeyPairSync, publicEncrypt, randomBytes, createCipheriv, constants, webcrypto } from 'node:crypto'
import { beforeAll, expect, it } from 'vitest'
import { openDriveFile } from './driveRecovery'

beforeAll(() => Object.defineProperty(globalThis, 'crypto', { configurable:true, value:webcrypto }))
const fileOf = (value:string) => ({size:value.length, text:async () => value}) as File

it('reads a sealed scheduled backup with the local key; rejects altered bytes', async () => {
  const keys = generateKeyPairSync('rsa',{modulusLength:3072})
  const keyFile = fileOf(keys.privateKey.export({format:'pem',type:'pkcs8'}).toString())
  const aes = randomBytes(32), nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm',aes,nonce)
  cipher.setAAD(Buffer.from('artha-drive/v1'))
  const payload = {format:'artha-recovery',schema_version:2,diary:[{text:'fictional note'}]}
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload)),cipher.final(),cipher.getAuthTag()])
  const env = {format:'artha-drive',version:1,
    key: publicEncrypt({key:keys.publicKey,oaepHash:'sha256',padding:constants.RSA_PKCS1_OAEP_PADDING},aes).toString('base64'),
    iv:nonce.toString('base64'), data:ciphertext.toString('base64')}
  await expect(openDriveFile(fileOf(JSON.stringify(env)),keyFile)).resolves.toEqual(payload)
  ciphertext[0] ^= 1
  await expect(openDriveFile(fileOf(JSON.stringify({...env,data:ciphertext.toString('base64')})),keyFile)).rejects.toThrow('Nothing was restored')
})
