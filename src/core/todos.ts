// Pure functions over the task list, shared by the panel and the worker.
import { isHue } from './palette.ts'
import {
  AGENT_OUTCOMES,
  AGENT_STATES,
  DEFAULT_LIST,
  PRIORITIES,
  REPORT_KINDS,
  type AgentLink,
  type AgentOutcome,
  type AgentReport,
  type AgentState,
  type Priority,
  type Todo
} from './types.ts'

const AGENT_STATE_LABELS: Record<AgentState, string> = {
  working: 'working',
  blocked: 'needs you',
  waiting: 'needs you',
  done: 'finished',
  gone: 'closed'
}

/** What a card says about an agent, and the tone it says it in. */
export interface AgentStatus {
  label: string
  /** An agent state, or `review`, `failed` or `stopped`. */
  tone: string
}

/**
 * What the card says about the agent a to-do was sent to, and the tone to say it in. The agent's
 * own report comes first. An agent that stopped without one is not taken at its word: the to-do
 * is left for the person to review. Null while there is nothing to say yet.
 */
export function agentStatus(todo: Todo): AgentStatus | null {
  const agent = todo.agent
  if (!agent) {
    return null
  }
  // A ticked to-do is no longer followed, so its agent's last state may be long out of date: only
  // what the agent itself said about it still holds.
  if (todo.done) {
    return agent.report?.kind === 'done' ? { label: 'reported done', tone: 'done' } : null
  }
  // Stuck holds until the agent is at work again, after the person has answered it.
  if (agent.report?.kind === 'stuck' && agent.state !== 'working') {
    return { label: 'stuck', tone: 'blocked' }
  }
  if (agent.report?.kind === 'done') {
    return { label: 'reported done', tone: 'done' }
  }
  if (!agent.state) {
    return null
  }
  if (agent.state === 'done') {
    // Idle when it got the to-do reads as done: only an agent seen at work has stopped since.
    if (!agent.started) {
      return null
    }
    // How the run ended, when Orca said: a failed or cut-short run is not one to review as done.
    if (agent.outcome === 'failure') {
      return { label: 'failed', tone: 'failed' }
    }
    if (agent.outcome === 'cancellation' || agent.outcome === 'interruption') {
      return { label: 'stopped', tone: 'stopped' }
    }
    return { label: 'review', tone: 'review' }
  }
  // Orca says `blocked` or `waiting`, as the agent puts it; either way it waits on the person.
  return { label: AGENT_STATE_LABELS[agent.state], tone: agent.state === 'waiting' ? 'blocked' : agent.state }
}

/** The tones of an agent that waits on the person: it asks, it is stuck, it failed, or it stopped without a word. */
const NEEDS_YOU_TONES = ['blocked', 'failed', 'review']

/** Whether an open to-do waits on the person because of its agent. */
export function needsYou(todo: Todo): boolean {
  if (todo.done || todo.archivedAt !== undefined) {
    return false
  }
  const status = agentStatus(todo)
  return status !== null && NEEDS_YOU_TONES.includes(status.tone)
}

const MAX_TITLE_LENGTH = 60

export const PRIORITY_LABELS: Record<Priority, string> = {
  urgent: 'Urgent',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  none: 'No priority'
}

export function priorityOf(todo: Todo): Priority {
  return todo.priority ?? 'none'
}

function isPriority(value: unknown): value is Priority {
  return typeof value === 'string' && (PRIORITIES as readonly string[]).includes(value)
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
/** A to-do's address, such as `WEB-12`. */
export const REF = /^([A-Z0-9]{1,4})-([1-9]\d{0,8})$/

function parseReport(value: unknown): AgentReport | undefined {
  if (!value || typeof value !== 'object') {
    return undefined
  }
  const { kind, text, at } = value as Record<string, unknown>
  if (!(REPORT_KINDS as readonly string[]).includes(kind as string)) {
    return undefined
  }
  return {
    kind: kind as AgentReport['kind'],
    text: typeof text === 'string' ? text : '',
    at: typeof at === 'number' ? at : 0
  }
}

function parseAgent(value: unknown): AgentLink | undefined {
  if (!value || typeof value !== 'object') {
    return undefined
  }
  const { terminalId, environmentId, title, sentAt, state, started, report, workspaceId, agent, sessionId, outcome } =
    value as Record<string, unknown>
  const word = (value: unknown) => (typeof value === 'string' && value ? value : undefined)
  if (typeof terminalId !== 'string' || !terminalId) {
    return undefined
  }
  return {
    terminalId,
    ...(typeof environmentId === 'string' && environmentId ? { environmentId } : {}),
    title: typeof title === 'string' && title ? title : 'Agent',
    sentAt: typeof sentAt === 'number' ? sentAt : 0,
    ...((AGENT_STATES as readonly string[]).includes(state as string) ? { state: state as AgentState } : {}),
    ...(started === true ? { started: true } : {}),
    ...(parseReport(report) ? { report: parseReport(report) } : {}),
    ...(word(workspaceId) ? { workspaceId: word(workspaceId) } : {}),
    ...(word(agent) ? { agent: word(agent) } : {}),
    ...(word(sessionId) ? { sessionId: word(sessionId) } : {}),
    ...((AGENT_OUTCOMES as readonly string[]).includes(outcome as string) ? { outcome: outcome as AgentOutcome } : {})
  }
}

/** A list item with nothing in it: what Enter in a list leaves when nothing is typed after it. */
const EMPTY_ITEM = /^\s*(?:[-*+]|\d+[.)])(?:\s+\[[ xX]\])?\s*$/

/** A to-do's text as stored: trimmed, without the empty list items it ended with. */
export function tidyText(text: string): string {
  const lines = text.trim().split('\n')
  while (lines.length > 1 && EMPTY_ITEM.test(lines[lines.length - 1])) {
    lines.pop()
  }
  return lines.join('\n').trimEnd()
}

/** Tags as stored: no `#`, no blanks, no repeats, in the order given. */
export function cleanTags(tags: readonly unknown[]): string[] {
  const seen = new Set<string>()
  const clean: string[] = []
  for (const tag of tags) {
    const name = typeof tag === 'string' ? tag.trim().replace(/^#+/, '').replace(/[\s,]+/g, '-') : ''
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase())
      clean.push(name)
    }
  }
  return clean
}

/** What storage holds, as a task list: anything malformed is dropped rather than trusted. */
export function parseTodos(stored: unknown): Todo[] {
  if (!Array.isArray(stored)) {
    return []
  }
  const todos: Todo[] = []
  for (const item of stored) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const raw = item as Record<string, unknown>
    if (typeof raw.id !== 'string' || typeof raw.text !== 'string') {
      continue
    }
    const tags = Array.isArray(raw.tags) ? cleanTags(raw.tags) : []
    const agent = parseAgent(raw.agent)
    todos.push({
      id: raw.id,
      ...(typeof raw.ref === 'string' && REF.test(raw.ref) ? { ref: raw.ref } : {}),
      // An "@" mention feature, since removed, wrote `[@Title](agent:...)` into to-dos: read as `@Title`.
      text: raw.text.replace(/\[@([^\]\n]+)\]\(agent:[^)\s]*\)/g, '@$1'),
      done: raw.done === true,
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
      ...(typeof raw.project === 'string' && raw.project ? { project: raw.project } : {}),
      ...(isPriority(raw.priority) && raw.priority !== 'none' ? { priority: raw.priority } : {}),
      ...(tags.length > 0 ? { tags } : {}),
      ...(typeof raw.due === 'string' && DAY.test(raw.due) ? { due: raw.due } : {}),
      ...(typeof raw.doneAt === 'number' ? { doneAt: raw.doneAt } : {}),
      ...(typeof raw.archivedAt === 'number' ? { archivedAt: raw.archivedAt } : {}),
      ...(typeof raw.list === 'string' && raw.list && raw.list !== DEFAULT_LIST ? { list: raw.list } : {}),
      ...(agent ? { agent } : {}),
      ...(raw.origin === 'agent' ? { origin: 'agent' as const } : {}),
      ...(isHue(raw.color) ? { color: raw.color } : {})
    })
  }
  return todos
}

export function listOf(todo: Todo): string {
  return todo.list ?? DEFAULT_LIST
}

/** Marks a task done or open again, keeping when it was finished. */
export function withDone(todo: Todo, done: boolean, now: number): Todo {
  const { doneAt: _doneAt, ...rest } = todo
  return done ? { ...rest, done: true, doneAt: now } : { ...rest, done: false }
}

// --- days ----------------------------------------------------------------------------------

/** The local day of a moment, as `YYYY-MM-DD`. */
export function dayOf(time: number): string {
  const date = new Date(time)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Whole days from `from` to `to` (both `YYYY-MM-DD`); negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  const at = (day: string) => {
    const [year, month, date] = day.split('-').map(Number)
    return Date.UTC(year, month - 1, date)
  }
  return Math.round((at(to) - at(from)) / 86_400_000)
}

export type DueStatus = 'overdue' | 'today' | 'soon' | 'later'

/** How pressing a due day is, seen from `today`. `soon` is within a week. */
export function dueStatus(due: string, today: string): DueStatus {
  const days = daysBetween(today, due)
  return days < 0 ? 'overdue' : days === 0 ? 'today' : days <= 7 ? 'soon' : 'later'
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** A due day as people say it: "Today", "Tomorrow", "Fri", "Mar 3", "2d overdue". */
export function dueLabel(due: string, today: string): string {
  const days = daysBetween(today, due)
  if (days < 0) {
    return `${-days}d overdue`
  }
  if (days === 0) {
    return 'Today'
  }
  if (days === 1) {
    return 'Tomorrow'
  }
  const [year, month, date] = due.split('-').map(Number)
  if (days <= 6) {
    return WEEKDAYS[new Date(year, month - 1, date).getDay()]
  }
  const sameYear = due.slice(0, 4) === today.slice(0, 4)
  return `${MONTHS[month - 1]} ${date}${sameYear ? '' : `, ${year}`}`
}

// --- task boxes ----------------------------------------------------------------------------

/** How many of a task's `- [ ]` boxes are ticked. Boxes inside a code block do not count. */
export function taskProgress(text: string): { done: number; total: number } {
  let done = 0
  let total = 0
  let fenced = false
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced
      continue
    }
    const box = fenced ? null : /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]/.exec(line)
    if (box) {
      total++
      if (box[1] !== ' ') {
        done++
      }
    }
  }
  return { done, total }
}

/** Every tag in use, sorted. */
export function tagsOf(todos: readonly Todo[]): string[] {
  const names = new Map<string, string>()
  for (const todo of todos) {
    for (const tag of todo.tags ?? []) {
      if (!names.has(tag.toLowerCase())) {
        names.set(tag.toLowerCase(), tag)
      }
    }
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b))
}

/** Most pressing first, then oldest first. */
export function sortByPriority(todos: readonly Todo[]): Todo[] {
  const rank = (todo: Todo) => PRIORITIES.indexOf(priorityOf(todo))
  return [...todos].sort((a, b) => rank(a) - rank(b) || a.createdAt - b.createdAt)
}

/** The names tasks are tagged with, sorted. */
export function projectsOf(todos: readonly Todo[]): string[] {
  const names = new Set<string>()
  for (const todo of todos) {
    if (todo.project) {
      names.add(todo.project)
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b))
}

/** A one-line plain name for a task: its first line of text, without Markdown markers. */
export function titleOf(todo: Todo): string {
  const firstLine =
    todo.text
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? ''
  const plain = firstLine
    .replace(/^(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+|>\s+)/, '')
    .replace(/[*_`~]/g, '')
    .trim()
  return plain.length > MAX_TITLE_LENGTH ? `${plain.slice(0, MAX_TITLE_LENGTH - 3)}...` : plain
}

export interface StatusBarState {
  visible: boolean
  text: string
  tone: 'neutral' | 'warning' | 'danger'
  tooltip: string
}

/** What the status bar item shows. Hidden when nothing is open. Archived tasks never count. */
export function statusBarOf(todos: readonly Todo[], today?: string): StatusBarState {
  const open = todos.filter((todo) => !todo.done && todo.archivedAt === undefined)
  const urgent = open.filter((todo) => priorityOf(todo) === 'urgent').length
  const overdue = today ? open.filter((todo) => todo.due && todo.due < today).length : 0
  const waiting = open.filter(needsYou)
  if (open.length === 0) {
    return { visible: false, text: '', tone: 'neutral', tooltip: 'No open to-dos' }
  }
  const parts = [`${open.length} ${open.length === 1 ? 'to-do' : 'to-dos'}`]
  if (waiting.length > 0) {
    parts.push(`${waiting.length} ${waiting.length === 1 ? 'needs' : 'need'} you`)
  }
  if (urgent > 0) {
    parts.push(`${urgent} urgent`)
  }
  if (overdue > 0) {
    parts.push(`${overdue} overdue`)
  }
  return {
    visible: true,
    text: parts.join(', '),
    tone: urgent > 0 || overdue > 0 ? 'danger' : waiting.length > 0 ? 'warning' : 'neutral',
    // An agent waiting on the person comes before anything else.
    tooltip: waiting.length > 0 ? `Needs you: ${titleOf(sortByPriority(waiting)[0])}` : `Next: ${titleOf(sortByPriority(open)[0])}`
  }
}

const SUMMARY_LIMIT = 10

/** The open tasks as plain text, most pressing first, for the palette command. */
export function summaryOf(todos: readonly Todo[]): string {
  const open = sortByPriority(todos.filter((todo) => !todo.done && todo.archivedAt === undefined))
  if (open.length === 0) {
    return 'No open to-dos.'
  }
  const lines = open.slice(0, SUMMARY_LIMIT).map((todo) => {
    const priority = priorityOf(todo)
    const flag = priority === 'none' ? '' : `[${PRIORITY_LABELS[priority]}] `
    const project = todo.project ? ` (${todo.project})` : ''
    return `- ${flag}${titleOf(todo)}${project}`
  })
  if (open.length > SUMMARY_LIMIT) {
    lines.push(`...and ${open.length - SUMMARY_LIMIT} more`)
  }
  return lines.join('\n')
}
