// The one file the worker reads outside the plugin: the inbox agents append to-dos to.
import { mkdir, readFile, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { decodeText } from './encoding.ts'

/** Taking what the inbox holds, so tests can stand in for the disk. */
export interface InboxFile {
  path: string
  /** The file's text, which is no longer in the inbox after; empty when there is nothing. */
  take(): Promise<string>
  /** Makes the inbox's folder, so an agent told to append to the file can. */
  prepare(): Promise<void>
}

/** The file's text, in whatever encoding the shells that appended to it wrote (see encoding.ts). */
async function readIfThere(path: string): Promise<string> {
  try {
    return decodeText(await readFile(path))
  } catch {
    return ''
  }
}

/**
 * The inbox at `path`. Taking moves the file aside before reading it, so a line an agent appends
 * meanwhile starts a new inbox for the next look instead of being wiped with what was just read.
 */
export function inboxFileAt(path: string): InboxFile {
  const taken = `${path}.taken`
  /** Reads and removes what was moved aside. */
  async function drain(): Promise<string> {
    const text = await readIfThere(taken)
    await rm(taken, { force: true })
    return text
  }
  return {
    path,
    async prepare() {
      await mkdir(dirname(path), { recursive: true })
    },
    async take() {
      // What a worker that stopped mid-take left behind comes first.
      const left = await drain()
      try {
        await rename(path, taken)
      } catch {
        // No inbox: nothing was appended since the last look.
        return left
      }
      const text = await drain()
      return left && text ? `${left.replace(/\n?$/, '\n')}${text}` : left || text
    }
  }
}

export function inboxFile(): InboxFile {
  return inboxFileAt(join(homedir(), '.simple-todo', 'inbox.md'))
}
