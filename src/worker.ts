// The plugin's worker. Because the manifest has a status bar item, Orca keeps it running while
// the plugin is enabled. It keeps the status bar in step with the task list and does what a
// sandboxed panel may not: list and open workspaces, launch agents and type into terminals.
// Workspaces of this Orca go through the plugin host API. Paired Orca servers, and the list of
// running agents beyond the focused workspace, are only reachable through the `orca` CLI.
import type { OrcaWorkerApi } from 'orca/worker'
import { dayOf, parseTodos, statusBarOf, summaryOf, titleOf } from './core/todos.ts'
import { homedir } from 'node:os'
import { SKILL_REMOVED_KEY, skillText } from './core/skill.ts'
import { applyChange, parseChange } from './core/listChange.ts'
import { findTodo, parseRefState, REFS_KEY, withRefs } from './core/refs.ts'
import { AGENT_OUTCOMES, AGENT_STATES, DEFAULT_LIST, PREFS_KEY, TODOS_KEY, type AgentLink, type AgentOutcome, type AgentState, type Todo } from './core/types.ts'
import type { OrcaProject, Outcome } from './protocol.ts'
import { agentStates, listAgents, sendToAgent, terminalIn } from './worker/agents.ts'
import {
  applyAgentEvent,
  applyAgentStates,
  applyReports,
  autoArchive,
  dueReminder,
  inboxTodos,
  linkedTodos,
  parseSettings,
  promptOf,
  readReports,
  type Reminded,
  type ReportTo,
  type Settings
} from './worker/chores.ts'
import { runOrcaCli, type OrcaCli } from './worker/cli.ts'
import { inboxFile, type InboxFile } from './worker/files.ts'
import { listRemoteProjects, mergeProjects } from './worker/remote.ts'
import { syncSkill } from './worker/skill.ts'
import { vaultDiskAt, type VaultDisk } from './worker/vault.ts'
import { parseBase, syncVault } from './core/vault.ts'
import { emptyGuard, guardWrites } from './core/vaultGuard.ts'
import { parsePrefs } from './ui/state.ts'

const STATUS_BAR_ITEM = 'open'
const PANEL_ID = 'simple-todo'
const REMINDED_KEY = 'reminded'
/** The text of the agent skill the worker installed, while that copy is still its own. */
const SKILL_KEY = 'skill'
/** What was in step with the vault folder at the last sync. */
const VAULT_KEY = 'vault'

/** How often the worker looks: at the inbox, at the agents to-dos were sent to, and at the clock. */
const INBOX_MS = 5_000
const AGENTS_MS = 20_000
const CHORES_MS = 60_000
const VAULT_MS = 5_000

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Runs a host action and reports a failure as a message instead of throwing at the panel. */
async function attempt<T extends object>(run: () => Promise<T>): Promise<Outcome<T>> {
  try {
    return { ok: true, ...(await run()) }
  } catch (error) {
    return { ok: false, error: messageOf(error) }
  }
}

type ListedWorkspace = {
  id: string
  kind: 'worktree' | 'folder'
  name: string
  project?: string | null
  branch: string | null
}

/** Workspaces grouped into projects: Orca names the project of each; a workspace without one stands alone. */
export function groupProjects(workspaces: readonly ListedWorkspace[]): OrcaProject[] {
  const projects = new Map<string, OrcaProject>()
  for (const workspace of workspaces) {
    const name = workspace.project || workspace.name
    const project = projects.get(name) ?? { name, workspaces: [] }
    project.workspaces.push({
      id: workspace.id,
      kind: workspace.kind,
      name: workspace.name,
      branch: workspace.branch
    })
    projects.set(name, project)
  }
  return [...projects.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export interface WorkerOptions {
  /** The inbox file; tests stand in for the disk. */
  inbox?: InboxFile
  /** The home folder to keep the agent skill installed in. Without one the skill is left alone. */
  skillHome?: string
  /** The vault folder on disk; tests stand in for it. */
  vaultDisk?: (folder: string) => VaultDisk
  /** Whether to keep looking on timers. Tests turn them off and call for a look themselves. */
  timers?: boolean
}

/** What a test may ask the worker to do now, instead of waiting for its timers. */
export interface WorkerHandle {
  /** A worker module is a bag of exports. */
  [key: string]: unknown
  default: (orca: OrcaWorkerApi) => void
  deactivate: () => void
  /** One look at the inbox, the agents and the clock. */
  look: () => Promise<void>
}

/**
 * The worker module, given the way to run the `orca` CLI. Workspaces of this Orca go through
 * the plugin host API; paired Orca servers and agents beyond the focused workspace can only be
 * reached by the CLI.
 */
export function createWorker(cli: OrcaCli, options: WorkerOptions = {}): WorkerHandle {
  let stop = (): void => undefined
  let look = async (): Promise<void> => undefined
  return {
    default(orca) {
      const running = start(orca, cli, options)
      stop = running.stop
      look = running.look
    },
    deactivate: () => stop(),
    look: () => look()
  }
}

const worker = createWorker(runOrcaCli, { skillHome: homedir() })
export default worker.default
/** Orca awaits this before it stops the worker. */
export const deactivate = worker.deactivate

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function start(
  orca: OrcaWorkerApi,
  cli: OrcaCli,
  options: WorkerOptions
): { stop: () => void; look: () => Promise<void> } {
  const inbox = options.inbox ?? inboxFile()

  async function loadTodos(): Promise<Todo[]> {
    return parseTodos(await orca.storage.get(TODOS_KEY))
  }

  let shown = ''
  async function refreshStatusBar(): Promise<void> {
    try {
      const state = statusBarOf(await loadTodos(), dayOf(Date.now()))
      const signature = JSON.stringify(state)
      if (signature === shown) {
        return
      }
      await orca.host.call(
        'statusBar.update',
        state.visible
          ? { id: STATUS_BAR_ITEM, visible: true, text: state.text, tone: state.tone, tooltip: state.tooltip }
          : { id: STATUS_BAR_ITEM, visible: false }
      )
      shown = signature
    } catch (error) {
      orca.log(`status bar update failed: ${messageOf(error)}`)
    }
  }

  // The panel writes the list to storage; every write lands here.
  orca.storage.onDidChange(({ key }) => {
    if (key === TODOS_KEY) {
      void refreshStatusBar()
    }
  })
  void refreshStatusBar()

  orca.commands.register('simple-todo.summary', async () => summaryOf(await loadTodos()))

  async function settings(): Promise<Settings> {
    try {
      return parseSettings(await orca.settings.get())
    } catch {
      // Older Orca, or settings not granted: the defaults.
      return parseSettings({})
    }
  }

  // Every change to the list is read, changed and written in turn, so a look at the inbox and
  // a look at the agents never write over each other.
  let queue: Promise<unknown> = Promise.resolve()
  function changeTodos(change: (todos: Todo[]) => readonly Todo[] | Promise<readonly Todo[]>): Promise<void> {
    const run = queue.then(async () => {
      const before = await loadTodos()
      const after = await change(before)
      if (after !== before) {
        await orca.storage.set(TODOS_KEY, after as never)
      }
    })
    queue = run.catch(() => undefined)
    return run
  }

  /** Changes the stored preferences, in the same queue as the list: the panel's changes and the
   *  vault's lists are applied one after the other, each to what the other left. */
  function changePrefs(change: (prefs: Record<string, unknown>) => Record<string, unknown>): Promise<void> {
    const run = queue.then(async () => {
      const stored = await orca.storage.get(PREFS_KEY)
      const before = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {}
      const after = change(before)
      if (JSON.stringify(after) !== JSON.stringify(before)) {
        await orca.storage.set(PREFS_KEY, after as never)
      }
    })
    queue = run.catch(() => undefined)
    return run
  }

  // The panel's changed preferences, by field, over what is stored.
  orca.panels.handle('prefs.change', ({ patch }) =>
    attempt(async () => {
      const fields = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}
      await changePrefs((prefs) => ({ ...prefs, ...fields }))
      return {}
    })
  )

  /** The list with an address on every to-do. The series are stored first: should the list then
   *  fail to store, a number is skipped, never given twice. */
  async function withAddresses(todos: readonly Todo[]): Promise<readonly Todo[]> {
    const given = withRefs(todos, parseRefState(await orca.storage.get(REFS_KEY)))
    if (!given.changed) {
      return todos
    }
    await orca.storage.set(REFS_KEY, given.state as never)
    return given.todos
  }

  // To-dos kept from before addresses get theirs.
  void changeTodos(withAddresses).catch((error: unknown) => orca.log(`addresses failed: ${messageOf(error)}`))

  // --- quick add ---------------------------------------------------------------------------

  /** Set when the shortcut is pressed; a panel that was not open yet asks for it as it loads. */
  let composePending = false
  let pluginKey: string | undefined

  /** This plugin's key, which `orca plugin open` needs: the installed one that ends in its id. */
  async function findPluginKey(): Promise<string | undefined> {
    if (pluginKey) {
      return pluginKey
    }
    const listed = (await cli(['plugin', 'list'])) as { plugins?: unknown } | unknown[] | null
    const plugins = Array.isArray(listed) ? listed : Array.isArray(listed?.plugins) ? listed.plugins : []
    const mine = plugins.filter(
      (plugin): plugin is { pluginKey: string; isDev?: boolean } =>
        typeof (plugin as { pluginKey?: unknown })?.pluginKey === 'string' &&
        (plugin as { pluginKey: string }).pluginKey.endsWith(`.${PANEL_ID}`)
    )
    // A development copy overrides an installed one, so it is the one running this code.
    pluginKey = (mine.find((plugin) => plugin.isDev) ?? mine[0])?.pluginKey
    return pluginKey
  }

  orca.commands.register('simple-todo.quickAdd', async () => {
    composePending = true
    // An open panel hears this at once; one that has to open first asks with `compose.take`.
    orca.panels.post('compose', {})
    try {
      const key = await findPluginKey()
      if (!key) {
        return 'Open the Simple Todo panel to add a to-do.'
      }
      await cli(['plugin', 'open', key, `--panel=${PANEL_ID}`])
      return ''
    } catch (error) {
      return `Could not open the Simple Todo panel: ${messageOf(error)}`
    }
  })

  orca.panels.handle('compose.take', () => {
    const pending = composePending
    composePending = false
    return { pending }
  })

  orca.panels.handle('inbox.path', () => ({ path: inbox.path }))
  orca.panels.handle('vault.check', async ({ folder }) => ({
    exists: await (options.vaultDisk ?? vaultDiskAt)(folder).exists()
  }))

  // The panel's changes, applied to the list as it stands, in the same queue as the worker's own.
  orca.panels.handle('todos.change', (change) =>
    attempt(async () => {
      await changeTodos((todos) => parseTodos(applyChange(todos, parseChange(change))))
      return {}
    })
  )

  // --- looking, on a timer -----------------------------------------------------------------

  /** Takes in what agents appended to the inbox file: new to-dos, and reports on sent ones. */
  async function takeInbox(): Promise<void> {
    // Taken out of the file first: if storing fails the lines are lost, but never added twice.
    const source = await inbox.take()
    if (!source.trim()) {
      return
    }
    const now = Date.now()
    const prefs = (await orca.storage.get(PREFS_KEY)) as { list?: unknown } | null
    const list = typeof prefs?.list === 'string' && prefs.list ? prefs.list : DEFAULT_LIST
    const { completeOnReport } = await settings()
    let stuck: Todo[] = []
    await changeTodos(async (todos) => {
      const { reports, rest } = readReports(source, todos)
      const reported = applyReports(todos, reports, completeOnReport, now)
      const added = inboxTodos(rest, list, newId, now, dayOf(now))
      stuck = reported.stuck
      if (reports.length > 0) {
        orca.log(`took ${reports.length} report(s) from agents`)
      }
      if (added.length === 0) {
        return reported.todos
      }
      orca.log(`added ${added.length} to-do(s) from the inbox`)
      return withAddresses([...reported.todos, ...added])
    })
    if (stuck.length > 0) {
      await orca.host.call('notifications.show', {
        title: stuck.length === 1 ? 'An agent needs you' : `${stuck.length} agents need you`,
        body: stuck
          .slice(0, 4)
          .map((todo) => `${titleOf(todo)}: ${todo.agent?.report?.text || 'stuck'}`)
          .join('\n')
      })
    }
  }

  /** Asks what the agents that were sent to-dos are doing now. */
  async function followAgents(): Promise<void> {
    const linked = linkedTodos(await loadTodos())
    if (linked.length === 0) {
      return
    }
    const environments = [...new Set(linked.map((todo) => todo.agent?.environmentId ?? ''))]
    const { states, reachable } = await agentStates(cli, environments, (message) => orca.log(message))
    await changeTodos((todos) => applyAgentStates(todos, states, reachable))
  }

  // Orca says at once what an agent of this Orca is doing; the look on a timer still finds a
  // closed terminal, and covers paired servers, which send no events here.
  orca.events.on('agent.status.changed', async (event) => {
    const state = event.mainAgent?.state ?? event.state
    const terminalId = event.terminalId
    if (!terminalId || !(AGENT_STATES as readonly string[]).includes(state)) {
      return
    }
    // Every agent's every change arrives here: most are of agents no to-do was sent to.
    if (!(await loadTodos()).some((todo) => todo.agent?.terminalId === terminalId && !todo.agent.environmentId)) {
      return
    }
    const outcome = event.mainAgent?.outcome
    await changeTodos((todos) =>
      applyAgentEvent(todos, {
        terminalId,
        state: state as AgentState,
        ...((AGENT_OUTCOMES as readonly string[]).includes(outcome ?? '') ? { outcome: outcome as AgentOutcome } : {}),
        ...(event.sessionId ? { sessionId: event.sessionId } : {})
      })
    ).catch((error: unknown) => orca.log(`agent event failed: ${messageOf(error)}`))
  })

  /** What follows the clock: putting old done to-dos away, and reminding of due days. */
  async function chores(): Promise<void> {
    const { archiveAfterDays, dueReminders } = await settings()
    const now = Date.now()
    await changeTodos((todos) => autoArchive(todos, archiveAfterDays, now))
    // The day may have turned: an open to-do can become overdue without anything changing.
    await refreshStatusBar()
    if (!dueReminders) {
      return
    }
    const stored = (await orca.storage.get(REMINDED_KEY)) as Reminded | null
    const before = stored && typeof stored === 'object' ? stored : {}
    const { reminder, reminded } = dueReminder(await loadTodos(), before, dayOf(now))
    if (JSON.stringify(reminded) !== JSON.stringify(before)) {
      // Recorded before showing: a notification that fails is not retried every minute.
      await orca.storage.set(REMINDED_KEY, reminded)
    }
    if (reminder) {
      await orca.host.call('notifications.show', reminder)
    }
  }

  /**
   * Installs, updates or removes the agent skill, as the setting says. Runs when the worker
   * starts and when the setting changes, never on a timer. A skill the person removed by hand
   * stays removed until they turn the setting off, which forgets that, and on again.
   */
  let skillNotes = ''
  async function keepSkill(): Promise<void> {
    if (options.skillHome === undefined) {
      return
    }
    const { agentSkill } = await settings()
    if ((await orca.storage.get(SKILL_REMOVED_KEY)) === true) {
      if (agentSkill) {
        return
      }
      await orca.storage.delete(SKILL_REMOVED_KEY)
    }
    const stored = await orca.storage.get(SKILL_KEY)
    const before = typeof stored === 'string' ? stored : null
    const { written, notes, removed } = await syncSkill(options.skillHome, skillText(), agentSkill, before)
    if (removed) {
      await orca.storage.set(SKILL_REMOVED_KEY, true)
    }
    if (written !== before) {
      await (written === null ? orca.storage.delete(SKILL_KEY) : orca.storage.set(SKILL_KEY, written))
      orca.log(
        removed
          ? 'the agent skill was removed by hand: it stays removed until "Let agents add to-dos" is turned off and on again'
          : written === null
            ? 'removed the agent skill'
            : 'installed the agent skill'
      )
    }
    // Said once, not on every look.
    if (notes.join('\n') !== skillNotes) {
      skillNotes = notes.join('\n')
      notes.forEach((note) => orca.log(note))
    }
  }

  /** Keeps the lists in step with the vault folder, when one is set. */
  let vaultSaid = ''
  // What this machine wrote to each note lately, to notice a tug-of-war with another machine.
  let guard = emptyGuard()
  let heldSaid = ''
  const sayOnce = (text: string): void => {
    if (text && text !== vaultSaid) {
      text.split('\n').forEach((line) => orca.log(line))
    }
    vaultSaid = text
  }
  async function syncWithVault(): Promise<void> {
    const { vaultFolder } = await settings()
    if (!vaultFolder) {
      return
    }
    const disk = (options.vaultDisk ?? vaultDiskAt)(vaultFolder)
    if (!(await disk.exists())) {
      sayOnce(`vault folder ${vaultFolder} is not there: not syncing`)
      return
    }
    let moved: { title: string; count: number }[] = []
    let firstList = ''
    const held: string[] = []
    await changeTodos(async (todos) => {
      const [files, storedPrefs, storedBase] = await Promise.all([
        disk.read(),
        orca.storage.get(PREFS_KEY),
        orca.storage.get(VAULT_KEY)
      ])
      const prefs = parsePrefs(storedPrefs)
      const now = Date.now()
      const result = syncVault({
        folder: vaultFolder,
        todos,
        lists: prefs.lists,
        files,
        base: parseBase(storedBase),
        newId,
        now,
        today: dayOf(now)
      })
      // Removed first: a rename that differs only in case is a remove and a write of one file.
      for (const name of result.deletes) {
        await disk.remove(name)
      }
      const guarded = guardWrites(result.writes, files, now, guard)
      guard = guarded.state
      for (const file of guarded.writes) {
        await disk.write(file)
      }
      if (guarded.writes.length + result.deletes.length > 0) {
        orca.log(`vault: wrote ${guarded.writes.length} note(s), removed ${result.deletes.length}`)
      }
      held.push(...guarded.held.filter((note) => note.first).map(({ name, why }) => `${name}: ${why}`))
      // Only the lists change, here in the queue the panel's preference changes also go through,
      // so the preferences read above are still the stored ones.
      if (JSON.stringify(result.lists) !== JSON.stringify(prefs.lists)) {
        const raw = storedPrefs && typeof storedPrefs === 'object' ? storedPrefs : {}
        const list = result.lists.some((item) => item.id === prefs.list) ? prefs.list : result.lists[0].id
        await orca.storage.set(PREFS_KEY, { ...raw, lists: result.lists, list } as never)
      }
      if (JSON.stringify(result.base) !== JSON.stringify(storedBase)) {
        await orca.storage.set(VAULT_KEY, result.base as never)
      }
      sayOnce(result.notes.join('\n'))
      moved = result.moved
      firstList = result.lists[0]?.title ?? ''
      // A to-do typed in a note gets its address here, as one from the inbox does; the next sync
      // writes it into the note, for the other machines.
      return JSON.stringify(result.todos) === JSON.stringify(todos) ? todos : withAddresses(result.todos)
    })
    // Held writes: said aloud once, as the note is no longer kept in step from this machine.
    if (held.length > 0 && held.join('; ') !== heldSaid) {
      heldSaid = held.join('; ')
      held.forEach((note) => orca.log(`vault: not writing ${note}`))
      await orca.host.call('notifications.show', {
        title: 'Simple Todo paused writing to Obsidian',
        body: `${heldSaid}. Your to-dos are safe; it tries again in 30 minutes.`
      })
    }
    // A list whose note went from the vault: said aloud, as its to-dos moved somewhere else.
    if (moved.length > 0) {
      const what = moved.map(({ title, count }) => `"${title}" (${count} to-do${count === 1 ? '' : 's'})`).join(', ')
      await orca.host.call('notifications.show', {
        title: moved.length === 1 ? 'A list was removed in Obsidian' : 'Lists were removed in Obsidian',
        body: `${what}: moved to "${firstList}".`
      })
    }
  }

  const guarded = (name: string, run: () => Promise<void>) => (): Promise<void> =>
    run().catch((error: unknown) => orca.log(`${name} failed: ${messageOf(error)}`))
  const lookAtInbox = guarded('inbox', takeInbox)
  const lookAtAgents = guarded('agents', followAgents)
  const lookAtClock = guarded('chores', chores)
  const lookAtVault = guarded('vault', syncWithVault)
  // One at a time: a setting flipped during a look must not write while the look removes.
  let skillRun: Promise<void> = Promise.resolve()
  const lookAtSkill = (): Promise<void> => (skillRun = skillRun.then(guarded('agent skill', keepSkill)))
  const settingsWatch = orca.settings.onDidChange(() => {
    if (options.skillHome !== undefined) {
      void lookAtSkill()
    }
    void lookAtVault()
  })

  const timers =
    options.timers === false
      ? []
      : [
          setInterval(() => void lookAtInbox(), INBOX_MS),
          setInterval(() => void lookAtAgents(), AGENTS_MS),
          setInterval(() => void lookAtClock(), CHORES_MS),
          setInterval(() => void lookAtVault(), VAULT_MS)
        ]
  if (options.timers !== false) {
    void lookAtInbox()
    void lookAtClock()
    void lookAtSkill()
    void lookAtVault()
  }

  orca.panels.handle('projects.list', () =>
    attempt(async () => {
      const [local, remote] = await Promise.all([
        // Older Orca has no workspace.list: the panel then offers hand-typed names only.
        orca.host.has('workspace.list')
          ? orca.host.call('workspace.list').then(({ workspaces }) => groupProjects(workspaces))
          : [],
        listRemoteProjects(cli, (message) => orca.log(message))
      ])
      return { projects: mergeProjects(local, remote) }
    })
  )

  orca.panels.handle('workspace.open', ({ workspaceId, environmentId }) =>
    attempt(async () => {
      if (environmentId) {
        await cli([
          'worktree',
          'activate',
          `--environment=${environmentId}`,
          `--worktree=id:${workspaceId}`
        ])
      } else {
        await orca.host.call('workspace.open', { workspaceId })
      }
      return {}
    })
  )

  orca.panels.handle('agents.list', () =>
    attempt(async () => {
      // The CLI names this Orca's workspaces by other ids than the host's list does; their
      // folders are the same.
      const listed = orca.host.has('workspace.list') ? await orca.host.call('workspace.list').catch(() => null) : null
      const local = Array.isArray(listed?.workspaces) ? listed.workspaces : []
      const byPath = new Map(local.filter((workspace) => workspace.path).map((workspace) => [workspace.path, workspace.id]))
      const localId = (worktreeId: string | null, path: string | null) => (path ? byPath.get(path) : undefined) ?? worktreeId
      return { agents: await listAgents(cli, (message) => orca.log(message), localId) }
    })
  )

  /**
   * Where an agent sent a to-do reports on it, by the to-do's address. Only an agent of this
   * Orca: one on a paired server runs on another machine, which has its own inbox file that
   * nothing reads.
   */
  async function reportTo(todoId: string | undefined, environmentId: string | undefined): Promise<ReportTo | undefined> {
    if (!todoId || environmentId) {
      return undefined
    }
    await inbox.prepare()
    const todo = findTodo(await loadTodos(), todoId)
    return { id: todo?.ref ?? todoId, inbox: inbox.path }
  }

  /** Records on a to-do the agent it was just sent to, replacing any earlier one and its report. */
  async function recordAgent(todoId: string | undefined, link: AgentLink): Promise<void> {
    if (!todoId) {
      return
    }
    await changeTodos((todos) => {
      const id = findTodo(todos, todoId)?.id
      return id ? todos.map((todo) => (todo.id === id ? { ...todo, agent: link } : todo)) : todos
    })
  }

  orca.panels.handle('handoff.text', ({ todoId }) =>
    attempt(async () => {
      const todo = findTodo(await loadTodos(), todoId)
      if (!todo) {
        throw new Error('That to-do is no longer in the list.')
      }
      return { text: promptOf(todo.text, await settings(), await reportTo(todo.id, undefined)) }
    })
  )

  /** Shows a terminal of this Orca. False when Orca has no such terminal any more. */
  async function focusTerminal(terminalId: string): Promise<boolean> {
    try {
      if (orca.host.has('terminal.focus')) {
        await orca.host.call('terminal.focus', { terminalId })
      } else {
        await cli(['terminal', 'switch', `--terminal=${terminalId}`])
      }
      return true
    } catch {
      return false
    }
  }

  /** The link to a resumed session's new terminal, followed afresh. */
  function relinked(link: AgentLink, terminalId: string): AgentLink {
    const { state: _state, started: _started, outcome: _outcome, ...rest } = link
    return { ...rest, terminalId }
  }

  orca.panels.handle('agent.open', ({ todoId }) =>
    attempt(async (): Promise<{ how: 'focused' | 'resumed' | 'workspace' }> => {
      const link = (await loadTodos()).find((todo) => todo.id === todoId)?.agent
      if (!link) {
        throw new Error('This to-do was not sent to an agent.')
      }
      if (link.environmentId) {
        const environment = `--environment=${link.environmentId}`
        try {
          await cli(['terminal', 'switch', environment, `--terminal=${link.terminalId}`])
          return { how: 'focused' }
        } catch (error) {
          if (!link.workspaceId) {
            throw error
          }
          await cli(['worktree', 'activate', environment, `--worktree=id:${link.workspaceId}`])
          return { how: 'workspace' }
        }
      }
      if (link.state !== 'gone' && (await focusTerminal(link.terminalId))) {
        return { how: 'focused' }
      }
      if (link.sessionId && link.workspaceId && link.agent && orca.host.has('agent.resume')) {
        try {
          const { terminalId } = await orca.host.call('agent.resume', {
            workspaceId: link.workspaceId,
            agent: link.agent as never,
            sessionId: link.sessionId
          })
          await changeTodos((todos) =>
            todos.map((todo) => (todo.id === todoId && todo.agent ? { ...todo, agent: relinked(todo.agent, terminalId) } : todo))
          )
          await focusTerminal(terminalId)
          return { how: 'resumed' }
        } catch (error) {
          orca.log(`could not resume the ${link.agent} session: ${messageOf(error)}`)
        }
      }
      if (link.workspaceId) {
        await orca.host.call('workspace.open', { workspaceId: link.workspaceId })
        return { how: 'workspace' }
      }
      throw new Error("The agent's terminal has closed, and Orca named no session to resume.")
    })
  )

  orca.panels.handle('agent.send', ({ terminalId, environmentId, prompt, todoId, title, workspaceId, agent }) =>
    attempt(async () => {
      const text = promptOf(prompt, await settings(), await reportTo(todoId, environmentId))
      await sendToAgent(cli, { terminalId, environmentId }, text)
      await recordAgent(todoId, {
        terminalId,
        ...(environmentId ? { environmentId } : {}),
        title: title || agent || 'Agent',
        sentAt: Date.now(),
        ...(workspaceId ? { workspaceId } : {}),
        ...(agent ? { agent } : {})
      })
      return {}
    })
  )

  orca.panels.handle('agent.launch', ({ workspaceId, environmentId, agent, prompt, todoId, title }) =>
    attempt(async (): Promise<{ terminalId?: string }> => {
      const text = promptOf(prompt, await settings(), await reportTo(todoId, environmentId))
      let terminalId: string | undefined
      if (environmentId) {
        const answer = await cli([
          'agent',
          'launch',
          `--environment=${environmentId}`,
          `--worktree=id:${workspaceId}`,
          `--agent=${agent}`,
          // One argument with `=`: a task that starts with `-` is still the prompt, not a flag.
          `--prompt=${text}`
        ])
        terminalId = terminalIn(answer)
      } else {
        terminalId = (await orca.host.call('agent.launch', { workspaceId, agent, prompt: text })).terminalId || undefined
      }
      // Without a terminal there is nothing to follow; a report from the agent still ticks the to-do.
      if (terminalId) {
        await recordAgent(todoId, {
          terminalId,
          ...(environmentId ? { environmentId } : {}),
          title: title || agent,
          sentAt: Date.now(),
          workspaceId,
          agent
        })
      }
      return terminalId ? { terminalId } : {}
    })
  )

  return {
    stop() {
      timers.forEach((timer) => clearInterval(timer))
      settingsWatch.dispose()
    },
    async look() {
      await lookAtInbox()
      await lookAtAgents()
      await lookAtClock()
      await lookAtSkill()
      await lookAtVault()
    }
  }
}
