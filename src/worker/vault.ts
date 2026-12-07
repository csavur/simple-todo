// The vault folder on disk: the Markdown notes directly in it. What to write is worked out in
// src/core/vault.ts; this only reads, writes and removes the notes it is told to.
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { OBSIDIAN_SNIPPET, SNIPPET_FILE } from '../core/obsidianStyle.ts'
import type { VaultFile } from '../core/vault.ts'

async function isFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/** The vault a folder is in: the nearest folder at or above it that holds Obsidian's `.obsidian`. */
export async function vaultRootOf(folder: string): Promise<string | null> {
  let current = folder
  for (let depth = 0; depth < 32; depth++) {
    if (await isFolder(join(current, '.obsidian'))) {
      return current
    }
    const parent = dirname(current)
    if (parent === current) {
      return null
    }
    current = parent
  }
  return null
}

/**
 * Writes Simple Todo's CSS snippet into the vault the folder is in, as `.obsidian/snippets/
 * simple-todo.css`, for the person to turn on in Obsidian. Answers its path, or null when the
 * folder is in no vault. Only ever this one file: one already there is Simple Todo's own.
 */
export async function writeObsidianStyle(folder: string): Promise<string | null> {
  const root = await vaultRootOf(folder)
  if (!root) {
    return null
  }
  const snippets = join(root, '.obsidian', 'snippets')
  await mkdir(snippets, { recursive: true })
  const path = join(snippets, SNIPPET_FILE)
  await writeFile(path, OBSIDIAN_SNIPPET, 'utf8')
  return path
}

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
        try {
          files.push({ name: entry.name, text: await readFile(join(folder, entry.name), 'utf8') })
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
