// Several machines keeping their lists in step with one shared vault folder, as Obsidian Sync
// shares it. Whatever differs between machines (time zone, the order the to-dos are kept in)
// must not make them write a note each their own way: two machines that disagree rewrite the
// note in turn forever, and a sync service merging those writes can splice lines together.
import { assert, test } from 'orca/testing'
import type { Todo } from './types.ts'
import { syncVault, type VaultBase, type VaultFile } from './vault.ts'
import type { ListName } from './transfer.ts'
import { dayOf } from './todos.ts'

interface Machine {
  zone: string
  todos: Todo[]
  lists: ListName[]
  base: VaultBase | null
}

const FOLDER = '/vault'
// 05:37 UTC: already the next day in New York, still the day before in Chicago.
const NEAR_MIDNIGHT = Date.UTC(2026, 11, 12, 5, 37)

function inZone<T>(zone: string, run: () => T): T {
  const was = process.env.TZ
  process.env.TZ = zone
  try {
    return run()
  } finally {
    process.env.TZ = was
  }
}

/** One sync of one machine against the folder; returns how many notes it wrote or removed. */
function sync(machine: Machine, folder: Map<string, string>, now: number): number {
  return inZone(machine.zone, () => {
    let n = 0
    const result = syncVault({
      folder: FOLDER,
      todos: machine.todos,
      lists: machine.lists,
      files: [...folder].map(([name, text]): VaultFile => ({ name, text })),
      base: machine.base,
      newId: () => `id${++n}-${machine.zone}`,
      now,
      today: dayOf(now)
    })
    for (const name of result.deletes) {
      folder.delete(name)
    }
    for (const file of result.writes) {
      folder.set(file.name, file.text)
    }
    machine.todos = result.todos
    machine.lists = result.lists
    machine.base = result.base
    return result.writes.length + result.deletes.length
  })
}

/** Machines syncing in turn; the rounds in which any of them still wrote. */
function settle(machines: Machine[], folder: Map<string, string>, rounds = 12): number[] {
  const busy: number[] = []
  for (let round = 0; round < rounds; round++) {
    let wrote = 0
    for (const machine of machines) {
      wrote += sync(machine, folder, NEAR_MIDNIGHT + round * 5_000)
    }
    if (wrote > 0) {
      busy.push(round)
    }
  }
  return busy
}

const lists: ListName[] = [{ id: 'default', title: 'Home' }]
const todos: Todo[] = [
  { id: 'a', text: 'Open one', done: false, createdAt: 1 },
  { id: 'b', text: 'Done near midnight', done: true, createdAt: 2, doneAt: NEAR_MIDNIGHT },
  { id: 'c', text: 'Open two', done: false, createdAt: 3 },
  { id: 'd', text: 'Done earlier', done: true, createdAt: 4, doneAt: NEAR_MIDNIGHT - 3 * 86_400_000 }
]

function machine(zone: string, own: Todo[] = todos): Machine {
  return { zone, todos: own.map((todo) => ({ ...todo })), lists: lists.map((list) => ({ ...list })), base: null }
}

function assertQuiet(busy: number[], folder: Map<string, string>): void {
  // A machine may write while it first takes in the other's notes; after that, nobody writes.
  assert.ok(busy.every((round) => round < 2), `still writing in rounds ${busy.join(', ')}`)
  for (const text of folder.values()) {
    for (const line of text.split('\n')) {
      assert.ok((line.match(/%%/g) ?? []).length <= 2, `a line with two hidden parts: ${line}`)
    }
  }
}

test('two machines in different time zones settle on one note', () => {
  const folder = new Map<string, string>()
  const east = machine('America/New_York')
  const central = machine('America/Chicago')
  assertQuiet(settle([east, central], folder), folder)
  assertQuiet(settle([central, east], folder), folder)
})

test('machines far apart in time zones settle on one note', () => {
  const folder = new Map<string, string>()
  assertQuiet(settle([machine('Pacific/Kiritimati'), machine('Pacific/Pago_Pago'), machine('UTC')], folder), folder)
})

test('two machines that keep the to-dos in a different order settle on one note', () => {
  const folder = new Map<string, string>()
  const one = machine('America/New_York')
  const other = machine('America/New_York', [...todos].reverse())
  assertQuiet(settle([one, other], folder), folder)
})

test('a to-do finished on one machine near midnight settles on the other', () => {
  const folder = new Map<string, string>()
  const open = todos.map((todo) => (todo.id === 'b' ? { id: 'b', text: todo.text, done: false, createdAt: 2 } : todo))
  const east = machine('America/New_York', open)
  const central = machine('America/Chicago', open)
  settle([east, central], folder, 2)
  east.todos = east.todos.map((todo) => (todo.id === 'b' ? { ...todo, done: true, doneAt: NEAR_MIDNIGHT } : todo))
  assertQuiet(settle([east, central], folder), folder)
  assert.ok(central.todos.find((todo) => todo.id === 'b')?.done)
})

test('a list reordered on one machine is reordered on the other, and both go quiet', () => {
  const folder = new Map<string, string>()
  const one = machine('America/New_York')
  const other = machine('America/Chicago')
  settle([one, other], folder, 3)
  one.todos = [one.todos[2], one.todos[0], ...one.todos.filter((_, index) => index !== 0 && index !== 2)]
  assertQuiet(settle([one, other], folder), folder)
  const order = (m: Machine) => m.todos.filter((todo) => !todo.done).map((todo) => todo.id)
  assert.deepEqual(order(other), ['c', 'a'])
  assert.deepEqual(order(one), ['c', 'a'])
})

test('two machines reordering at once settle on one order', () => {
  const folder = new Map<string, string>()
  const one = machine('America/New_York')
  const other = machine('America/Chicago')
  settle([one, other], folder, 3)
  one.todos = [...one.todos].reverse()
  other.todos = [other.todos[2], ...other.todos.filter((_, index) => index !== 2)]
  const busy = settle([one, other], folder)
  assert.ok(busy.every((round) => round < 3), `still writing in rounds ${busy.join(', ')}`)
  // As each shows them: open, then done.
  const order = (m: Machine) => [false, true].map((done) => m.todos.filter((todo) => todo.done === done).map((todo) => todo.id).join()).join(' | ')
  assert.equal(order(one), order(other))
})
