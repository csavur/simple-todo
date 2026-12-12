// Runs src/worker.ts's activate(orca) with the orca object Orca passes, over a mock host.
import { atom, Button, h, update } from 'orca'
import { assert, hostError, mockHost, mount, mountWorker, test } from 'orca/testing'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { skillText } from './core/skill.ts'
import { createWorker, groupProjects } from './worker.ts'
import type { InboxFile } from './worker/files.ts'
import type { VaultDisk } from './worker/vault.ts'
import { terminalIn } from './worker/agents.ts'
import { reportFooter } from './worker/chores.ts'
import { diffTodos } from './core/listChange.ts'
import type { OrcaCli } from './worker/cli.ts'

/** Every CLI call the worker made, and a stand-in CLI with one paired server. */
let cliCalls: string[][] = []
const cli: OrcaCli = async (args) => {
  cliCalls.push([...args])
  switch (`${args[0]} ${args[1]}`) {
    case 'environment list':
      return { environments: [{ id: 'env-1', name: 'build-box' }] }
    case 'repo list':
      return {
        repos: [
          { id: 'r1', displayName: 'web' },
          { id: 'r2', displayName: 'infra' },
          { id: 'r3', displayName: 'empty' }
        ]
      }
    case 'terminal list':
      return args.includes('--environment=env-1')
        ? {
            terminals: [
              { handle: 'term_r1', title: 'Rotate keys', agentIdentity: 'claude', worktreeId: 'r2::/srv/infra', connected: true, writable: true },
              { handle: 'term_r2', title: 'bash', agentIdentity: null, worktreeId: 'r2::/srv/infra' }
            ]
          }
        : {
            terminals: [
              { handle: 'term_l1', title: 'Fix login', agentIdentity: 'codex', worktreeId: 'r1::/w/web-fix', worktreePath: '/w/web-fix' },
              { handle: 'term_l2', title: '', agentIdentity: 'claude', worktreeId: null },
              { handle: 'term_l3', title: 'Detached', agentIdentity: 'claude', worktreeId: 'w1', orphaned: true },
              { handle: 'term_l4', title: 'Read only', agentIdentity: 'claude', worktreeId: 'w1', writable: false }
            ]
          }
    case 'worktree list':
      return {
        worktrees: [
          { id: 'r1::/srv/web-hotfix', repoId: 'r1', displayName: 'hotfix', branch: 'refs/heads/hotfix' },
          { id: 'r2::/srv/infra-x', repoId: 'r2', displayName: 'x', branch: 'refs/heads/x' },
          { id: 'r2::/srv/infra', repoId: 'r2', displayName: 'main', branch: 'refs/heads/main', isMainWorktree: true },
          { id: 'r2::/srv/infra-old', repoId: 'r2', displayName: 'old', branch: null, isArchived: true }
        ]
      }
    default:
      return {}
  }
}
/** A stand-in for the inbox file on disk. */
function fakeInbox(text = ''): InboxFile & { text: string } {
  return {
    path: '/home/me/.simple-todo/inbox.md',
    text,
    async take() {
      const taken = this.text
      this.text = ''
      return taken
    },
    async prepare() {}
  }
}

// Never the real CLI, the real disk or real timers: tests must not reach this machine's Orca.
const quiet = { inbox: fakeInbox(), timers: false }
const main = createWorker(cli, quiet)

const todos: Record<string, string | number | boolean>[] = [
  { id: 'a', text: 'Write docs', done: false, createdAt: 1, priority: 'urgent' },
  { id: 'b', text: 'Ship it', done: true, createdAt: 2 }
]

const workspaces = [
  { id: 'w2', kind: 'worktree', name: 'fix-login', project: 'web', path: '/w/web-fix', branch: 'fix-login', hostId: null },
  { id: 'w1', kind: 'worktree', name: 'web', project: 'web', path: '/w/web', branch: 'main', hostId: null },
  { id: 'f1', kind: 'folder', name: 'notes', project: null, path: '/w/notes', branch: null, hostId: null }
]

/** The last statusBar.update the worker made. */
function lastBar(host: ReturnType<typeof mockHost>): unknown {
  return host.callsOf('statusBar.update').at(-1)
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

test('groupProjects groups workspaces by the project Orca names', () => {
  assert.deepEqual(
    groupProjects(workspaces as Parameters<typeof groupProjects>[0]),
    [
      { name: 'notes', workspaces: [{ id: 'f1', kind: 'folder', name: 'notes', branch: null }] },
      {
        name: 'web',
        workspaces: [
          { id: 'w2', kind: 'worktree', name: 'fix-login', branch: 'fix-login' },
          { id: 'w1', kind: 'worktree', name: 'web', branch: 'main' }
        ]
      }
    ]
  )
})

test('shows open tasks in the status bar and follows the stored list', async () => {
  const host = mockHost({ storage: { todos } })
  const worker = await mountWorker(main, { host })
  await settle()
  assert.deepEqual(lastBar(host), {
    id: 'open',
    visible: true,
    text: '1 to-do, 1 urgent',
    tone: 'danger',
    tooltip: 'Next: Write docs'
  })

  // Something else on the same host (the panel) rewrites the stored list: the worker follows.
  const stored = atom<unknown>('todos', [], { persist: 'storage' })
  const panel = await mount(
    () => h(Button, { onPress: () => update(stored, () => []) }, 'Clear'),
    { host }
  )
  await panel.press({ text: 'Clear' })
  await settle()
  assert.deepEqual(lastBar(host), { id: 'open', visible: false })
  assert.deepEqual(worker.refusals, [])
  await panel.unmount()
  await worker.deactivate()
})

test('the command summarises open tasks', async () => {
  const worker = await mountWorker(main, { host: mockHost({ storage: { todos } }) })
  assert.equal(await worker.command('simple-todo.summary'), '- [Urgent] Write docs')
  await worker.deactivate()
})

test('lists local and paired-server projects together', async () => {
  const host = mockHost({ results: { 'workspace.list': { workspaces, truncated: false } } })
  const worker = await mountWorker(main, { host })
  const listed = await worker.request('projects.list')
  assert.ok(listed.ok)
  const server = { id: 'env-1', name: 'build-box' }
  assert.deepEqual(listed.projects, [
    {
      name: 'infra',
      workspaces: [
        { id: 'r2::/srv/infra', kind: 'worktree', name: 'main', branch: 'main', environment: server },
        { id: 'r2::/srv/infra-x', kind: 'worktree', name: 'x', branch: 'x', environment: server }
      ]
    },
    { name: 'notes', workspaces: [{ id: 'f1', kind: 'folder', name: 'notes', branch: null }] },
    {
      // The same project here and on the server is one project.
      name: 'web',
      workspaces: [
        { id: 'w2', kind: 'worktree', name: 'fix-login', branch: 'fix-login' },
        { id: 'w1', kind: 'worktree', name: 'web', branch: 'main' },
        { id: 'r1::/srv/web-hotfix', kind: 'worktree', name: 'hotfix', branch: 'hotfix', environment: server }
      ]
    }
  ])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('still lists local projects when a paired server cannot be reached', async () => {
  const failing: OrcaCli = async (args) => {
    if (args[0] === 'environment') {
      return { environments: [{ id: 'env-1', name: 'build-box' }] }
    }
    throw new Error('tunnel is down')
  }
  const host = mockHost({ results: { 'workspace.list': { workspaces, truncated: false } } })
  const worker = await mountWorker(createWorker(failing, quiet), { host })
  const listed = await worker.request('projects.list')
  assert.ok(listed.ok)
  assert.deepEqual(listed.projects.map((p) => p.name), ['notes', 'web'])
  assert.ok(worker.logs.some((line) => line.includes('build-box') && line.includes('tunnel is down')))
  await worker.deactivate()
})

test('opens a local workspace through the host and a remote one through the CLI', async () => {
  cliCalls = []
  const host = mockHost({ results: { 'workspace.open': { opened: true } } })
  const worker = await mountWorker(main, { host })
  assert.deepEqual(await worker.request('workspace.open', { workspaceId: 'w1' }), { ok: true })
  assert.deepEqual(host.callsOf('workspace.open')[0], { workspaceId: 'w1' })
  assert.deepEqual(cliCalls, [])

  assert.deepEqual(
    await worker.request('workspace.open', { workspaceId: 'r2::/srv/infra', environmentId: 'env-1' }),
    { ok: true }
  )
  assert.equal(host.callsOf('workspace.open').length, 1)
  assert.deepEqual(cliCalls, [
    ['worktree', 'activate', '--environment=env-1', '--worktree=id:r2::/srv/infra']
  ])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('starts an agent on a paired server through the CLI', async () => {
  cliCalls = []
  const host = mockHost()
  const worker = await mountWorker(main, { host })
  assert.deepEqual(
    await worker.request('agent.launch', {
      workspaceId: 'r2::/srv/infra',
      environmentId: 'env-1',
      agent: 'codex',
      prompt: '- [ ] Rotate keys'
    }),
    { ok: true }
  )
  assert.deepEqual(host.callsOf('agent.launch'), [])
  assert.deepEqual(cliCalls, [
    [
      'agent',
      'launch',
      '--environment=env-1',
      '--worktree=id:r2::/srv/infra',
      '--agent=codex',
      '--prompt=- [ ] Rotate keys'
    ]
  ])
  await worker.deactivate()
})

test('lists agents running in a terminal, here and on a paired server', async () => {
  // This Orca's workspaces go by the ids the host lists them under, found by their folder.
  const worker = await mountWorker(main, { host: mockHost({ results: { 'workspace.list': { workspaces, truncated: false } } }) })
  assert.deepEqual(await worker.request('agents.list'), {
    ok: true,
    agents: [
      { terminalId: 'term_l1', title: 'Fix login', agent: 'codex', workspaceId: 'w2' },
      // No title yet: named after the agent. No workspace: still listed.
      { terminalId: 'term_l2', title: 'claude', agent: 'claude', workspaceId: null },
      {
        terminalId: 'term_r1',
        title: 'Rotate keys',
        agent: 'claude',
        workspaceId: 'r2::/srv/infra',
        environment: { id: 'env-1', name: 'build-box' }
      }
    ]
  })
  await worker.deactivate()
})

test('still lists local agents when a paired server cannot be reached', async () => {
  const failing: OrcaCli = async (args) => {
    if (args.some((arg) => arg.startsWith('--environment='))) {
      throw new Error('tunnel is down')
    }
    return cli(args)
  }
  const worker = await mountWorker(createWorker(failing, quiet), { host: mockHost() })
  const listed = await worker.request('agents.list')
  assert.ok(listed.ok)
  assert.deepEqual(listed.agents.map((agent) => agent.terminalId), ['term_l1', 'term_l2'])
  assert.ok(worker.logs.some((line) => line.includes('build-box')))
  await worker.deactivate()
})

test('sends a task to a running agent, here or on a paired server', async () => {
  cliCalls = []
  const worker = await mountWorker(main, { host: mockHost() })
  assert.deepEqual(await worker.request('agent.send', { terminalId: 'term_l1', prompt: '- do it' }), { ok: true })
  assert.deepEqual(
    await worker.request('agent.send', { terminalId: 'term_r1', environmentId: 'env-1', prompt: 'Do it' }),
    { ok: true }
  )
  assert.deepEqual(cliCalls, [
    ['terminal', 'send', '--terminal=term_l1', '--text=- do it', '--enter'],
    ['terminal', 'send', '--terminal=term_r1', '--environment=env-1', '--text=Do it', '--enter']
  ])
  await worker.deactivate()
})

test('starts a local agent through the host', async () => {
  cliCalls = []
  const host = mockHost({ results: { 'agent.launch': { terminalId: 't9' } } })
  const worker = await mountWorker(main, { host })
  // The terminal comes back, so the to-do can follow its agent.
  assert.deepEqual(
    await worker.request('agent.launch', { workspaceId: 'w1', agent: 'codex', prompt: 'Do it' }),
    { ok: true, terminalId: 't9' }
  )
  assert.deepEqual(host.callsOf('agent.launch')[0], { workspaceId: 'w1', agent: 'codex', prompt: 'Do it' })
  assert.deepEqual(cliCalls, [])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('reports a failed action as a message', async () => {
  const failing: OrcaCli = async () => {
    throw new Error('terminal is gone')
  }
  const host = mockHost({
    results: {
      'agent.launch': () => {
        throw hostError('action_failed', 'no such agent')
      }
    }
  })
  const worker = await mountWorker(createWorker(failing, quiet), { host })
  assert.deepEqual(await worker.request('agent.send', { terminalId: 't1', prompt: 'Do it' }), {
    ok: false,
    error: 'terminal is gone'
  })
  const launched = await worker.request('agent.launch', { workspaceId: 'w1', agent: 'nope', prompt: 'Do it' })
  assert.equal(launched.ok, false)
  await worker.deactivate()
})

test('puts the prefix from the settings before a to-do sent to an agent', async () => {
  cliCalls = []
  const host = mockHost({
    settings: { promptPrefix: 'Work on this:' },
    results: { 'agent.launch': { terminalId: 't9' } }
  })
  const worker = await mountWorker(main, { host })
  await worker.request('agent.send', { terminalId: 'term_l1', prompt: 'Fix it' })
  assert.deepEqual(cliCalls.at(-1), ['terminal', 'send', '--terminal=term_l1', '--text=Work on this:\n\nFix it', '--enter'])
  await worker.request('agent.launch', { workspaceId: 'w1', agent: 'claude', prompt: 'Fix it' })
  assert.equal((host.callsOf('agent.launch')[0] as { prompt: string }).prompt, 'Work on this:\n\nFix it')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('asks an agent on this machine to report on the to-do, and one on a paired server not', async () => {
  cliCalls = []
  let prepared = 0
  const inbox = { ...fakeInbox(), prepare: async () => void prepared++ }
  const host = mockHost({ results: { 'agent.launch': { terminalId: 't9' } } })
  const worker = await mountWorker(createWorker(cli, { inbox, timers: false }), { host })
  const footer = reportFooter({ id: 'k3', inbox: inbox.path })

  await worker.request('agent.send', { terminalId: 'term_l1', prompt: 'Fix it', todoId: 'k3' })
  assert.deepEqual(cliCalls.at(-1), ['terminal', 'send', '--terminal=term_l1', `--text=Fix it\n\n${footer}`, '--enter'])
  await worker.request('agent.launch', { workspaceId: 'w1', agent: 'claude', prompt: 'Fix it', todoId: 'k3' })
  assert.equal((host.callsOf('agent.launch')[0] as { prompt: string }).prompt, `Fix it\n\n${footer}`)
  // The inbox's folder is made, so the agent's append cannot fail on it.
  assert.equal(prepared, 2)

  await worker.request('agent.send', { terminalId: 'term_r1', environmentId: 'env-1', prompt: 'Fix it', todoId: 'k3' })
  assert.ok(cliCalls.at(-1)?.includes('--text=Fix it'))
  assert.equal(prepared, 2)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('finds the terminal a remote launch answers with', async () => {
  assert.equal(terminalIn({ outcome: { kind: 'terminal', terminal: { handle: 'term_ab-12' } } }), 'term_ab-12')
  assert.equal(terminalIn({ note: 'terminal started', ids: ['x'] }), undefined)
  const launching: OrcaCli = async (args) => (args[0] === 'agent' ? { terminal: { handle: 'term_new' } } : cli(args))
  const worker = await mountWorker(createWorker(launching, quiet), { host: mockHost() })
  assert.deepEqual(
    await worker.request('agent.launch', { workspaceId: 'r2::/srv/infra', environmentId: 'env-1', agent: 'codex', prompt: 'x' }),
    { ok: true, terminalId: 'term_new' }
  )
  await worker.deactivate()
})

test('the quick-add command opens the panel and tells it to show the form', async () => {
  cliCalls = []
  const listing: OrcaCli = async (args) => {
    cliCalls.push([...args])
    return args[1] === 'list'
      ? { plugins: [{ pluginKey: 'someone.simple-todo' }, { pluginKey: 'local.simple-todo', isDev: true }, { pluginKey: 'x.other' }] }
      : {}
  }
  const worker = await mountWorker(createWorker(listing, quiet), { host: mockHost() })
  assert.deepEqual(await worker.request('compose.take'), { pending: false })
  assert.equal(await worker.command('simple-todo.quickAdd'), '')
  assert.deepEqual(worker.posts, [{ event: 'compose', payload: {} }])
  // The development copy is the one running.
  assert.deepEqual(cliCalls.at(-1), ['plugin', 'open', 'local.simple-todo', '--panel=simple-todo'])
  // A panel that was not open yet learns of it as it loads, once.
  assert.deepEqual(await worker.request('compose.take'), { pending: true })
  assert.deepEqual(await worker.request('compose.take'), { pending: false })
  await worker.deactivate()
})

test('takes to-dos from the inbox file into the list being shown, and empties it', async () => {
  const inbox = fakeInbox('- [ ] Review the PR !high #review\n- Second thing\n')
  const host = mockHost({ storage: { todos, prefs: { list: 'work', lists: [{ id: 'work', title: 'Work' }] } } })
  const handle = createWorker(cli, { inbox, timers: false })
  const worker = await mountWorker(handle, { host })
  assert.deepEqual(await worker.request('inbox.path'), { path: '/home/me/.simple-todo/inbox.md' })
  await handle.look()
  const stored = host.data().storage.todos as unknown as { text: string; ref?: string; list?: string; origin?: string; priority?: string; tags?: string[] }[]
  assert.equal(stored.length, 4)
  // Every to-do has an address: those kept from before, and the new ones after them.
  assert.deepEqual(stored.map((todo) => todo.ref), ['TODO-1', 'TODO-2', 'TODO-3', 'TODO-4'])
  assert.deepEqual(host.data().storage.refs, { prefixes: {}, next: { TODO: 5 } })
  assert.deepEqual(
    stored.slice(2).map(({ text, list, origin, priority, tags }) => ({ text, list, origin, priority, tags })),
    [
      { text: 'Review the PR', list: 'work', origin: 'agent', priority: 'high', tags: ['review'] },
      { text: 'Second thing', list: 'work', origin: 'agent', priority: undefined, tags: undefined }
    ]
  )
  assert.equal(inbox.text, '')
  // Nothing new: nothing is added twice.
  await handle.look()
  assert.equal((host.data().storage.todos as unknown[]).length, 4)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('keeps the agent skill installed while the setting is on, and removes it when turned off', async () => {
  const home = await mkdtemp(join(tmpdir(), 'simple-todo-'))
  const file = join(home, '.agents', 'skills', 'simple-todo', 'SKILL.md')
  let agentSkill = true
  const host = mockHost({ storage: { todos }, results: { 'settings.get': () => ({ settings: { agentSkill } }) } })
  const handle = createWorker(cli, { inbox: fakeInbox(), timers: false, skillHome: home })
  const worker = await mountWorker(handle, { host })
  await handle.look()
  assert.equal(await readFile(file, 'utf8'), skillText())
  assert.equal(host.data().storage.skill, skillText())
  agentSkill = false
  await handle.look()
  await assert.rejects(readFile(file, 'utf8'))
  assert.equal(host.data().storage.skill, undefined)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('installs no agent skill until the setting is turned on', async () => {
  const home = await mkdtemp(join(tmpdir(), 'simple-todo-'))
  const host = mockHost({ storage: { todos }, results: { 'settings.get': () => ({ settings: {} }) } })
  const handle = createWorker(cli, { inbox: fakeInbox(), timers: false, skillHome: home })
  const worker = await mountWorker(handle, { host })
  await handle.look()
  await assert.rejects(readFile(join(home, '.agents', 'skills', 'simple-todo', 'SKILL.md'), 'utf8'))
  assert.equal(host.data().storage.skill, undefined)
  await worker.deactivate()
})

test('a skill removed by hand stays removed until the setting is turned off and on again', async () => {
  const home = await mkdtemp(join(tmpdir(), 'simple-todo-'))
  const file = join(home, '.agents', 'skills', 'simple-todo', 'SKILL.md')
  let agentSkill = true
  const host = mockHost({ storage: { todos }, results: { 'settings.get': () => ({ settings: { agentSkill } }) } })
  const handle = createWorker(cli, { inbox: fakeInbox(), timers: false, skillHome: home })
  const worker = await mountWorker(handle, { host })
  await handle.look()
  assert.equal(await readFile(file, 'utf8'), skillText())
  await rm(join(home, '.agents', 'skills', 'simple-todo'), { recursive: true })
  await handle.look()
  await handle.look()
  await assert.rejects(readFile(file, 'utf8'))
  assert.equal(host.data().storage.skill, undefined)
  assert.equal(host.data().storage.skillRemoved, true)
  agentSkill = false
  await handle.look()
  assert.equal(host.data().storage.skillRemoved, undefined)
  agentSkill = true
  await handle.look()
  assert.equal(await readFile(file, 'utf8'), skillText())
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('follows the agent a to-do was sent to, and ticks the to-do only when the agent reports it done', async () => {
  let state = 'working'
  const watching: OrcaCli = async (args) => {
    if (args[0] === 'worktree' && args[1] === 'ps') {
      return { worktrees: [{ agents: [{ paneKey: 'tab1:leaf1', state }] }] }
    }
    if (args[0] === 'terminal' && args[1] === 'list') {
      return { terminals: [{ handle: 'term_a', tabId: 'tab1', leafId: 'leaf1', agentIdentity: 'claude' }] }
    }
    return {}
  }
  const linked = [
    { id: 'a', text: 'Fix it', done: false, createdAt: 1, agent: { terminalId: 'term_a', title: 'Fix', sentAt: 2 } },
    { id: 'b', text: 'Ship it', done: false, createdAt: 1, agent: { terminalId: 'term_a', title: 'Fix', sentAt: 2 } }
  ]
  const host = mockHost({ storage: { todos: linked as never } })
  const inbox = fakeInbox()
  const handle = createWorker(watching, { inbox, timers: false })
  const worker = await mountWorker(handle, { host })
  type Stored = { done: boolean; agent: { state?: string; started?: boolean; report?: { kind: string; text: string; at: number } } }
  const stored = (index = 0) => (host.data().storage.todos as unknown as Stored[])[index]

  await handle.look()
  assert.deepEqual([stored().agent.state, stored().agent.started, stored().done], ['working', true, false])
  // Stopped without a report: left for the person to review.
  state = 'done'
  await handle.look()
  assert.deepEqual([stored().agent.state, stored().done], ['done', false])

  inbox.text = "done a Fixed the redirect\nstuck b 'Needs the staging key'\n- [ ] A follow-up\n"
  await handle.look()
  assert.deepEqual([stored().done, stored().agent.report?.text], [true, 'Fixed the redirect'])
  assert.deepEqual([stored(1).done, stored(1).agent.report?.kind, stored(1).agent.report?.text], [false, 'stuck', 'Needs the staging key'])
  assert.equal((host.data().storage.todos as unknown as { text: string }[])[2].text, 'A follow-up')
  assert.deepEqual(host.callsOf('notifications.show'), [{ title: 'An agent needs you', body: 'Ship it: Needs the staging key' }])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('an event of a local agent updates its to-do at once', async () => {
  const linked = [{ id: 'a', ref: 'WEB-1', text: 'Fix it', done: false, createdAt: 1, agent: { terminalId: 'term_a', title: 'Fix', sentAt: 2 } }]
  const host = mockHost({ storage: { todos: linked as never } })
  const worker = await mountWorker(createWorker(cli, quiet), { host })
  const agent = () => (host.data().storage.todos as unknown as { agent: Record<string, unknown> }[])[0].agent
  const event = { workspaceId: 'w1', paneKey: 'tab:leaf', terminalId: 'term_a', receivedAt: 3, sessionId: 'sess-1' }
  await worker.emit('agent.status.changed', { ...event, state: 'working' })
  assert.deepEqual([agent().state, agent().started, agent().sessionId], ['working', true, 'sess-1'])
  await worker.emit('agent.status.changed', { ...event, state: 'done', mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: 3 } })
  assert.deepEqual([agent().state, agent().outcome], ['done', 'failure'])
  // Another agent's change writes nothing.
  const before = host.calls.length
  await worker.emit('agent.status.changed', { ...event, terminalId: 'term_other', state: 'working' })
  assert.equal(host.callsOf('storage.set').length, host.calls.slice(0, before).filter((call) => call.method === 'storage.set').length)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('goes to the agent of a to-do: its terminal, its resumed session, or its workspace', async () => {
  const link = { terminalId: 'term_a', title: 'Fix', sentAt: 2, workspaceId: 'w1', agent: 'claude', sessionId: 'sess-1' }
  const stored = [
    { id: 'live', text: 'A', done: false, createdAt: 1, agent: { ...link, state: 'working' } },
    { id: 'closed', text: 'B', done: false, createdAt: 2, agent: { ...link, state: 'gone', started: true, outcome: 'success' } },
    { id: 'lost', text: 'C', done: false, createdAt: 3, agent: { terminalId: 'term_b', title: 'Old', sentAt: 2, state: 'gone', workspaceId: 'w2' } },
    { id: 'far', text: 'D', done: false, createdAt: 4, agent: { terminalId: 'term_r1', title: 'Rotate', sentAt: 2, environmentId: 'env-1' } },
    { id: 'none', text: 'E', done: false, createdAt: 5 }
  ]
  cliCalls = []
  const host = mockHost({
    storage: { todos: stored as never },
    results: { 'terminal.focus': { focused: true }, 'agent.resume': { terminalId: 'term_new', started: true }, 'workspace.open': { opened: true } }
  })
  const worker = await mountWorker(createWorker(cli, quiet), { host })
  assert.deepEqual(await worker.request('agent.open', { todoId: 'live' }), { ok: true, how: 'focused' })
  assert.deepEqual(host.callsOf('terminal.focus'), [{ terminalId: 'term_a' }])

  assert.deepEqual(await worker.request('agent.open', { todoId: 'closed' }), { ok: true, how: 'resumed' })
  assert.deepEqual(host.callsOf('agent.resume'), [{ workspaceId: 'w1', agent: 'claude', sessionId: 'sess-1' }])
  const resumed = (host.data().storage.todos as unknown as { id: string; agent: Record<string, unknown> }[]).find((todo) => todo.id === 'closed')
  // Followed afresh in its new terminal.
  assert.deepEqual(resumed?.agent, { terminalId: 'term_new', title: 'Fix', sentAt: 2, workspaceId: 'w1', agent: 'claude', sessionId: 'sess-1' })
  assert.deepEqual(host.callsOf('terminal.focus').at(-1), { terminalId: 'term_new' })

  assert.deepEqual(await worker.request('agent.open', { todoId: 'lost' }), { ok: true, how: 'workspace' })
  assert.deepEqual(host.callsOf('workspace.open'), [{ workspaceId: 'w2' }])

  assert.deepEqual(await worker.request('agent.open', { todoId: 'far' }), { ok: true, how: 'focused' })
  assert.deepEqual(cliCalls.at(-1), ['terminal', 'switch', '--environment=env-1', '--terminal=term_r1'])

  const none = await worker.request('agent.open', { todoId: 'none' })
  assert.equal(none.ok, false)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('records on the to-do the agent it was sent to, by its id or its address', async () => {
  const stored = [
    { id: 'a', ref: 'WEB-1', text: 'Fix it', done: false, createdAt: 1, agent: { terminalId: 'old', title: 'Old', sentAt: 0, report: { kind: 'stuck', text: 'x', at: 0 } } },
    { id: 'b', ref: 'WEB-2', text: 'Ship it', done: false, createdAt: 2 }
  ]
  const host = mockHost({ storage: { todos: stored as never }, results: { 'agent.launch': { terminalId: 'term_new' } } })
  const worker = await mountWorker(createWorker(cli, quiet), { host })
  const agentOf = (id: string) =>
    (host.data().storage.todos as unknown as { id: string; agent?: Record<string, unknown> }[]).find((todo) => todo.id === id)?.agent
  await worker.request('agent.send', { terminalId: 'term_l1', prompt: 'Fix it', todoId: 'web-1', title: 'Fix login', workspaceId: 'w2', agent: 'codex' })
  // The earlier agent and its report are replaced.
  assert.deepEqual({ ...agentOf('a'), sentAt: 0 }, { terminalId: 'term_l1', title: 'Fix login', sentAt: 0, workspaceId: 'w2', agent: 'codex' })
  await worker.request('agent.launch', { workspaceId: 'w1', agent: 'claude', prompt: 'Ship it', todoId: 'b', title: 'Claude Code' })
  assert.deepEqual({ ...agentOf('b'), sentAt: 0 }, { terminalId: 'term_new', title: 'Claude Code', sentAt: 0, workspaceId: 'w1', agent: 'claude' })
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('applies the panel\'s change to the list as it stands, keeping an agent\'s report stored meanwhile', async () => {
  const stored = [
    { id: 'a', ref: 'WEB-1', text: 'Fix it', done: false, createdAt: 1, agent: { terminalId: 'term_a', title: 'Fix', sentAt: 2 } },
    { id: 'b', ref: 'WEB-2', text: 'Ship it', done: false, createdAt: 2 }
  ]
  const host = mockHost({ storage: { todos: stored as never } })
  const inbox = fakeInbox('done WEB-1 Fixed the redirect\n')
  const handle = createWorker(cli, { inbox, timers: false })
  const worker = await mountWorker(handle, { host })
  // The panel saw the list before the report, and edits "a" and takes "b" out.
  const seen = stored.map((todo) => ({ ...todo })) as never[]
  await handle.look()
  const change = diffTodos(seen, [{ ...stored[0], text: 'Fix it now' }] as never[])
  assert.deepEqual(await worker.request('todos.change', change), { ok: true })
  const after = host.data().storage.todos as unknown as { id: string; text: string; done: boolean; agent?: { report?: { text: string } } }[]
  assert.deepEqual(after.map((todo) => [todo.id, todo.text, todo.done, todo.agent?.report?.text]), [['a', 'Fix it now', true, 'Fixed the redirect']])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('a list stored by 0.1.0 is read whole, and only gains addresses', async () => {
  // As 0.1.0 stored them: a to-do sent to an agent it took to be "waiting", a done one, an archived
  // one, one from the inbox, and the setting that ticked a to-do when its agent went idle.
  const stored = [
    { id: 'a', text: 'Fix it\n- [ ] step', done: false, createdAt: 1, project: 'web', priority: 'high', tags: ['bug'], due: '2026-01-02', agent: { terminalId: 'term_a', title: 'Fix', sentAt: 2, state: 'waiting', started: true } },
    // Done today, so the archiving that 0.1.0 already did leaves it where it is.
    { id: 'b', text: 'Ship it', done: true, doneAt: Date.now(), createdAt: 2, list: 'work', agent: { terminalId: 'term_gone', title: 'Old', sentAt: 2, state: 'done', started: true } },
    { id: 'c', text: 'Old one', done: true, doneAt: 1, createdAt: 3, archivedAt: 4 },
    { id: 'd', text: 'From the inbox', done: false, createdAt: 4, origin: 'agent' }
  ]
  const idle: OrcaCli = async (args) => {
    if (args[0] === 'worktree' && args[1] === 'ps') {
      return { worktrees: [] }
    }
    if (args[0] === 'terminal' && args[1] === 'list') {
      // The agent's terminal is there, but Orca reports no state for it.
      return { terminals: [{ handle: 'term_a', tabId: 'tab1', leafId: 'leaf1', agentIdentity: 'claude' }] }
    }
    return {}
  }
  const host = mockHost({ storage: { todos: stored as never }, settings: { autoComplete: true } })
  const handle = createWorker(idle, quiet)
  const worker = await mountWorker(handle, { host })
  await handle.look()
  const after = host.data().storage.todos as unknown as Record<string, unknown>[]
  // Every to-do, every field as it was, plus an address.
  assert.equal(after.length, stored.length)
  stored.forEach((todo, index) => {
    const { ref, agent, ...rest } = after[index] as { ref: string; agent?: Record<string, unknown> }
    const { agent: oldAgent, ...oldRest } = todo as { agent?: Record<string, unknown> }
    assert.deepEqual(rest, oldRest)
    assert.match(ref, /^(WEB|TODO)-\d+$/)
    if (oldAgent) {
      assert.equal(agent?.terminalId, oldAgent.terminalId)
    }
  })
  // The guessed "waiting" is now not known, rather than read as waiting on the person; nothing
  // was ticked by the removed setting; a ticked to-do is left as it was.
  assert.deepEqual((after[0] as { agent: unknown }).agent, { terminalId: 'term_a', title: 'Fix', sentAt: 2, started: true })
  assert.equal(after[0].done, false)
  assert.deepEqual((after[1] as { agent: unknown }).agent, stored[1].agent)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('copies a to-do as an agent gets it, with its address to report on', async () => {
  const host = mockHost({ storage: { todos: [{ id: 'a', ref: 'WEB-3', text: 'Fix it', done: false, createdAt: 1 }] as never }, settings: { promptPrefix: 'Do:' } })
  const worker = await mountWorker(createWorker(cli, quiet), { host })
  const footer = reportFooter({ id: 'WEB-3', inbox: '/home/me/.simple-todo/inbox.md' })
  assert.deepEqual(await worker.request('handoff.text', { todoId: 'a' }), { ok: true, text: `Do:\n\nFix it\n\n${footer}` })
  assert.equal((await worker.request('handoff.text', { todoId: 'gone' })).ok, false)
  await worker.deactivate()
})

test('with the setting off, a done report is shown and the person ticks the to-do', async () => {
  const linked = [{ id: 'a', text: 'Fix it', done: false, createdAt: 1, agent: { terminalId: 'term_a', title: 'Fix', sentAt: 2 } }]
  const host = mockHost({ storage: { todos: linked as never }, settings: { completeOnReport: false } })
  const inbox = fakeInbox('done a Fixed it\n')
  const handle = createWorker(async () => ({}), { inbox, timers: false })
  const worker = await mountWorker(handle, { host })
  await handle.look()
  const todo = (host.data().storage.todos as unknown as { done: boolean; agent: { report?: { kind: string } } }[])[0]
  assert.deepEqual([todo.done, todo.agent.report?.kind], [false, 'done'])
  await worker.deactivate()
})

test('reminds of a due to-do once, and archives old done ones', async () => {
  const now = Date.now()
  const day = (offset: number) => {
    const date = new Date(now + offset * 86_400_000)
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  }
  const list = [
    { id: 'due', text: 'Pay the invoice', done: false, createdAt: 1, due: day(0) },
    { id: 'old', text: 'Long finished', done: true, createdAt: 1, doneAt: now - 30 * 86_400_000 }
  ]
  const host = mockHost({ storage: { todos: list as never } })
  const handle = createWorker(cli, quiet)
  const worker = await mountWorker(handle, { host })
  await handle.look()
  assert.deepEqual(host.callsOf('notifications.show'), [{ title: 'To-do due today', body: 'Pay the invoice' }])
  const stored = host.data().storage.todos as unknown as { id: string; archivedAt?: number }[]
  assert.equal(typeof stored.find((todo) => todo.id === 'old')?.archivedAt, 'number')
  // Told once.
  await handle.look()
  assert.equal(host.callsOf('notifications.show').length, 1)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('the settings can turn reminders and archiving off', async () => {
  const now = Date.now()
  const list = [
    { id: 'due', text: 'Pay', done: false, createdAt: 1, due: '2000-01-01' },
    { id: 'old', text: 'Old', done: true, createdAt: 1, doneAt: now - 30 * 86_400_000 }
  ]
  const host = mockHost({ storage: { todos: list as never }, settings: { dueReminders: false, archiveAfterDays: 0 } })
  const handle = createWorker(cli, quiet)
  const worker = await mountWorker(handle, { host })
  await handle.look()
  assert.deepEqual(host.callsOf('notifications.show'), [])
  assert.equal((host.data().storage.todos as unknown as { archivedAt?: number }[])[1].archivedAt, undefined)
  await worker.deactivate()
})

test('lists an idle agent that the terminal list no longer names', async () => {
  const idle: OrcaCli = async (args) => {
    if (args[0] === 'terminal') {
      return {
        terminals: [
          { handle: 'term_busy', title: 'Diagram', agentIdentity: 'claude', worktreeId: 'w1', tabId: 'tab1', leafId: 'a' },
          { handle: 'term_idle', title: 'Pull latest changes', agentIdentity: null, worktreeId: 'w2', tabId: 'tab2', leafId: 'b' },
          { handle: 'term_shell', title: 'Diagram', agentIdentity: null, worktreeId: 'w1', tabId: 'tab1', leafId: 'c' }
        ]
      }
    }
    if (args[0] === 'worktree' && args[1] === 'ps') {
      return { worktrees: [{ agents: [{ paneKey: 'tab1:a', agentType: 'claude', state: 'working' }, { paneKey: 'tab2:b', agentType: 'claude', state: 'done' }] }] }
    }
    return { environments: [] }
  }
  const worker = await mountWorker(createWorker(idle, quiet), { host: mockHost() })
  const listed = await worker.request('agents.list')
  assert.ok(listed.ok)
  // The idle agent is found through the pane report; the plain shell beside it is not an agent.
  assert.deepEqual(listed.agents.map((agent) => [agent.terminalId, agent.agent]), [
    ['term_busy', 'claude'],
    ['term_idle', 'claude']
  ])
  await worker.deactivate()
})

/** A vault folder in memory. */
function fakeVault(there = true): { disk: VaultDisk; files: Map<string, string> } {
  const files = new Map<string, string>()
  return {
    files,
    disk: {
      folder: '/vault/Todo',
      exists: async () => there,
      read: async () => [...files].map(([name, text]) => ({ name, text })),
      write: async ({ name, text }) => void files.set(name, text),
      remove: async (name) => void files.delete(name)
    }
  }
}

test('keeps the lists in step with the vault folder set in its settings', async () => {
  const vault = fakeVault()
  const host = mockHost({
    storage: { todos, prefs: { list: 'default', lists: [{ id: 'default', title: 'Home' }] } },
    settings: { vaultFolder: '/vault/Todo' }
  })
  const handle = createWorker(cli, { inbox: fakeInbox(), timers: false, vaultDisk: () => vault.disk })
  const worker = await mountWorker(handle, { host })
  await handle.look()
  assert.deepEqual([...vault.files.keys()], ['Home.md'])
  // The note carries the address the to-do has here, for the other machines.
  assert.ok(vault.files.get('Home.md')?.includes('- [ ] Write docs %%TODO-1 id:a created:1%% 🔺'))

  // Ticked on another machine, and a list added there.
  vault.files.set('Home.md', vault.files.get('Home.md')!.replace('- [ ] Write docs', '- [x] Write docs'))
  vault.files.set('Work.md', '---\nsimple-todo-list: work\n---\n\n- [ ] Plan sprint\n')
  await handle.look()
  const stored = host.data().storage.todos as unknown as { id: string; done: boolean; list?: string; text: string }[]
  assert.equal(stored.find((todo) => todo.id === 'a')?.done, true)
  assert.deepEqual(stored.at(-1) && { text: stored.at(-1)!.text, list: stored.at(-1)!.list }, { text: 'Plan sprint', list: 'work' })
  const prefs = host.data().storage.prefs as unknown as { list: string; lists: unknown[] }
  assert.deepEqual(prefs.lists, [{ id: 'default', title: 'Home' }, { id: 'work', title: 'Work' }])
  assert.equal(prefs.list, 'default')
  // Typed in a note, it got an address, which the next sync writes into the note.
  assert.equal((stored.at(-1) as unknown as { ref?: string }).ref, 'TODO-3')
  await handle.look()
  assert.match(vault.files.get('Work.md')!, /- \[ \] Plan sprint %%TODO-3 id:\S+ created:\d+(?: edited:\d+)?%%/)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('a preference the panel changes is stored over the lists the vault changed meanwhile', async () => {
  const vault = fakeVault()
  const host = mockHost({
    storage: { todos, prefs: { list: 'default', lists: [{ id: 'default', title: 'Home' }], view: 'open' } },
    settings: { vaultFolder: '/vault/Todo' }
  })
  const handle = createWorker(cli, { inbox: fakeInbox(), timers: false, vaultDisk: () => vault.disk })
  const worker = await mountWorker(handle, { host })
  await handle.look()
  // A list added on another machine comes in...
  vault.files.set('Work.md', '---\nsimple-todo-list: work\n---\n\n- [ ] Plan sprint\n')
  await handle.look()
  // ...while the panel, which had not heard of it yet, changes its view.
  assert.deepEqual(await worker.request('prefs.change', { patch: { view: 'done' } }), { ok: true })
  const prefs = host.data().storage.prefs as unknown as { view: string; lists: { id: string }[] }
  assert.equal(prefs.view, 'done')
  assert.deepEqual(prefs.lists.map((list) => list.id), ['default', 'work'])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('a list note deleted in the vault moves its to-dos to the first list, and says so', async () => {
  const vault = fakeVault()
  const stored = [...todos, { id: 'w', text: 'Plan sprint', done: false, createdAt: 3, list: 'work' }]
  const host = mockHost({
    storage: { todos: stored as never, prefs: { list: 'default', lists: [{ id: 'default', title: 'Home' }, { id: 'work', title: 'Work' }] } },
    settings: { vaultFolder: '/vault/Todo' }
  })
  const handle = createWorker(cli, { inbox: fakeInbox(), timers: false, vaultDisk: () => vault.disk })
  const worker = await mountWorker(handle, { host })
  await handle.look()
  vault.files.delete('Work.md')
  await handle.look()
  const after = host.data().storage.todos as unknown as { id: string; list?: string }[]
  assert.deepEqual(after.find((todo) => todo.id === 'w')?.list, undefined)
  assert.deepEqual((host.data().storage.prefs as unknown as { lists: { id: string }[] }).lists.map((list) => list.id), ['default'])
  assert.deepEqual(host.callsOf('notifications.show'), [{ title: 'A list was removed in Obsidian', body: '"Work" (1 to-do): moved to "Home".' }])
  await handle.look()
  assert.ok(vault.files.get('Home.md')?.includes('- [ ] Plan sprint'))
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('a vault folder that is not there is not synced', async () => {
  const vault = fakeVault(false)
  const host = mockHost({ storage: { todos }, settings: { vaultFolder: '/vault/Todo' } })
  const handle = createWorker(cli, { inbox: fakeInbox(), timers: false, vaultDisk: () => vault.disk })
  const worker = await mountWorker(handle, { host })
  await handle.look()
  assert.equal(vault.files.size, 0)
  assert.equal(host.data().storage.vault, undefined)
  await worker.deactivate()
})
