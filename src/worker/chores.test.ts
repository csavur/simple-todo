import { assert, test } from 'orca/testing'
import type { AgentState, Todo } from '../core/types.ts'
import {
  applyAgentEvent,
  applyAgentStates,
  applyReports,
  autoArchive,
  DEFAULT_SETTINGS,
  dueReminder,
  inboxTodos,
  linkedTodos,
  parseSettings,
  promptOf,
  readReports,
  reportFooter
} from './chores.ts'

const TODAY = '2026-03-04'
const DAY = 86_400_000
const todo = (id: string, extra: Partial<Todo> = {}): Todo => ({ id, text: `Task ${id}`, done: false, createdAt: 0, ...extra })

test('settings fall back to their defaults', () => {
  assert.deepEqual(parseSettings({}), DEFAULT_SETTINGS)
  assert.equal(DEFAULT_SETTINGS.completeOnReport, true)
  // Writing into the person's skills folders is theirs to turn on.
  assert.equal(DEFAULT_SETTINGS.agentSkill, false)
  assert.equal(parseSettings({ agentSkill: true }).agentSkill, true)
  assert.equal(parseSettings({ agentSkill: 'yes' }).agentSkill, false)
  assert.deepEqual(parseSettings({ promptPrefix: 'Do:', completeOnReport: false, archiveAfterDays: 3.9, dueReminders: false, agentSkill: false, vaultFolder: ' D:\\Vault\\Todo ' }), {
    promptPrefix: 'Do:',
    completeOnReport: false,
    archiveAfterDays: 3,
    dueReminders: false,
    agentSkill: false,
    vaultFolder: 'D:\\Vault\\Todo'
  })
  assert.equal(parseSettings({ archiveAfterDays: -1 }).archiveAfterDays, 14)
})

test('the prompt is the to-do, after the prefix when there is one', () => {
  assert.equal(promptOf('Fix it', DEFAULT_SETTINGS), 'Fix it')
  assert.equal(promptOf('Fix it', { ...DEFAULT_SETTINGS, promptPrefix: ' Work on this: ' }), 'Work on this:\n\nFix it')
  // Sent to an agent that can reach the inbox: how to report back comes last.
  const to = { id: 'k3-ab12', inbox: '/home/me/.simple-todo/inbox.md' }
  const footer = reportFooter(to)
  assert.ok(footer.includes('Simple Todo sent you this to-do, k3-ab12.'))
  assert.ok(footer.includes(`echo 'done k3-ab12 <what you did, in one line>' >> "/home/me/.simple-todo/inbox.md"`))
  assert.ok(footer.includes(`echo 'stuck k3-ab12 <what you need from them, in one line>' >> "/home/me/.simple-todo/inbox.md"`))
  assert.equal(promptOf('Fix it', { ...DEFAULT_SETTINGS, promptPrefix: 'Do:' }, to), `Do:\n\nFix it\n\n${footer}`)
})

test('reminds once for each due day, in one notification', () => {
  const list = [
    todo('a', { due: TODAY }),
    todo('b', { due: '2026-03-01' }),
    todo('c', { due: '2026-03-09' }),
    todo('d', { due: TODAY, done: true }),
    todo('e', { due: TODAY, archivedAt: 1 })
  ]
  const first = dueReminder(list, {}, TODAY)
  assert.deepEqual(first.reminder, { title: '2 to-dos due', body: 'Task a\nTask b' })
  assert.deepEqual(first.reminded, { a: TODAY, b: '2026-03-01' })
  // Told once: nothing more until a due day changes.
  assert.equal(dueReminder(list, first.reminded, TODAY).reminder, null)
  const moved = dueReminder([todo('a', { due: '2026-03-03' })], first.reminded, TODAY)
  assert.deepEqual(moved.reminder, { title: 'To-do overdue', body: 'Task a' })
  assert.deepEqual(dueReminder([todo('a', { due: TODAY })], {}, TODAY).reminder, { title: 'To-do due today', body: 'Task a' })
  // A finished to-do drops out of the record.
  assert.deepEqual(dueReminder([todo('a', { due: TODAY, done: true })], first.reminded, TODAY).reminded, {})
})

test('archives to-dos done long enough ago', () => {
  const now = 100 * DAY
  const list = [
    todo('old', { done: true, doneAt: now - 15 * DAY }),
    todo('recent', { done: true, doneAt: now - 2 * DAY }),
    todo('open'),
    todo('undated', { done: true })
  ]
  const archived = autoArchive(list, 14, now)
  assert.deepEqual(archived.map((t) => t.archivedAt), [now, undefined, undefined, undefined])
  assert.equal(autoArchive(list, 0, now), list)
  assert.equal(autoArchive(archived, 14, now), archived)
})

test('follows the agent a to-do was sent to', () => {
  const link = { terminalId: 't1', title: 'Fix', sentAt: 1 }
  const list = [todo('a', { agent: link }), todo('b')]
  const at = (state: AgentState) => new Map([['|t1', state]])
  const here = new Set([''])

  // Idle when it got the to-do: "done" is not counted as having started.
  const idle = applyAgentStates(list, at('done'), here)
  assert.deepEqual(idle[0].agent, { ...link, state: 'done' })

  const working = applyAgentStates(idle, at('working'), here)
  assert.deepEqual(working[0].agent, { ...link, state: 'working', started: true })
  assert.equal(applyAgentStates(working, at('working'), here), working)

  // Stopping is not finishing: only a report ticks the to-do.
  const stopped = applyAgentStates(working, at('done'), here)
  assert.deepEqual([stopped[0].agent?.state, stopped[0].done], ['done', false])

  // Its terminal closed.
  assert.equal(applyAgentStates(working, new Map(), here)[0].agent?.state, 'gone')
  // Its terminal is there, but Orca reports no state: not known, rather than a guess; it was still seen working.
  const unknown = applyAgentStates([todo('a', { agent: { ...link, state: 'waiting', started: true, outcome: 'failure' } })], new Map([['|t1', null]]), here)
  assert.deepEqual(unknown[0].agent, { ...link, started: true })
  assert.equal(applyAgentStates(unknown, new Map([['|t1', null]]), here), unknown)
  // Its server did not answer: nothing is assumed.
  const remote = [todo('r', { agent: { ...link, environmentId: 'env', state: 'working', started: true } })]
  assert.equal(applyAgentStates(remote, new Map(), here), remote)

  assert.deepEqual(linkedTodos([...working, todo('g', { agent: { ...link, state: 'gone' } }), todo('d', { agent: link, done: true })]).map((t) => t.id), ['a'])
})

test('an event of an agent of this Orca updates its to-dos at once, with how the run ended', () => {
  const link = { terminalId: 't1', title: 'Fix', sentAt: 1 }
  const list = [todo('a', { agent: link }), todo('r', { agent: { ...link, environmentId: 'env' } }), todo('d', { agent: link, done: true })]

  const working = applyAgentEvent(list, { terminalId: 't1', state: 'working', sessionId: 's1' })
  assert.deepEqual(working[0].agent, { ...link, state: 'working', started: true, sessionId: 's1' })
  // A paired server's terminal of the same handle, and a done to-do, are not this agent's.
  assert.equal(working[1], list[1])
  assert.equal(working[2], list[2])

  const failed = applyAgentEvent(working, { terminalId: 't1', state: 'done', outcome: 'failure' })
  assert.deepEqual(failed[0].agent, { ...link, state: 'done', started: true, sessionId: 's1', outcome: 'failure' })
  // The look on a timer keeps what the event said while the agent stays stopped...
  assert.equal(applyAgentStates(failed, new Map([['|t1', 'done']]), new Set([''])), failed)
  // ...and drops it once it works again.
  assert.equal(applyAgentStates(failed, new Map([['|t1', 'working']]), new Set(['']))[0].agent?.outcome, undefined)
  assert.equal(applyAgentEvent(failed, { terminalId: 't9', state: 'working' }), failed)
  assert.equal(applyAgentEvent(failed, { terminalId: 't1', state: 'done', outcome: 'failure' }), failed)
})

test('takes the reports on listed to-dos out of the inbox, and leaves to-dos that look alike', () => {
  const list = [todo('k3-ab12', { agent: { terminalId: 't1', title: 'Fix', sentAt: 1 } }), todo('k4-cd34')]
  const source = [
    '- [ ] A new to-do',
    "done k3-ab12 'Fixed the redirect and added a test'",
    'stuck k4-cd34: Needs the staging key',
    '- Done k3-ab12 again',
    'done with the backups',
    'stuck nobody-knows this id'
  ].join('\n')
  const { reports, rest } = readReports(source, list)
  assert.deepEqual(reports, [
    { id: 'k3-ab12', kind: 'done', text: 'Fixed the redirect and added a test' },
    { id: 'k4-cd34', kind: 'stuck', text: 'Needs the staging key' },
    { id: 'k3-ab12', kind: 'done', text: 'again' }
  ])
  assert.equal(rest, '- [ ] A new to-do\ndone with the backups\nstuck nobody-knows this id')
  assert.deepEqual(readReports('', list), { reports: [], rest: '' })
  // By address, in any case.
  const addressed = [todo('k5-ef', { ref: 'WEB-12' })]
  assert.deepEqual(readReports('done web-12 Fixed', addressed).reports, [{ id: 'k5-ef', kind: 'done', text: 'Fixed' }])
})

test('a done report ticks the to-do, a stuck one says what the agent needs', () => {
  const link = { terminalId: 't1', title: 'Fix', sentAt: 1, state: 'working' as const, started: true }
  const list = [
    todo('a', { agent: link }),
    todo('b', { agent: link }),
    todo('c', { agent: link, archivedAt: 3 }),
    todo('d'),
    todo('e', { agent: link })
  ]
  const reports = [
    { id: 'a', kind: 'stuck' as const, text: 'Which branch?' },
    { id: 'a', kind: 'done' as const, text: 'Fixed it' },
    { id: 'b', kind: 'stuck' as const, text: 'Needs the key' },
    { id: 'c', kind: 'done' as const, text: 'Late' },
    { id: 'd', kind: 'done' as const, text: 'No terminal was named' }
  ]
  const { todos, stuck } = applyReports(list, reports, true, 9)
  // The latest report wins.
  assert.deepEqual(todos[0], { ...list[0], done: true, doneAt: 9, agent: { ...link, report: { kind: 'done', text: 'Fixed it', at: 9 } } })
  assert.deepEqual(todos[1], { ...list[1], agent: { ...link, report: { kind: 'stuck', text: 'Needs the key', at: 9 } } })
  assert.deepEqual(stuck.map((t) => t.id), ['b'])
  assert.equal(todos[2], list[2])
  assert.deepEqual([todos[3].done, todos[3].agent], [true, undefined])
  assert.equal(todos[4], list[4])

  // Off: the report is shown, and the person ticks it.
  const kept = applyReports(list, reports, false, 9).todos
  assert.deepEqual([kept[0].done, kept[0].agent?.report?.kind], [false, 'done'])
  assert.equal(applyReports(list, [], true, 9).todos, list)
})

test('reads the inbox into to-dos marked as coming from an agent', () => {
  let n = 0
  const added = inboxTodos('- [ ] Review the PR !high #review @web due:tomorrow\nnot a list item\n- Plain item\n', 'work', () => `i${++n}`, 50, TODAY)
  assert.deepEqual(added, [
    { text: 'Review the PR', project: 'web', priority: 'high', tags: ['review'], due: '2026-03-05', done: false, id: 'i1', createdAt: 50, list: 'work', origin: 'agent' },
    { text: 'Plain item', done: false, id: 'i2', createdAt: 51, list: 'work', origin: 'agent' }
  ])
  assert.deepEqual(inboxTodos('', 'default', () => 'x', 1, TODAY), [])
})
