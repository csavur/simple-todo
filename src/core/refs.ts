// Short addresses such as `WEB-12`, so a person and an agent can name a to-do: its project's
// prefix and a number. A to-do keeps its address for good, even when it moves to another project,
// and a number is never given twice, even after its to-do is deleted. The panel and the worker
// both give them, through `withRefs`, and keep where each series stands in storage (`REFS_KEY`).
import { REF } from './todos.ts'
import type { Todo } from './types.ts'

/** The storage key of the series. */
export const REFS_KEY = 'refs'

/** The prefix of to-dos without a project. */
export const NO_PROJECT_PREFIX = 'TODO'

export interface RefState {
  /** A project's name, lower-cased, to its prefix: kept when the project empties, so it goes on. */
  prefixes: Record<string, string>
  /** A prefix to the number its next to-do gets. */
  next: Record<string, number>
}

const PREFIX = /^[A-Z0-9]{1,4}$/

function recordOf<T>(value: unknown, valid: (item: unknown) => item is T): Record<string, T> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).filter(([, item]) => valid(item)))
    : {}
}

/** What storage holds, as series: anything malformed is dropped. */
export function parseRefState(value: unknown): RefState {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  return {
    prefixes: recordOf(raw.prefixes, (item): item is string => typeof item === 'string' && PREFIX.test(item)),
    next: recordOf(raw.next, (item): item is number => typeof item === 'number' && Number.isInteger(item) && item > 0)
  }
}

/** Prefixes to try for a project, best first: 2 to 4 capitals or digits, never the one of no project. */
export function prefixCandidates(project: string): string[] {
  const words = project
    .normalize('NFKD')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean)
  const compact = words.join('') || 'PRJ'
  const initials = words.map((word) => word[0]).join('')
  // "simple-todo" is ST, "web" is WEB.
  const base = words.length > 1 && initials.length >= 2 ? initials.slice(0, 4) : compact.slice(0, 3)
  const numbered = Array.from({ length: 98 }, (_, index) => `${base.slice(0, index < 8 ? 3 : 2)}${index + 2}`)
  return [...new Set([base, compact.slice(0, 3), compact.slice(0, 4), compact.slice(0, 2), ...numbered])].filter(
    (prefix) => prefix.length >= 2 && prefix.length <= 4 && prefix !== NO_PROJECT_PREFIX
  )
}

/**
 * Gives every to-do without an address one, oldest first; a to-do whose address another, older
 * one already has gets a new one too (two lists imported into one). Answers the list in its order,
 * the series as they now stand, and whether either changed.
 */
export function withRefs(todos: readonly Todo[], state: RefState): { todos: Todo[]; state: RefState; changed: boolean } {
  const prefixes = { ...state.prefixes }
  const next = { ...state.next }
  // A series goes on past every number already given, whatever the stored state says.
  for (const todo of todos) {
    const match = todo.ref ? REF.exec(todo.ref) : null
    if (match) {
      next[match[1]] = Math.max(next[match[1]] ?? 1, Number(match[2]) + 1)
    }
  }
  const taken = new Set([NO_PROJECT_PREFIX, ...Object.values(prefixes)])
  const prefixOf = (project: string | undefined): string => {
    if (!project) {
      return NO_PROJECT_PREFIX
    }
    const key = project.toLowerCase()
    if (!prefixes[key]) {
      const prefix = prefixCandidates(project).find((candidate) => !taken.has(candidate)) ?? NO_PROJECT_PREFIX
      prefixes[key] = prefix
      taken.add(prefix)
    }
    return prefixes[key]
  }

  const order = todos.map((todo, index) => ({ todo, index })).sort((a, b) => a.todo.createdAt - b.todo.createdAt || a.index - b.index)
  const seen = new Set<string>()
  const given = new Map<number, string>()
  for (const { todo, index } of order) {
    if (todo.ref && !seen.has(todo.ref)) {
      seen.add(todo.ref)
      continue
    }
    const prefix = prefixOf(todo.project)
    const number = next[prefix] ?? 1
    next[prefix] = number + 1
    given.set(index, `${prefix}-${number}`)
  }
  const after = { prefixes, next }
  const changed = given.size > 0 || JSON.stringify(after) !== JSON.stringify(state)
  return {
    todos: given.size > 0 ? todos.map((todo, index) => (given.has(index) ? { ...todo, ref: given.get(index) } : todo)) : [...todos],
    state: after,
    changed
  }
}

/** The to-do an address or id names: an address in any case, or the id itself. */
export function findTodo<T extends Pick<Todo, 'id' | 'ref'>>(todos: readonly T[], name: string): T | undefined {
  const upper = name.toUpperCase()
  return todos.find((todo) => todo.ref === upper) ?? todos.find((todo) => todo.id === name)
}
