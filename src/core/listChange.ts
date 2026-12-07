// A change to the list as what changed, not as the whole new list. The panel and the worker both
// change the list: the panel as the person works, the worker as agents report and the inbox fills.
// Were each to store the whole list as it last saw it, one would wipe out what the other had just
// stored. So the panel sends only what it changed, and the worker applies that to the list as it
// stands, in the same queue as its own changes: a field the panel did not touch keeps whatever
// the worker put there.
import type { Todo } from './types.ts'

export interface ListChange {
  /** To-dos new to the list, whole. */
  added: Todo[]
  /** The ids of to-dos taken out of it. */
  removed: string[]
  /** The fields that changed in to-dos already in it: the values set, and the fields cleared. */
  patched: { id: string; set: Partial<Todo>; cleared: string[] }[]
  /** The ids of the to-dos the change knew of, in their new order. */
  order: string[]
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** What turns `before` into `after`. */
export function diffTodos(before: readonly Todo[], after: readonly Todo[]): ListChange {
  const old = new Map(before.map((todo) => [todo.id, todo]))
  const kept = new Set(after.map((todo) => todo.id))
  const patched: ListChange['patched'] = []
  for (const todo of after) {
    const was = old.get(todo.id)
    if (!was || same(was, todo)) {
      continue
    }
    const set: Record<string, unknown> = {}
    const cleared: string[] = []
    for (const key of new Set([...Object.keys(was), ...Object.keys(todo)])) {
      const value = (todo as unknown as Record<string, unknown>)[key]
      if (!same((was as unknown as Record<string, unknown>)[key], value)) {
        if (value === undefined) {
          cleared.push(key)
        } else {
          set[key] = value
        }
      }
    }
    patched.push({ id: todo.id, set: set as Partial<Todo>, cleared })
  }
  return {
    added: after.filter((todo) => !old.has(todo.id)),
    removed: before.filter((todo) => !kept.has(todo.id)).map((todo) => todo.id),
    patched,
    order: after.map((todo) => todo.id)
  }
}

/** Whether a change changes nothing: no to-do added, taken out or edited, and none moved. */
export function isEmptyChange(change: ListChange, before: readonly Todo[]): boolean {
  if (change.added.length > 0 || change.removed.length > 0 || change.patched.length > 0) {
    return false
  }
  return same(
    before.map((todo) => todo.id),
    change.order
  )
}

/**
 * The list as it stands with a change applied. A to-do the change edits or orders but that is no
 * longer there stays gone; a to-do the change did not know of (added meanwhile) keeps its place
 * after those it orders.
 */
export function applyChange(current: readonly Todo[], change: ListChange): Todo[] {
  const removed = new Set(change.removed)
  const patches = new Map(change.patched.map((patch) => [patch.id, patch]))
  const result = current
    .filter((todo) => !removed.has(todo.id))
    .map((todo) => {
      const patch = patches.get(todo.id)
      if (!patch) {
        return todo
      }
      const next: Record<string, unknown> = { ...todo, ...patch.set, id: todo.id }
      for (const key of patch.cleared) {
        delete next[key]
      }
      return next as unknown as Todo
    })
  const present = new Set(result.map((todo) => todo.id))
  for (const todo of change.added) {
    if (!present.has(todo.id) && !removed.has(todo.id)) {
      result.push(todo)
      present.add(todo.id)
    }
  }
  const byId = new Map(result.map((todo) => [todo.id, todo]))
  const ordered = change.order.filter((id, index) => byId.has(id) && change.order.indexOf(id) === index)
  const known = new Set(ordered)
  return [...ordered.map((id) => byId.get(id) as Todo), ...result.filter((todo) => !known.has(todo.id))]
}

/** A change as a panel sent it, checked: anything malformed is dropped. */
export function parseChange(value: unknown): ListChange {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const strings = (list: unknown) => (Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [])
  const objects = (list: unknown) =>
    Array.isArray(list) ? list.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object') : []
  return {
    added: objects(raw.added).filter((todo) => typeof todo.id === 'string') as unknown as Todo[],
    removed: strings(raw.removed),
    patched: objects(raw.patched)
      .filter((patch) => typeof patch.id === 'string' && patch.set && typeof patch.set === 'object')
      .map((patch) => ({ id: patch.id as string, set: patch.set as Partial<Todo>, cleared: strings(patch.cleared).filter((key) => key !== 'id') })),
    order: strings(raw.order)
  }
}
