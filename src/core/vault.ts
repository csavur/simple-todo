// Keeping the to-dos in step with a folder of Markdown notes, such as a folder in an Obsidian
// vault that Obsidian Sync carries to other machines. Each list is one note:
//
//   ---
//   simple-todo-list: work
//   ---
//   - [ ] Fix the login redirect %%WEB-12 id:mhx1-k3x9a created:1763550000000 color:violet%% #bug #project/web ⏫ 📅 2026-11-20
//     Notes under the to-do, indented.
//
//   ## Done
//
//   - [x] Ship it %%WEB-9 id:mhx2-b7d1q created:1763540000000 done:1763551000000%% ✅ 2026-11-19
//
//   ## Archived
//   ...
//
// A line reads as Obsidian's Tasks plugin writes one: the to-do's text, its #tags (the project as
// `#project/name`), its priority (🔺 ⏫ 🔼 🔽) and its due and done days (📅 ✅), so it looks at
// home in Obsidian and the Tasks plugin can query it. The `%%…%%` part is an Obsidian comment,
// hidden when reading, that keeps what the line does not show: the to-do's address (which never
// changes, on any machine), its id, its exact times and its card color. It comes right after the
// text, because the Tasks plugin reads its fields from the end of the line and stops at anything
// else. A line typed without one is a new to-do; the plugin's own markers (`!high @web due:…`)
// are read too, as is the hidden part at the end of a line, where it was first written. What a
// note cannot hold (the agent a to-do was sent to, and what it reported) stays with the plugin's
// copy, on its own machine.
//
// Both sides can change between two syncs. What was in step at the last sync (the base) says
// which side changed each to-do and each list: a change on one side is taken to the other, and
// when both changed, the plugin's side wins. Only notes that carry `simple-todo-list` in their
// frontmatter are ever read, written or removed. Everything here is pure; the worker does the disk.
import { parseQuickLine, type ListName } from './transfer.ts'
import { isHue, type Hue } from './palette.ts'
import { dayOf, listOf, priorityOf, REF } from './todos.ts'
import { DEFAULT_LIST, type Priority, type Todo } from './types.ts'

/** The frontmatter key that marks a note as a list, and holds the list's id. */
export const LIST_KEY = 'simple-todo-list'

/** A Markdown note in the folder: its file name (`Work.md`) and text. */
export interface VaultFile {
  name: string
  text: string
}

/** What was in step at the last sync. */
export interface VaultBase {
  /** The folder it was in step with; a different folder starts afresh. */
  folder: string
  /** Each to-do as it was in the plugin, and as it was written in its note. */
  todos: Record<string, { todo: string; item: string }>
  /** Each list's title, the note it was written to, and what was written. */
  lists: Record<string, { title: string; file: string; text: string }>
}

export interface VaultSyncInput {
  folder: string
  todos: readonly Todo[]
  lists: readonly ListName[]
  /** Every Markdown note directly in the folder. */
  files: readonly VaultFile[]
  base: VaultBase | null
  newId: () => string
  now: number
  today: string
}

export interface VaultSyncResult {
  todos: Todo[]
  lists: ListName[]
  /** Notes to write, by name. */
  writes: VaultFile[]
  /** Notes to remove, by name. Only ever ones this sync wrote. */
  deletes: string[]
  base: VaultBase
  notes: string[]
  /** Lists removed in the vault whose to-dos were moved to the first list, with how many. */
  moved: { title: string; count: number }[]
}

// --- reading a note --------------------------------------------------------------------------

interface Meta {
  id?: string
  ref?: string
  color?: Hue
  created?: number
  done?: number
  archived?: number
  edited?: number
  from?: string
}

export interface VaultItem {
  meta: Meta
  checked: boolean
  /** Under an "Archived" heading. */
  archived: boolean
  /** The first line after the box, without the comment. */
  first: string
  /** The indented lines under it, unindented. */
  body: string
  /** The item as written, to tell whether it changed. */
  block: string
}

export interface ParsedNote {
  /** The list id from the frontmatter; null for a note that is not a list. */
  listId: string | null
  /** Frontmatter lines other than the list key, kept as they are. */
  frontmatter: string[]
  /** Anything before the first to-do, kept as it is. */
  preamble: string
  items: VaultItem[]
}

const ITEM = /^[-*+]\s+(?:\[([ xX])\](?:\s+|$))?(.*)$/
const HEADING = /^#{1,6}\s+(.*?)\s*#*\s*$/
/** The hidden part, wherever it is in the line: after the text, or at its end as first written. */
const META = /\s*%%((?:\s*[^\s%]+)*)\s*%%/

function parseMeta(text: string): Meta {
  const meta: Meta = {}
  for (const token of text.trim().split(/\s+/)) {
    // The address comes first, bare, so a reader sees it.
    if (REF.test(token)) {
      meta.ref = token
      continue
    }
    const [key, ...rest] = token.split(':')
    const value = rest.join(':')
    if (!value) {
      continue
    }
    if (key === 'id' || key === 'from') {
      meta[key] = value
    } else if (key === 'ref' && REF.test(value)) {
      meta.ref = value
    } else if (key === 'color' && isHue(value)) {
      meta.color = value
    } else if (key === 'created' || key === 'done' || key === 'archived' || key === 'edited') {
      const time = Number(value)
      if (Number.isFinite(time)) {
        meta[key] = time
      }
    }
  }
  return meta
}

/**
 * The line's hidden parts, and its text without them. A `%%…%%` that names no to-do is the
 * person's own comment, and part of the text. More than one that names a to-do (left by older
 * versions, or by two machines) are all taken out, so they cannot pile up: the first gives the
 * to-do, a later one adds what it lacks, such as its address, and the earliest of their times
 * is kept, as the copies were made after the to-do was; of its edit times, the latest. A stray `%%` before the
 * hidden part does not hide it: each `%%` is tried as an opening, not only the first.
 */
function hiddenParts(head: string): { meta: Meta; text: string } {
  const pattern = new RegExp(META.source, 'g')
  let meta: Meta | null = null
  let text = ''
  let from = 0
  let found: RegExpExecArray | null
  while ((found = pattern.exec(head))) {
    const part = parseMeta(found[1])
    if (!part.id && !part.ref) {
      // Not a hidden part: its closing `%%` may open one.
      pattern.lastIndex = found.index + found[0].indexOf('%%') + 2
      continue
    }
    const earliest = (key: 'created' | 'done' | 'archived') =>
      meta?.[key] !== undefined && part[key] !== undefined ? Math.min(meta[key], part[key]) : (meta?.[key] ?? part[key])
    const edited = meta?.edited !== undefined && part.edited !== undefined ? Math.max(meta.edited, part.edited) : (meta?.edited ?? part.edited)
    meta = { ...part, ...meta, created: earliest('created'), done: earliest('done'), archived: earliest('archived'), edited }
    for (const key of ['created', 'done', 'archived', 'edited'] as const) {
      if (meta[key] === undefined) {
        delete meta[key]
      }
    }
    text += `${head.slice(from, found.index)} `
    from = found.index + found[0].length
  }
  return { meta: meta ?? {}, text: text + head.slice(from) }
}

function tidyBlock(lines: readonly string[]): string {
  const tidy = lines.map((line) => line.trimEnd())
  while (tidy.length > 0 && tidy[tidy.length - 1] === '') {
    tidy.pop()
  }
  return tidy.join('\n')
}

export function parseNote(source: string): ParsedNote {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  let listId: string | null = null
  const frontmatter: string[] = []
  let index = 0
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, i) => i > 0 && line.trim() === '---')
    if (end > 0) {
      for (const line of lines.slice(1, end)) {
        const key = new RegExp(`^${LIST_KEY}:\\s*["']?([^"'\\s]+)["']?\\s*$`).exec(line)
        if (key) {
          listId = key[1]
        } else {
          frontmatter.push(line)
        }
      }
      index = end + 1
    }
  }

  const preamble: string[] = []
  const items: VaultItem[] = []
  let archived = false
  let started = false
  let current: { head: string; raw: string[]; body: string[]; checked: boolean } | null = null

  const close = () => {
    if (!current) {
      return
    }
    const { meta, text } = hiddenParts(current.head)
    const first = text.replace(/\s+/g, ' ').trim()
    const body = tidyBlock(current.body).replace(/^\n+/, '')
    if (first || body) {
      items.push({
        meta,
        checked: current.checked,
        archived,
        first,
        body,
        block: tidyBlock(current.raw)
      })
    }
    current = null
  }

  for (const line of lines.slice(index)) {
    const item = ITEM.exec(line)
    const heading = HEADING.exec(line)
    if (item) {
      close()
      started = true
      current = { head: item[2], raw: [line], body: [], checked: item[1] !== undefined && item[1] !== ' ' }
    } else if (current && (/^\s/.test(line) || line === '')) {
      // Indented under a to-do, or a blank line inside one: part of it.
      current.raw.push(line)
      current.body.push(line.replace(/^(\t| {1,2})/, ''))
    } else if (heading && (started || /^(done|archived)$/i.test(heading[1]))) {
      close()
      started = true
      archived = /^archived$/i.test(heading[1])
    } else if (!started) {
      preamble.push(line)
    } else if (line.trim()) {
      // A plain line among the to-dos, as typed on a phone: a to-do of its own.
      close()
      current = { head: line.trim(), raw: [line], body: [], checked: false }
    }
  }
  close()
  return { listId, frontmatter, preamble: tidyBlock(preamble).replace(/^\n+/, ''), items }
}

// --- writing a note --------------------------------------------------------------------------

function indent(text: string): string {
  return text
    .split('\n')
    .map((line) => (line ? `  ${line}` : ''))
    .join('\n')
}

/** The Tasks plugin's priority signs, as they map to the plugin's priorities. */
const PRIORITY_SIGNS: Record<Exclude<Priority, 'none'>, string> = { urgent: '🔺', high: '⏫', medium: '🔼', low: '🔽' }
const SIGN_PRIORITIES: Record<string, Priority> = { '🔺': 'urgent', '⏫': 'high', '🔼': 'medium', '🔽': 'low', '⏬': 'low' }

/** A project as an Obsidian tag: `#project/web-app`. A tag holds no spaces or punctuation but `-`, `_` and `/`. */
export function projectTag(project: string): string {
  return `#project/${project.trim().replace(/[^\p{L}\p{N}_/-]+/gu, '-')}`
}

/** What the line shows after the text, in the order the Tasks plugin writes it. */
function fieldsOf(todo: Todo, doneDay?: string): string[] {
  const priority = priorityOf(todo)
  return [
    ...(todo.tags ?? []).map((tag) => `#${tag}`),
    todo.project ? projectTag(todo.project) : '',
    priority === 'none' ? '' : PRIORITY_SIGNS[priority],
    todo.due ? `📅 ${todo.due}` : '',
    todo.done && todo.doneAt !== undefined ? `✅ ${doneDay ?? dayOf(todo.doneAt)}` : ''
  ].filter(Boolean)
}

/** Every day a moment falls on somewhere in the world, from UTC-12 to UTC+14. */
function daysAround(time: number): string[] {
  const utcDay = (at: number) => new Date(at).toISOString().slice(0, 10)
  const days = [utcDay(time - 12 * 3_600_000)]
  for (let at = time - 12 * 3_600_000; at <= time + 14 * 3_600_000; at += 3_600_000) {
    if (days[days.length - 1] !== utcDay(at)) {
      days.push(utcDay(at))
    }
  }
  return days
}

/**
 * The ✅ day each done to-do shows in a note, where it is a day the to-do was finished on in some
 * time zone. Machines in different zones show the same moment as different days; keeping the day
 * already written stops each one from rewriting the note back to its own day on every sync.
 */
export function doneDaysOf(previous: ParsedNote | null, todos: readonly Todo[]): Map<string, string> {
  const shown = new Map<string, string>()
  const doneAt = new Map(todos.filter((todo) => todo.done && todo.doneAt !== undefined).map((todo) => [todo.id, todo.doneAt as number]))
  for (const item of previous?.items ?? []) {
    const at = item.meta.id ? doneAt.get(item.meta.id) : undefined
    const day = parseLine(item.first, dayOf(Date.now())).doneDay
    if (at !== undefined && day && daysAround(at).includes(day)) {
      shown.set(item.meta.id as string, day)
    }
  }
  return shown
}

/** One to-do as a list item: its first line, the hidden part and its fields, the rest indented under it. */
export function renderItem(todo: Todo, doneDay?: string): string {
  const [first, ...rest] = todo.text.split('\n')
  const meta = [
    todo.ref ?? '',
    `id:${todo.id}`,
    `created:${todo.createdAt}`,
    todo.doneAt !== undefined ? `done:${todo.doneAt}` : '',
    todo.archivedAt !== undefined ? `archived:${todo.archivedAt}` : '',
    todo.editedAt !== undefined ? `edited:${todo.editedAt}` : '',
    todo.origin === 'agent' ? 'from:agent' : '',
    todo.color ? `color:${todo.color}` : ''
  ].filter(Boolean)
  const head = [`- [${todo.done ? 'x' : ' '}]`, first.trim(), `%%${meta.join(' ')}%%`, ...fieldsOf(todo, doneDay)]
    .filter(Boolean)
    .join(' ')
  // Only blank lines go: the body's own indentation (a nested list) is part of it.
  const body = rest.join('\n').replace(/^(\s*\n)+/, '').trimEnd()
  return tidyBlock((body ? `${head}\n${indent(body)}` : head).split('\n'))
}

/** A list's note: the frontmatter and preamble it had, then open, done and archived to-dos. */
export function renderNote(listId: string, todos: readonly Todo[], previous: ParsedNote | null): string {
  const shown = doneDaysOf(previous, todos)
  const blocks = (pick: (todo: Todo) => boolean) => todos.filter(pick).map((todo) => renderItem(todo, shown.get(todo.id)))
  const open = blocks((todo) => todo.archivedAt === undefined && !todo.done)
  const done = blocks((todo) => todo.archivedAt === undefined && todo.done)
  const archived = blocks((todo) => todo.archivedAt !== undefined)
  const parts = [['---', `${LIST_KEY}: ${listId}`, ...(previous?.frontmatter ?? []), '---'].join('\n')]
  if (previous?.preamble) {
    parts.push(previous.preamble)
  }
  if (open.length > 0) {
    parts.push(open.join('\n'))
  }
  if (done.length > 0) {
    parts.push('## Done', done.join('\n'))
  }
  if (archived.length > 0) {
    parts.push('## Archived', archived.join('\n'))
  }
  return `${parts.join('\n\n')}\n`
}

// --- syncing ---------------------------------------------------------------------------------

/** The fields that travel between machines, in a fixed order. The agent link stays on its machine. */
function canon(todo: Todo): string {
  return JSON.stringify([
    todo.id,
    todo.text,
    todo.done,
    todo.createdAt,
    todo.project ?? null,
    todo.priority ?? null,
    todo.tags ?? null,
    todo.due ?? null,
    todo.doneAt ?? null,
    todo.archivedAt ?? null,
    listOf(todo),
    todo.origin ?? null,
    todo.ref ?? null,
    todo.color ?? null,
    // Only when set: a to-do from before edit times reads as unchanged.
    ...(todo.editedAt !== undefined ? [todo.editedAt] : [])
  ])
}

function itemKey(list: string, archived: boolean, block: string): string {
  return `${list}\n${archived ? 'archived' : ''}\n${block}`
}

const UNSAFE_NAME = /[\\/:*?"<>|#^[\]]/g

/** A list title as a file name stem that every system and Obsidian's links accept. */
export function safeName(title: string): string {
  return title.replace(UNSAFE_NAME, '-').replace(/^[\s.]+|[\s.]+$/g, '') || 'List'
}

function stemOf(name: string): string {
  return name.replace(/\.md$/i, '')
}

function sameText(a: string, b: string): boolean {
  return a.replace(/\r\n?/g, '\n') === b.replace(/\r\n?/g, '\n')
}

const DAY = '(\\d{4}-\\d{2}-\\d{2})'

/** A day as a moment: its noon, local time, so it reads back as the same day anywhere near. */
function noonOf(day: string): number {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year, month - 1, date, 12).getTime()
}

/**
 * What a line shows: the Tasks plugin's fields (priority signs, 📅 due and ✅ done days, a
 * `#project/…` tag) wherever they are, then the plugin's own markers and #tags, as typed.
 */
export function parseLine(line: string, today: string): ReturnType<typeof parseQuickLine> & { doneDay?: string; createdDay?: string } {
  let rest = ` ${line} `
  let priority: Priority | undefined
  let due: string | undefined
  let doneDay: string | undefined
  let createdDay: string | undefined
  let project: string | undefined
  const take = (pattern: RegExp, keep: (value: string) => void) => {
    rest = rest.replace(pattern, (_, value: string) => {
      keep(value)
      return ' '
    })
  }
  take(/\s(🔺|⏫|🔼|🔽|⏬)\uFE0F?(?=\s)/gu, (sign) => (priority ??= SIGN_PRIORITIES[sign]))
  take(new RegExp(`\\s(?:📅|📆|🗓)\\uFE0F?\\s*${DAY}(?=\\s)`, 'gu'), (day) => (due ??= day))
  take(new RegExp(`\\s✅\\uFE0F?\\s*${DAY}(?=\\s)`, 'gu'), (day) => (doneDay ??= day))
  take(new RegExp(`\\s➕\\uFE0F?\\s*${DAY}(?=\\s)`, 'gu'), (day) => (createdDay ??= day))
  take(/\s#project\/([^\s#]+)(?=\s)/giu, (name) => (project ??= name))
  const typed = parseQuickLine(rest.replace(/\s+/g, ' ').trim(), today)
  return {
    ...typed,
    ...((priority ?? typed.priority) ? { priority: priority ?? typed.priority } : {}),
    ...((due ?? typed.due) ? { due: due ?? typed.due } : {}),
    ...((project ?? typed.project) ? { project: project ?? typed.project } : {}),
    ...(doneDay ? { doneDay } : {}),
    ...(createdDay ? { createdDay } : {})
  }
}

/** A to-do as a note's item says it is, keeping what the note cannot hold from the plugin's copy. */
function fromItem(item: VaultItem, id: string, list: string, previous: Todo | undefined, now: number, today: string): Todo | null {
  // Every field a note does not hold is kept as the plugin has it: the agent and its report now,
  // and whatever is added later. The rest is the note's to say.
  const {
    id: _id,
    text: _text,
    done: _done,
    createdAt: _createdAt,
    project: _project,
    priority: _priority,
    tags: _tags,
    due: _due,
    doneAt: _doneAt,
    archivedAt: _archivedAt,
    editedAt: _editedAt,
    list: _list,
    origin: _origin,
    ref: _ref,
    color: _color,
    ...kept
  } = previous ?? ({} as Partial<Todo>)
  const fields = parseLine(item.first, today)
  const text = [fields.text, item.body].filter(Boolean).join('\n')
  if (!text) {
    return null
  }
  // `#project/My-App` (or `@My-App`) is how "My App" is written: still the same project.
  const project =
    previous?.project &&
    (fields.project === projectTag(previous.project).slice('#project/'.length) || fields.project === previous.project.replace(/\s+/g, '-'))
      ? previous.project
      : fields.project
  // The exact time when the hidden part has it; else the day a line typed in Obsidian names.
  const doneAt = item.checked ? (item.meta.done ?? previous?.doneAt ?? (fields.doneDay ? noonOf(fields.doneDay) : now)) : undefined
  const archivedAt = item.archived ? (item.meta.archived ?? previous?.archivedAt ?? now) : undefined
  // The address is the note's, as another machine gave it; else the plugin's: it never changes.
  const ref = item.meta.ref ?? previous?.ref
  return {
    ...kept,
    id,
    ...(ref ? { ref } : {}),
    text,
    done: item.checked,
    createdAt: item.meta.created ?? previous?.createdAt ?? (fields.createdDay ? noonOf(fields.createdDay) : now),
    ...(project ? { project } : {}),
    ...(fields.priority ? { priority: fields.priority } : {}),
    ...(fields.tags ? { tags: fields.tags } : {}),
    ...(fields.due ? { due: fields.due } : {}),
    ...(doneAt !== undefined ? { doneAt } : {}),
    ...(archivedAt !== undefined ? { archivedAt } : {}),
    ...(item.meta.edited !== undefined ? { editedAt: item.meta.edited } : {}),
    ...(list !== DEFAULT_LIST ? { list } : {}),
    ...(item.meta.from === 'agent' || previous?.origin === 'agent' ? { origin: 'agent' as const } : {}),
    ...(item.meta.color ? { color: item.meta.color } : {})
  }
}

export function emptyBase(folder: string): VaultBase {
  return { folder, todos: {}, lists: {} }
}

/** What storage holds, as a base: anything malformed is no base at all. */
export function parseBase(stored: unknown): VaultBase | null {
  const raw = stored && typeof stored === 'object' ? (stored as Partial<VaultBase>) : null
  if (!raw || typeof raw.folder !== 'string' || !raw.todos || typeof raw.todos !== 'object' || !raw.lists || typeof raw.lists !== 'object') {
    return null
  }
  return raw as VaultBase
}

/** The ids of a note's to-dos, in the order they are written. */
function idsIn(note: ParsedNote): string[] {
  return note.items.flatMap((item) => (item.meta.id ? [item.meta.id] : []))
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  const common = new Set(a.filter((id) => b.includes(id)))
  const x = a.filter((id) => common.has(id))
  const y = b.filter((id) => common.has(id))
  return x.every((id, index) => id === y[index])
}

/**
 * Puts each list's to-dos in the order its note has them, when the order was changed there and
 * not here. Otherwise machines that keep a list in different orders (one was reordered by
 * dragging) would each write the note in their own order, in turn, for ever.
 */
function followNoteOrder(
  todos: Todo[],
  before: readonly Todo[],
  noteOf: ReadonlyMap<string, { note: ParsedNote }>,
  base: VaultBase,
  synced: ReadonlySet<string>
): void {
  for (const [list, { note }] of noteOf) {
    if (!synced.has(list)) {
      continue
    }
    const there = idsIn(note)
    const was = base.lists[list] ? idsIn(parseNote(base.lists[list].text)) : null
    // In the note's order of sections: open, then done, then archived.
    const section = (todo: Todo) => (todo.archivedAt !== undefined ? 2 : todo.done ? 1 : 0)
    const here = before
      .filter((todo) => listOf(todo) === list)
      .map((todo, index) => ({ todo, index }))
      .sort((a, b) => section(a.todo) - section(b.todo) || a.index - b.index)
      .map(({ todo }) => todo.id)
    // Changed here since the last sync: this machine's order goes into the note.
    if (was && !sameOrder(here, was)) {
      continue
    }
    if (was && sameOrder(there, was)) {
      continue
    }
    const rank = new Map(there.map((id, index) => [id, index]))
    const slots: number[] = []
    const own: Todo[] = []
    todos.forEach((todo, index) => {
      if (listOf(todo) === list) {
        slots.push(index)
        own.push(todo)
      }
    })
    // A to-do the note does not have yet stays just after the one it followed.
    let last = -1
    const keyed = own.map((todo, index) => {
      last = rank.get(todo.id) ?? last + 1e-6
      return { todo, key: last, index }
    })
    keyed.sort((a, b) => a.key - b.key || a.index - b.index)
    slots.forEach((slot, index) => {
      todos[slot] = keyed[index].todo
    })
  }
}

export function syncVault(input: VaultSyncInput): VaultSyncResult {
  const { folder, now, today } = input
  const base = input.base && input.base.folder === folder ? input.base : emptyBase(folder)
  const notes: string[] = []

  // The notes that are lists, one per list id.
  const noteOf = new Map<string, { file: VaultFile; note: ParsedNote }>()
  for (const file of [...input.files].sort((a, b) => a.name.localeCompare(b.name))) {
    const note = parseNote(file.text)
    if (!note.listId) {
      continue
    }
    if (noteOf.has(note.listId)) {
      notes.push(`${file.name} is a second note for list ${note.listId}; it is left alone`)
      continue
    }
    noteOf.set(note.listId, { file, note })
  }

  // Lists were written before and none is there now: the folder is likely not what it was
  // (a vault not mounted, a sync half done). Do nothing rather than take that as deleting them all.
  if (noteOf.size === 0 && Object.keys(base.lists).length > 0) {
    return {
      todos: [...input.todos],
      lists: [...input.lists],
      writes: [],
      deletes: [],
      base,
      notes: [...notes, `no list notes in ${folder}, where there were some: not syncing`],
      moved: []
    }
  }

  // --- lists
  const lists: ListName[] = []
  const gone = new Set<string>()
  const deletes: string[] = []
  for (const list of input.lists) {
    const was = base.lists[list.id]
    const found = noteOf.get(list.id)
    if (found) {
      const fileTitle = stemOf(found.file.name)
      // Renamed in the vault, or met for the first time: the note's name is the title.
      const renamedThere = was ? list.title === was.title && found.file.name !== was.file : list.title !== fileTitle
      lists.push(renamedThere ? { id: list.id, title: fileTitle } : list)
    } else if (was && list.title === was.title && list.id !== DEFAULT_LIST) {
      gone.add(list.id)
      notes.push(`list "${list.title}" was removed from the vault`)
    } else {
      lists.push(list)
    }
  }
  const known = new Set(input.lists.map((list) => list.id))
  for (const [id, { file }] of noteOf) {
    if (known.has(id)) {
      continue
    }
    const was = base.lists[id]
    if (was && sameText(file.text, was.text)) {
      // Removed in the plugin, and nobody changed the note since: remove the note too.
      deletes.push(file.name)
      noteOf.delete(id)
    } else {
      lists.push({ id, title: stemOf(file.name) })
    }
  }
  const synced = new Set(lists.map((list) => list.id))

  // --- to-dos
  const inNotes = new Map<string, { item: VaultItem; list: string }>()
  const typed: { item: VaultItem; list: string }[] = []
  for (const [list, { note }] of noteOf) {
    if (!synced.has(list)) {
      continue
    }
    for (const item of note.items) {
      if (!item.meta.id) {
        typed.push({ item, list })
      } else {
        // Two lines for one to-do (a sync service kept both machines' versions): the newer one.
        const other = inNotes.get(item.meta.id)
        if (!other || (item.meta.edited ?? 0) > (other.item.meta.edited ?? 0)) {
          inNotes.set(item.meta.id, { item, list })
        }
      }
    }
  }

  // A list's note deleted in the vault takes the list away, but not its to-dos: they go to the
  // first list, where the next sync writes them. A note can go by accident, or in a sync.
  const goneTitles = new Map(input.lists.filter((list) => gone.has(list.id)).map((list) => [list.id, list.title]))
  const movedCount = new Map<string, number>()
  const todos: Todo[] = []
  const have = new Set<string>()
  for (const kept of input.todos) {
    let todo = kept
    if (gone.has(listOf(kept))) {
      const { list: _list, ...rest } = kept
      todo = rest
      movedCount.set(listOf(kept), (movedCount.get(listOf(kept)) ?? 0) + 1)
    }
    const list = listOf(todo)
    have.add(todo.id)
    const was = base.todos[todo.id]
    const found = inNotes.get(todo.id)
    const changedHere = !was || canon(todo) !== was.todo
    // Changed here since the last sync: stamped now, so an older version from elsewhere loses to it.
    const mine = changedHere && was ? { ...todo, editedAt: now } : todo
    if (!synced.has(list)) {
      todos.push(todo)
    } else if (!found) {
      // Not in any note: removed there, unless it changed here since (or is new here).
      if (changedHere) {
        todos.push(mine)
      }
    } else {
      const changedThere = !was || itemKey(found.list, found.item.archived, found.item.block) !== was.item
      const theirs = found.item.meta.edited ?? 0
      const ours = todo.editedAt ?? 0
      if (changedThere && !changedHere) {
        if (theirs < ours) {
          // An older version than this machine's (a sync service put back an earlier copy): kept, and written again.
          notes.push(`"${todo.text.split('\n')[0]}" came back older from the vault; kept the newer version`)
          todos.push(todo)
        } else {
          const next = fromItem(found.item, todo.id, found.list, todo, now, today)
          if (next) {
            // Changed by hand in the note, with its edit time left as it was: stamped now.
            todos.push(theirs === ours && canon(next) !== canon(todo) ? { ...next, editedAt: now } : next)
          }
        }
      } else if (changedThere && !was && theirs > ours) {
        // Nothing in step yet (a new folder, a machine joining): the newer version.
        todos.push(fromItem(found.item, todo.id, found.list, todo, now, today) ?? todo)
      } else {
        if (changedThere && was) {
          notes.push(`"${todo.text.split('\n')[0]}" changed in both places; kept the newer, this machine's`)
        }
        todos.push(mine)
      }
    }
  }
  for (const [id, { item, list }] of inNotes) {
    if (have.has(id)) {
      continue
    }
    const was = base.todos[id]
    // In the base and unchanged in the note: removed in the plugin.
    if (was && itemKey(list, item.archived, item.block) === was.item) {
      continue
    }
    const todo = fromItem(item, id, list, undefined, now, today)
    if (todo) {
      todos.push(todo)
    }
  }
  typed.forEach(({ item, list }, index) => {
    const todo = fromItem(item, input.newId(), list, undefined, now + index, today)
    if (todo) {
      todos.push(todo)
    }
  })
  followNoteOrder(todos, input.todos, noteOf, base, synced)

  // --- the notes, as they now should be
  const writes: VaultFile[] = []
  const next: VaultBase = { folder, todos: {}, lists: {} }
  const taken = new Set(input.files.map((file) => file.name.toLowerCase()))
  for (const list of lists) {
    const found = noteOf.get(list.id)
    const was = base.lists[list.id]
    let name: string
    if (found && ((was && list.title === was.title) || [list.title, safeName(list.title)].includes(stemOf(found.file.name)))) {
      name = found.file.name
    } else {
      const stem = safeName(list.title)
      name = `${stem}.md`
      for (let n = 2; taken.has(name.toLowerCase()) && name !== found?.file.name; n++) {
        name = `${stem} (${n}).md`
      }
      taken.add(name.toLowerCase())
    }
    const own = todos.filter((todo) => listOf(todo) === list.id)
    const text = renderNote(list.id, own, found?.note ?? null)
    if (found && found.file.name !== name) {
      deletes.push(found.file.name)
    }
    if (!found || found.file.name !== name || !sameText(found.file.text, text)) {
      writes.push({ name, text })
    }
    next.lists[list.id] = { title: list.title, file: name, text }
    const shown = doneDaysOf(found?.note ?? null, own)
    for (const todo of own) {
      next.todos[todo.id] = { todo: canon(todo), item: itemKey(list.id, todo.archivedAt !== undefined, renderItem(todo, shown.get(todo.id))) }
    }
  }

  const moved = [...movedCount].map(([id, count]) => ({ title: goneTitles.get(id) ?? id, count }))
  for (const { title, count } of moved) {
    notes.push(`the ${count} to-do${count === 1 ? '' : 's'} of "${title}" moved to the first list`)
  }
  return { todos, lists, writes, deletes, base: next, notes, moved }
}
