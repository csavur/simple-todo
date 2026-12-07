import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { OBSIDIAN_SNIPPET } from '../core/obsidianStyle.ts'
import { vaultRootOf, writeObsidianStyle } from './vault.ts'

test('writes the CSS snippet into the vault the folder is in, and nowhere without one', async () => {
  const root = await mkdtemp(join(tmpdir(), 'simple-todo-vault-'))
  const folder = join(root, 'Work', 'To-dos')
  await mkdir(folder, { recursive: true })
  // Not in a vault yet: nothing is written.
  assert.equal(await writeObsidianStyle(folder), null)
  await mkdir(join(root, '.obsidian'), { recursive: true })
  assert.equal(await vaultRootOf(folder), root)
  const path = await writeObsidianStyle(folder)
  assert.equal(path, join(root, '.obsidian', 'snippets', 'simple-todo.css'))
  assert.equal(await readFile(path as string, 'utf8'), OBSIDIAN_SNIPPET)
})
