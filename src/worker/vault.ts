// The vault folder on disk: the Markdown notes directly in it. What to write is worked out in
// src/core/vault.ts; this only reads, writes and removes the notes it is told to.
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { VaultFile } from '../core/vault.ts'

/** The largest note read as a list. */
export const MAX_NOTE_BYTES = 5 * 1_048_576

export interface VaultDisk {
  folder: string
  /** Whether the folder is there. A vault that is not (an unplugged drive) is not synced at all. */
  exists(): Promise<boolean>
  /** Every `.md` note directly in the folder. */
  read(): Promise<VaultFile[]>
  write(file: VaultFile): Promise<void>
  remove(name: string): Promise<void>
}

export function vaultDiskAt(folder: string): VaultDisk {
  return {
    folder,
    async exists() {
      try {
        return (await stat(folder)).isDirectory()
      } catch {
        return false
      }
    },
    async read() {
      const entries = await readdir(folder, { withFileTypes: true })
      const notes = entries.filter((entry) => entry.isFile() && /\.md$/i.test(entry.name))
      const files: VaultFile[] = []
      for (const entry of notes) {
        const path = join(folder, entry.name)
        let size: number
        try {
          size = (await stat(path)).size
        } catch {
          // Gone between listing and reading: it is not there.
          continue
        }
        // No list note is anywhere near this big. Reading one would take the worker down (and
        // skipping it would read as the list removed in the vault), so nothing is synced.
        if (size > MAX_NOTE_BYTES) {
          throw new Error(`${entry.name} is ${(size / 1_048_576).toFixed(0)} MB, too big to be a list: not syncing until it is fixed or removed`)
        }
        try {
          files.push({ name: entry.name, text: await readFile(path, 'utf8') })
        } catch {
          // Gone between listing and reading: it is not there.
        }
      }
      return files
    },
    async write({ name, text }) {
      await writeFile(join(folder, name), text, 'utf8')
    },
    async remove(name) {
      await rm(join(folder, name), { force: true })
    }
  }
}
