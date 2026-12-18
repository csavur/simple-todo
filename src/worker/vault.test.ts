// Against a real folder standing in for the vault.
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { MAX_NOTE_BYTES, vaultDiskAt } from './vault.ts'

test('reads the notes, and refuses to sync past a note too big to be a list', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'simple-todo-vault-'))
  try {
    await writeFile(join(folder, 'Home.md'), '- [ ] Buy milk\n')
    await writeFile(join(folder, 'notes.txt'), 'not a note')
    const disk = vaultDiskAt(folder)
    assert.deepEqual(await disk.read(), [{ name: 'Home.md', text: '- [ ] Buy milk\n' }])

    await writeFile(join(folder, 'Huge.md'), '')
    await truncate(join(folder, 'Huge.md'), MAX_NOTE_BYTES + 1)
    await assert.rejects(() => disk.read(), /Huge\.md is \d+ MB, too big to be a list/)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})
