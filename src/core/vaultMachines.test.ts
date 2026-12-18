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

// --- Obsidian closed on one machine: each machine has its own copy of the folder, and Obsidian
// Sync copies notes between them only while it runs. The plugin keeps syncing with its own copy.

/** Obsidian Sync carrying every note of one machine's copy over the other's. */
function carry(from: Map<string, string>, to: Map<string, string>): void {
  for (const [name, text] of from) {
    to.set(name, text)
  }
}

const MINUTE = 60_000

function textOf(m: Machine, id: string): string | undefined {
  return m.todos.find((todo) => todo.id === id)?.text
}

/** A desktop and a laptop in step, each with its own copy of the folder. */
function inStep(): { desktop: Machine; laptop: Machine; atDesk: Map<string, string>; atLap: Map<string, string> } {
  const desktop = machine('America/New_York')
  const laptop = machine('America/Chicago')
  const atDesk = new Map<string, string>()
  const atLap = new Map<string, string>()
  sync(desktop, atDesk, NEAR_MIDNIGHT)
  carry(atDesk, atLap)
  sync(laptop, atLap, NEAR_MIDNIGHT)
  return { desktop, laptop, atDesk, atLap }
}

function edit(m: Machine, id: string, text: string): void {
  m.todos = m.todos.map((todo) => (todo.id === id ? { ...todo, text } : todo))
}

/** Both machines sync with their own copies for a while, Obsidian Sync carrying both ways. */
function runTogether(desktop: Machine, laptop: Machine, atDesk: Map<string, string>, atLap: Map<string, string>, at: number): number[] {
  const busy: number[] = []
  // As Obsidian Sync does: a note changed on one side since it last carried it goes to the other.
  const last = new Map(atDesk)
  const exchange = () => {
    for (const name of new Set([...atDesk.keys(), ...atLap.keys()])) {
      const desk = atDesk.get(name)
      const lap = atLap.get(name)
      if (desk !== last.get(name) && desk !== undefined) {
        atLap.set(name, desk)
      } else if (lap !== last.get(name) && lap !== undefined) {
        atDesk.set(name, lap)
      }
      last.set(name, atDesk.get(name) as string)
    }
  }
  for (let round = 0; round < 8; round++) {
    const wrote = sync(desktop, atDesk, at + round * 5_000) + sync(laptop, atLap, at + round * 5_000)
    exchange()
    if (wrote > 0) {
      busy.push(round)
    }
  }
  return busy
}

test('an edit on the laptop while Obsidian is closed on the desktop reaches the desktop when it opens', () => {
  const { desktop, laptop, atDesk, atLap } = inStep()
  // The desktop's Obsidian is closed: its plugin keeps syncing its own, now stale, copy.
  edit(laptop, 'a', 'Edited on the laptop')
  sync(laptop, atLap, NEAR_MIDNIGHT + 10 * MINUTE)
  sync(desktop, atDesk, NEAR_MIDNIGHT + 11 * MINUTE)
  assert.equal(textOf(desktop, 'a'), 'Open one')
  // Obsidian opens on the desktop and brings the laptop's note.
  carry(atLap, atDesk)
  const busy = runTogether(desktop, laptop, atDesk, atLap, NEAR_MIDNIGHT + 60 * MINUTE)
  assert.equal(textOf(desktop, 'a'), 'Edited on the laptop')
  assert.equal(textOf(laptop, 'a'), 'Edited on the laptop')
  assert.ok(busy.every((round) => round < 2), `still writing in rounds ${busy.join(', ')}`)
})

for (const kept of ['the desktop', 'the laptop'] as const) {
  test(`edited on both while apart: the later edit wins, even when Obsidian keeps ${kept}'s copy`, () => {
    const { desktop, laptop, atDesk, atLap } = inStep()
    // The desktop edits first (12:57 Eastern), the laptop later (12:01 Central, 4 minutes on).
    edit(desktop, 'a', 'Edited on the desktop')
    sync(desktop, atDesk, NEAR_MIDNIGHT + 20 * MINUTE)
    edit(laptop, 'a', 'Edited on the laptop, later')
    sync(laptop, atLap, NEAR_MIDNIGHT + 24 * MINUTE)
    // Obsidian Sync meets the two copies and keeps one of them for both machines.
    if (kept === 'the desktop') {
      carry(atDesk, atLap)
    } else {
      carry(atLap, atDesk)
    }
    const busy = runTogether(desktop, laptop, atDesk, atLap, NEAR_MIDNIGHT + 60 * MINUTE)
    assert.equal(textOf(desktop, 'a'), 'Edited on the laptop, later')
    assert.equal(textOf(laptop, 'a'), 'Edited on the laptop, later')
    assert.ok(busy.every((round) => round < 3), `still writing in rounds ${busy.join(', ')}`)
  })
}

test('edited on both while apart, the desktop later: the desktop\'s edit wins', () => {
  const { desktop, laptop, atDesk, atLap } = inStep()
  edit(laptop, 'a', 'Edited on the laptop')
  sync(laptop, atLap, NEAR_MIDNIGHT + 20 * MINUTE)
  edit(desktop, 'a', 'Edited on the desktop, later')
  sync(desktop, atDesk, NEAR_MIDNIGHT + 30 * MINUTE)
  carry(atLap, atDesk)
  runTogether(desktop, laptop, atDesk, atLap, NEAR_MIDNIGHT + 60 * MINUTE)
  assert.equal(textOf(desktop, 'a'), 'Edited on the desktop, later')
  assert.equal(textOf(laptop, 'a'), 'Edited on the desktop, later')
})

test('when Obsidian keeps both machines\' lines for one to-do, the later one stays and the other goes', () => {
  const { desktop, laptop, atDesk, atLap } = inStep()
  edit(desktop, 'a', 'Edited on the desktop')
  sync(desktop, atDesk, NEAR_MIDNIGHT + 20 * MINUTE)
  edit(laptop, 'a', 'Edited on the laptop, later')
  sync(laptop, atLap, NEAR_MIDNIGHT + 24 * MINUTE)
  // A merge that kept both versions of the line, the newer one second.
  const lineOf = (text: string) => text.split('\n').find((line) => line.includes('id:a '))!
  const merged = atDesk.get('Home.md')!.replace(lineOf(atDesk.get('Home.md')!), `${lineOf(atDesk.get('Home.md')!)}\n${lineOf(atLap.get('Home.md')!)}`)
  atDesk.set('Home.md', merged)
  atLap.set('Home.md', merged)
  runTogether(desktop, laptop, atDesk, atLap, NEAR_MIDNIGHT + 60 * MINUTE)
  assert.equal(textOf(desktop, 'a'), 'Edited on the laptop, later')
  assert.equal(textOf(laptop, 'a'), 'Edited on the laptop, later')
  for (const text of [atDesk.get('Home.md')!, atLap.get('Home.md')!]) {
    assert.equal(text.split('\n').filter((line) => line.includes('id:a ')).length, 1)
  }
})
