// What the worker does on its own, between requests: remind of due days, put old done to-dos
// away, follow the agents to-dos were sent to, and take in what agents left in the inbox. Each
// is a pure function over the list here; src/worker.ts runs them on a timer and stores the result.
import { parseChecklist } from '../core/transfer.ts'
import { tidyText, titleOf, withDone } from '../core/todos.ts'
import { findTodo } from '../core/refs.ts'
import { DEFAULT_LIST, type AgentOutcome, type AgentState, type ReportKind, type Todo } from '../core/types.ts'

export interface Settings {
  /** Text put before a to-do when it is sent to an agent. */
  promptPrefix: string
  /** Tick a to-do when the agent it was sent to reports it done. */
  completeOnReport: boolean
  /** Archive done to-dos after this many days; 0 never does. */
  archiveAfterDays: number
  /** Show a desktop notification when a to-do becomes due. */
  dueReminders: boolean
  /** Keep the agent skill installed, so agents know how to add to-dos. */
  agentSkill: boolean
  /** A folder of Markdown notes to keep the lists in step with; empty keeps them on this machine. */
  vaultFolder: string
}

export const DEFAULT_SETTINGS: Settings = {
  promptPrefix: '',
  completeOnReport: true,
  archiveAfterDays: 14,
  dueReminders: true,
  agentSkill: true,
  vaultFolder: ''
}

export function parseSettings(stored: Record<string, unknown>): Settings {
  const days = stored.archiveAfterDays
  return {
    promptPrefix: typeof stored.promptPrefix === 'string' ? stored.promptPrefix : DEFAULT_SETTINGS.promptPrefix,
    completeOnReport: stored.completeOnReport !== false,
    archiveAfterDays:
      typeof days === 'number' && Number.isFinite(days) && days >= 0 ? Math.floor(days) : DEFAULT_SETTINGS.archiveAfterDays,
    dueReminders: stored.dueReminders !== false,
    agentSkill: stored.agentSkill !== false,
    vaultFolder: typeof stored.vaultFolder === 'string' ? stored.vaultFolder.trim() : ''
  }
}

/** Where an agent reports on a to-do it was sent: the to-do's address (its id without one) and the inbox file. */
export interface ReportTo {
  id: string
  inbox: string
}

/** What an agent is told after the to-do: how to say it is done, or stuck on the person. */
export function reportFooter({ id, inbox }: ReportTo): string {
  return [
    '---',
    `Simple Todo sent you this to-do, ${id}. When you have finished it, report that with one line:`,
    `echo 'done ${id} <what you did, in one line>' >> "${inbox}"`,
    'If you cannot finish it without the user, report that instead:',
    `echo 'stuck ${id} <what you need from them, in one line>' >> "${inbox}"`
  ].join('\n')
}

/**
 * A to-do as the prompt an agent gets: the prefix from the settings, a blank line, the text,
 * then how to report back, for an agent that can reach the inbox file.
 */
export function promptOf(text: string, settings: Settings, reportTo?: ReportTo): string {
  const prefix = settings.promptPrefix.trim()
  return [prefix, text, reportTo ? reportFooter(reportTo) : ''].filter(Boolean).join('\n\n')
}

// --- due reminders -------------------------------------------------------------------------

export interface Reminder {
  title: string
  body: string
}

/** Which due day each to-do was last reminded of, by id. */
export type Reminded = Record<string, string>

/**
 * The reminder to show now, if any: for open to-dos that are due today or overdue and have not
 * been reminded of that due day yet. One notification covers them all. Also answers the record
 * to store, with entries of to-dos that no longer need one dropped.
 */
export function dueReminder(
  todos: readonly Todo[],
  reminded: Reminded,
  today: string
): { reminder: Reminder | null; reminded: Reminded } {
  const pending = todos.filter((todo) => !todo.done && todo.archivedAt === undefined && todo.due !== undefined && todo.due <= today)
  const fresh = pending.filter((todo) => reminded[todo.id] !== todo.due)
  const next: Reminded = {}
  for (const todo of pending) {
    next[todo.id] = todo.due as string
  }
  if (fresh.length === 0) {
    return { reminder: null, reminded: next }
  }
  const overdue = fresh.filter((todo) => (todo.due as string) < today).length
  const kind = overdue === fresh.length ? 'overdue' : overdue === 0 ? 'due today' : 'due'
  const reminder =
    fresh.length === 1
      ? { title: overdue === 1 ? 'To-do overdue' : 'To-do due today', body: titleOf(fresh[0]) }
      : {
          title: `${fresh.length} to-dos ${kind}`,
          body: fresh
            .slice(0, 4)
            .map((todo) => titleOf(todo))
            .join('\n')
        }
  return { reminder, reminded: next }
}

// --- archiving -----------------------------------------------------------------------------

const DAY_MS = 86_400_000

/** Archives to-dos done more than `days` ago. Answers the same array when nothing changes. */
export function autoArchive(todos: readonly Todo[], days: number, now: number): readonly Todo[] {
  if (days <= 0) {
    return todos
  }
  const cutoff = now - days * DAY_MS
  const due = (todo: Todo) =>
    todo.done && todo.archivedAt === undefined && todo.doneAt !== undefined && todo.doneAt <= cutoff
  return todos.some(due) ? todos.map((todo) => (due(todo) ? { ...todo, archivedAt: now } : todo)) : todos
}

// --- agents --------------------------------------------------------------------------------

export function agentLinkKey(link: { terminalId: string; environmentId?: string }): string {
  return `${link.environmentId ?? ''}|${link.terminalId}`
}

/** To-dos whose agent is still worth asking about. */
export function linkedTodos(todos: readonly Todo[]): Todo[] {
  return todos.filter(
    (todo) => todo.agent !== undefined && !todo.done && todo.archivedAt === undefined && todo.agent.state !== 'gone'
  )
}

/**
 * Brings each linked to-do up to date with what its agent is doing. `states` holds every agent
 * found, null for one whose state Orca does not report; `reachable` names the runtimes that answered ('' is this Orca), so an agent on a
 * server that could not be asked keeps its last state instead of reading as gone. An agent
 * that stops is not taken to have finished: only its report ticks the to-do.
 * Answers the same array when nothing changes.
 */
export function applyAgentStates(
  todos: readonly Todo[],
  states: ReadonlyMap<string, AgentState | null>,
  reachable: ReadonlySet<string>
): readonly Todo[] {
  let changed = false
  const next = todos.map((todo) => {
    const link = todo.agent
    if (!link || todo.done || todo.archivedAt !== undefined || link.state === 'gone') {
      return todo
    }
    if (!reachable.has(link.environmentId ?? '')) {
      return todo
    }
    const found = states.get(agentLinkKey(link))
    // Not found: its terminal closed. Found without a state: there, doing what is not known.
    const updated = found === null ? unknownState(todo) : followed(todo, found ?? 'gone')
    changed ||= updated !== todo
    return updated
  })
  return changed ? next : todos
}

/**
 * The to-do with its agent in `state`. Idle when it got the to-do reads as `done`, so only work
 * seen since then counts as starting. How a run ended holds while the agent stays stopped; Orca
 * says it with an event (`outcome`), never when it is asked. Answers the same to-do when nothing changes.
 */
function followed(todo: Todo, state: AgentState, event?: { outcome?: AgentOutcome; sessionId?: string }): Todo {
  const link = todo.agent as NonNullable<Todo['agent']>
  const started = link.started === true || state === 'working' || state === 'blocked'
  const stopped = state === 'done' || state === 'gone'
  const outcome = stopped ? (event ? event.outcome : link.outcome) : undefined
  const sessionId = event?.sessionId ?? link.sessionId
  if (state === link.state && started === (link.started === true) && outcome === link.outcome && sessionId === link.sessionId) {
    return todo
  }
  const { outcome: _outcome, ...rest } = link
  return {
    ...todo,
    agent: {
      ...rest,
      state,
      ...(started ? { started: true } : {}),
      ...(outcome ? { outcome } : {}),
      ...(sessionId ? { sessionId } : {})
    }
  }
}

/** The to-do with its agent there but its state not known; it keeps whether it was seen working. */
function unknownState(todo: Todo): Todo {
  const link = todo.agent as NonNullable<Todo['agent']>
  if (link.state === undefined && link.outcome === undefined) {
    return todo
  }
  const { state: _state, outcome: _outcome, ...rest } = link
  return { ...todo, agent: rest }
}

/** What Orca's `agent.status.changed` says about an agent of this Orca. */
export interface AgentEvent {
  terminalId: string
  state: AgentState
  outcome?: AgentOutcome
  sessionId?: string
}

/**
 * Brings the to-dos sent to the agent an event names up to date at once, instead of at the next
 * look: an agent of this Orca, by its terminal. Answers the same array when nothing changes.
 */
export function applyAgentEvent(todos: readonly Todo[], event: AgentEvent): readonly Todo[] {
  let changed = false
  const next = todos.map((todo) => {
    const link = todo.agent
    if (!link || link.environmentId || link.terminalId !== event.terminalId || todo.done || todo.archivedAt !== undefined) {
      return todo
    }
    const updated = followed(todo, event.state, event)
    changed ||= updated !== todo
    return updated
  })
  return changed ? next : todos
}

// --- agents' reports -----------------------------------------------------------------------

/** What an agent appended about a to-do it was sent. */
export interface Report {
  id: string
  kind: ReportKind
  text: string
}

/** `done <id> <text>` or `stuck <id> <text>`, as the prompt asks; a list marker or colon is let pass. */
const REPORT_LINE = /^\s*(?:[-*+]\s+)?(done|stuck)\s+([^\s:]+):?(?:\s+(.*?))?\s*$/i
const MAX_REPORT_LENGTH = 300

/**
 * Takes the reports out of what the inbox held. A line is a report only when it names a to-do
 * in the list, by its address (`WEB-12`) or its id, so a to-do that happens to start with "done"
 * is still a to-do. Answers the reports in order, by to-do id, and the inbox without them.
 */
export function readReports(source: string, todos: readonly Todo[]): { reports: Report[]; rest: string } {
  const reports: Report[] = []
  const rest: string[] = []
  for (const line of source.replace(/\r\n?/g, '\n').split('\n')) {
    const match = REPORT_LINE.exec(line)
    const todo = match ? findTodo(todos, match[2]) : undefined
    if (match && todo) {
      // The quotes of the example command, when an agent kept them.
      const text = (match[3] ?? '').replace(/^(['"])(.*)\1$/, '$2').trim().slice(0, MAX_REPORT_LENGTH)
      reports.push({ id: todo.id, kind: match[1].toLowerCase() as ReportKind, text })
    } else {
      rest.push(line)
    }
  }
  return { reports, rest: rest.join('\n') }
}

/**
 * Records each report on the agent of its to-do; a later one replaces an earlier. With `tick`, a
 * done report marks the to-do done, even on a to-do whose agent Orca did not name a terminal
 * for (which has nowhere to keep the report's text). Archived to-dos are left alone. Answers the
 * list, and the open to-dos whose agent says it is stuck, so the person can be told.
 */
export function applyReports(
  todos: readonly Todo[],
  reports: readonly Report[],
  tick: boolean,
  now: number
): { todos: readonly Todo[]; stuck: Todo[] } {
  if (reports.length === 0) {
    return { todos, stuck: [] }
  }
  const latest = new Map(reports.map((report) => [report.id, report]))
  const stuck: Todo[] = []
  const next = todos.map((todo) => {
    const report = latest.get(todo.id)
    if (!report || todo.archivedAt !== undefined) {
      return todo
    }
    const reported: Todo = todo.agent
      ? { ...todo, agent: { ...todo.agent, report: { kind: report.kind, text: report.text, at: now } } }
      : todo
    if (report.kind === 'stuck' && !todo.done) {
      stuck.push(reported)
    }
    return report.kind === 'done' && tick && !todo.done ? withDone(reported, true, now) : reported
  })
  return { todos: next, stuck }
}

// --- the inbox -----------------------------------------------------------------------------

/** The to-dos an inbox file holds, for `list`. Anything that is not a to-do line is ignored. */
export function inboxTodos(source: string, list: string, newId: () => string, now: number, today: string): Todo[] {
  return parseChecklist(source, today).map((todo, index) => ({
    ...todo,
    text: tidyText(todo.text),
    id: newId(),
    createdAt: now + index,
    ...(todo.done ? { doneAt: now } : {}),
    ...(list !== DEFAULT_LIST ? { list } : {}),
    origin: 'agent' as const
  }))
}
