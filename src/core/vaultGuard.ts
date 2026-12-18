// A last line of defence for the vault folder, whatever the cause. Two machines that disagree on
// how a note should read rewrite it in turn, every few seconds, for ever; a sync service merging
// those writes can splice lines together and the note grows on every pass. So a machine that
// keeps putting a note back the way it wrote it, over someone else's change, stops writing that
// note for a while; and a write that would make a note balloon is not made at all. Reading the
// notes goes on: only this machine's writes are held.
import type { VaultFile } from './vault.ts'

/** Putting a note back this many times in WINDOW_MS is a tug-of-war with another machine. */
export const REVERTS_TO_HOLD = 3
export const WINDOW_MS = 10 * 60_000
/** How long a note is left alone once it is. */
export const HOLD_MS = 30 * 60_000
/** No note is written bigger than this, */
export const MAX_WRITE_BYTES = 2 * 1_048_576
/** nor more than twice what it was, and this much more. */
const GROWTH_SLACK = 64 * 1024

export interface GuardState {
  notes: Record<string, { wrote: string; reverts: number[]; heldUntil?: number }>
}

export function emptyGuard(): GuardState {
  return { notes: {} }
}

/** A short fingerprint of a text (FNV-1a), to remember what was written without keeping it. */
function print(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return `${(hash >>> 0).toString(36)}:${text.length}`
}

function bytes(text: string): number {
  return new TextEncoder().encode(text).length
}

export interface GuardResult {
  /** The writes to make. */
  writes: VaultFile[]
  /** Notes not written this time, and why; each said once, when it starts. */
  held: { name: string; why: string; first: boolean }[]
  state: GuardState
}

export function guardWrites(writes: readonly VaultFile[], files: readonly VaultFile[], now: number, state: GuardState): GuardResult {
  const notes: GuardState['notes'] = {}
  for (const [name, note] of Object.entries(state.notes)) {
    const reverts = note.reverts.filter((at) => now - at < WINDOW_MS)
    // A hold that ran out starts the count afresh.
    if (note.heldUntil !== undefined && note.heldUntil <= now) {
      notes[name] = { wrote: note.wrote, reverts: [] }
    } else {
      notes[name] = { ...note, reverts }
    }
  }
  const onDisk = new Map(files.map((file) => [file.name, file.text]))
  const allowed: VaultFile[] = []
  const held: GuardResult['held'] = []
  for (const write of writes) {
    const was = onDisk.get(write.name)
    const size = bytes(write.text)
    if (size > MAX_WRITE_BYTES || (was !== undefined && size > 2 * bytes(was) + GROWTH_SLACK)) {
      held.push({ name: write.name, why: `would grow from ${bytes(was ?? '')} to ${size} bytes`, first: true })
      continue
    }
    const note = notes[write.name] ?? { wrote: '', reverts: [] }
    if (note.heldUntil !== undefined) {
      held.push({ name: write.name, why: 'another machine keeps writing it differently', first: false })
      continue
    }
    const text = print(write.text)
    // The note changed since this machine wrote it, and this write puts it back as it was.
    if (was !== undefined && note.wrote === text && print(was) !== text) {
      note.reverts = [...note.reverts, now]
      if (note.reverts.length >= REVERTS_TO_HOLD) {
        notes[write.name] = { ...note, heldUntil: now + HOLD_MS }
        held.push({ name: write.name, why: 'another machine keeps writing it differently', first: true })
        continue
      }
    }
    notes[write.name] = { ...note, wrote: text }
    allowed.push(write)
  }
  return { writes: allowed, held, state: { notes } }
}
