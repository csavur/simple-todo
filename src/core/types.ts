// The data model, shared by the panel and the worker.
import type { Hue } from './palette.ts'

/** Most pressing first. `none` is a task without a flag. */
export const PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'] as const
export type Priority = (typeof PRIORITIES)[number]

/** What an agent a task was sent to is doing. `gone` means its terminal no longer exists. */
export const AGENT_STATES = ['working', 'blocked', 'waiting', 'done', 'gone'] as const
export type AgentState = (typeof AGENT_STATES)[number]

/** How Orca says an agent's run ended, when it knows. */
export const AGENT_OUTCOMES = ['success', 'failure', 'cancellation', 'superseded', 'interruption', 'unconfirmed'] as const
export type AgentOutcome = (typeof AGENT_OUTCOMES)[number]

/** What an agent said about a task it was sent: finished, or stuck until the person helps. */
export const REPORT_KINDS = ['done', 'stuck'] as const
export type ReportKind = (typeof REPORT_KINDS)[number]

export interface AgentReport {
  kind: ReportKind
  /** The agent's one line: what it did, or what it needs. */
  text: string
  at: number
}

/** The agent a task was sent to, so its progress can be shown on the task. */
export interface AgentLink {
  terminalId: string
  /** The paired Orca server that owns the terminal; absent for this Orca. */
  environmentId?: string
  /** What to call the agent: its terminal's title, or its kind for a new one. */
  title: string
  sentAt: number
  /** Unknown until the worker has looked. */
  state?: AgentState
  /** Whether the agent has been seen working since the task was sent. An agent that was idle
   *  when it got the task reads as `done` at first, which must not count as finishing it. */
  started?: boolean
  /** The agent's latest report on the task, through the inbox file. */
  report?: AgentReport
  /** The workspace it runs in, as `projects.list` names it, when known: to go back to it. */
  workspaceId?: string
  /** The agent's kind, such as `claude`, when known: to resume its session. */
  agent?: string
  /** The agent's session, once Orca has named it: to resume it after its terminal closed. */
  sessionId?: string
  /** How its last run ended, while it is stopped and Orca said. */
  outcome?: AgentOutcome
}

export interface Todo {
  id: string
  /** A short address such as `WEB-12`, given once and kept: its project's prefix and a number. */
  ref?: string
  /** Markdown. */
  text: string
  done: boolean
  createdAt: number
  /** The project this task is tagged with: an Orca project's name, or any name typed by hand. */
  project?: string
  /** Absent means `none`. */
  priority?: Priority
  /** Free labels, without the `#`. */
  tags?: string[]
  /** The day it is due, as `YYYY-MM-DD` in local time. */
  due?: string
  /** When it was marked done. */
  doneAt?: number
  /** When it was archived: out of the lists, still searchable under "Archived". */
  archivedAt?: number
  /**
   * When it was last changed, as the vault sync first saw it (within a sync of the change): which
   * of two machines' versions is newer, when both changed it before seeing the other's.
   */
  editedAt?: number
  /** The list it belongs to; absent means the first list (`DEFAULT_LIST`). */
  list?: string
  agent?: AgentLink
  /** Set on a task an agent added through the inbox file. */
  origin?: 'agent'
  /** The card's tint, picked by the person; absent is the panel's own card color. */
  color?: Hue
}

/** The id of the list every installation starts with. */
export const DEFAULT_LIST = 'default'

/** The storage keys both sides read. */
export const TODOS_KEY = 'todos'
export const PREFS_KEY = 'prefs'
