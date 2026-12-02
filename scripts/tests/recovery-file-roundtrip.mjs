// Used by the disposable-DB test below; stdin and stdout contain synthetic data only.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, unlink, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encryptRecoveryBundle, decryptRecoveryBundle } from '../../apps/web/src/lib/recovery.ts'

const passphrase = 'Disposable fixture passphrase'
let input = ''
for await (const chunk of process.stdin) input += chunk
const bundle = JSON.parse(input)
assert.equal(bundle.household.name, 'Recovery source')
const parent = await mkdtemp(join(tmpdir(), 'artha-recovery-check-'))
const file = join(parent, 'fixture.artha')
try {
  const envelope = await encryptRecoveryBundle(bundle, passphrase)
  await writeFile(file, envelope, {mode: 0o600, flag: 'wx'})
  const downloaded = await readFile(file, 'utf8')
  assert(!downloaded.includes('Unconfirmed snack'))
  await assert.rejects(decryptRecoveryBundle(downloaded, 'Wrong fixture passphrase'))
  const recovered = await decryptRecoveryBundle(downloaded, passphrase)
  assert.deepEqual(recovered, bundle)
  process.stdout.write(JSON.stringify(recovered))
} finally {
  await unlink(file).catch(err => { if (err.code !== 'ENOENT') throw err })
  await rmdir(parent)
}
