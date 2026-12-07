// The panel's markup, as pure functions from state to HTML strings. Nothing here touches the
// DOM, so every region is unit-tested in Node. Whatever comes from a task or from Orca is
// escaped; controls say what they do with `data-act` (a click) or `data-input` (a value), which
// src/ui/main.ts turns into state changes.
import { linksOf, type LinkKind } from '../core/links.ts'
import { HUE_LABELS, HUES } from '../core/palette.ts'
import { COLOR_LABELS, colorOf, NO_COLOR, PROJECT_COLORS, type ProjectColor, type ProjectColors } from '../core/projectColors.ts'
import { escapeHtml, renderMarkdown } from '../core/markdownHtml.ts'
import type { SlashCommand } from '../core/slash.ts'
import {
  agentStatus,
  dayOf,
  needsYou,
  dueLabel,
  dueStatus,
  PRIORITY_LABELS,
  priorityOf,
  tagsOf,
  taskProgress,
  titleOf
} from '../core/todos.ts'
import { DEFAULT_LIST, PRIORITIES, type AgentState, type Priority, type Todo } from '../core/types.ts'
import type { AgentOption } from '../protocol.ts'
import {
  agentKey,
  agentPlace,
  ALL_LISTS_TITLE,
  canSend,
  countsOf,
  currentList,
  DEFAULT_TITLE,
  DUE_FILTER_LABELS,
  DUE_FILTERS,
  filterProjects,
  guessListProject,
  inView,
  isFiltered,
  listTodos,
  MAX_TITLE_LENGTH,
  NEW_AGENT,
  NO_PROJECT,
  progressOf,
  projectChoices,
  projectOfTodo,
  sendProjects,
  shownTitle,
  SORT_LABELS,
  SORTS,
  visibleTodos,
  workspaceKey,
  workspaceLabel,
  workspaceOptions,
  type Progress,
  type SendState,
  type Sort,
  type TaskForm,
  type TodoList,
  type UiState,
  type View
} from './state.ts'

const e = escapeHtml

// Icons, drawn in the outline style of Orca's own (24px grid, 2px round strokes).
const ICONS = {
  plus: '<path d="M5 12h14M12 5v14"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  filter: '<path d="M3 6h18M7 12h10M10 18h4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  circleCheck: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/>',
  grip: '<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  folder:
    '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  flag: '<path d="M5 21V4M5 4h11l-1.5 4L16 12H5"/>',
  agent:
    '<rect x="4" y="8" width="16" height="11" rx="2.5"/><path d="M12 8V4.5M9 13v1.5M15 13v1.5M2 13v2M22 13v2"/>',
  edit: '<path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3ZM14 7l3 3"/>',
  trash:
    '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12M9 7V4h6v3"/>',
  undo: '<path d="M4 9h10a5 5 0 0 1 0 10H9M4 9l4-4M4 9l4 4"/>',
  external: '<path d="M14 5h5v5M19 5l-8 8M11 6H6a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-5"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
  tag: '<path d="M4 4h7l9 9-7 7-9-9Z"/><circle cx="8.5" cy="8.5" r="1"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  upload: '<path d="M12 16V5M7 10l5-5 5 5M5 20h14"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a1 1 0 0 1 1-1h9"/>',
  move: '<path d="M4 12h14M13 7l5 5-5 5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 2"/>',
  branch:
    '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 8.5v7M18 10.5c0 4-7 2.5-11.5 5.5"/>',
  pr: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M6 8.5v7M18 15.5V9a3 3 0 0 0-3-3h-4M13 3.5 10.5 6 13 8.5"/>',
  issue: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="1.5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  palette:
    '<path d="M12 3a9 9 0 0 0 0 18c1.1 0 1.8-.9 1.8-1.9 0-.5-.2-.9-.5-1.3-.3-.3-.5-.8-.5-1.3 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4c0-4.2-4-7.7-9-7.7Z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/>'
} as const

const LINK_ICONS: Record<LinkKind, IconName> = { issue: 'issue', pr: 'pr', link: 'link' }

export type IconName = keyof typeof ICONS

/** A project's colored dot; its name always shows beside it. */
function projectDot(colors: ProjectColors, project: string, className = ''): string {
  return `<span class="dot pc-${colorOf(colors, project)} ${className}" aria-hidden="true"></span>`
}

export function icon(name: IconName, className = ''): string {
  return `<svg class="icon ${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`
}

function iconButton(act: string, name: IconName, label: string, extra = ''): string {
  return `<button class="icon-button" type="button" data-act="${act}" title="${e(label)}" aria-label="${e(label)}" ${extra}>${icon(name)}</button>`
}

/** "5m", "3h", "2d", then a date: short, like the ages in Orca's own lists. */
export function ageOf(createdAt: number, now: number): string {
  const minutes = Math.floor((now - createdAt) / 60_000)
  if (minutes < 1) {
    return 'now'
  }
  if (minutes < 60) {
    return `${minutes}m ago`
  }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    return `${hours}h ago`
  }
  const days = Math.floor(hours / 24)
  return days < 30 ? `${days}d ago` : new Date(createdAt).toLocaleDateString()
}

// --- header --------------------------------------------------------------------------------

/** One ticked or unticked line of the filter, like the agent list of the session history. */
function checkItem(act: string, value: string, label: string, on: boolean, lead = ''): string {
  return `<button class="menu-item check-item" type="button" role="menuitemcheckbox" aria-checked="${on}" data-act="${act}" data-value="${e(value)}">
    <span class="tick">${on ? icon('check') : ''}</span>${lead}<span class="grow truncate">${e(label)}</span>
  </button>`
}

function priorityDot(priority: Priority, className = ''): string {
  return `<span class="dot priority-${priority} ${className}" aria-hidden="true"></span>`
}

function filterGroup(title: string, group: string, allOn: boolean, noneOn: boolean, items: string): string {
  return `<div class="menu-head">
      <span class="menu-title">${title}</span>
      <button class="text-button" type="button" data-act="filter-all" data-value="${group}" ${allOn ? 'disabled' : ''}>Select all</button>
      <button class="text-button" type="button" data-act="filter-none" data-value="${group}" ${noneOn ? 'disabled' : ''}>Clear</button>
    </div>${items}`
}

export function filterPopover(state: UiState): string {
  const { hiddenProjects, hiddenPriorities } = state.prefs
  const todos = listTodos(state)
  const projects = filterProjects(todos)
  const shownProjects = projects.filter((name) => !hiddenProjects.includes(name))
  const projectGroup =
    projects.length === 0
      ? ''
      : filterGroup(
          'Projects',
          'projects',
          shownProjects.length === projects.length,
          shownProjects.length === 0,
          projects
            .map((name) =>
              checkItem(
                'filter-project',
                name,
                name === NO_PROJECT ? 'No project' : name,
                !hiddenProjects.includes(name),
                name === NO_PROJECT ? icon('folder', 'lead') : projectDot(state.prefs.projectColors, name, 'lead')
              )
            )
            .join('')
        ) + '<div class="menu-rule"></div>'
  const priorityGroup = filterGroup(
    'Priority',
    'priorities',
    hiddenPriorities.length === 0,
    hiddenPriorities.length === PRIORITIES.length,
    PRIORITIES.map((priority) =>
      checkItem(
        'filter-priority',
        priority,
        PRIORITY_LABELS[priority],
        !hiddenPriorities.includes(priority),
        priorityDot(priority)
      )
    ).join('')
  )
  // Tags work the other way round: nothing ticked shows everything, a tick narrows to that tag.
  const tags = tagsOf(todos)
  const wanted = state.prefs.tags.map((tag) => tag.toLowerCase())
  const tagGroup =
    tags.length === 0
      ? ''
      : `<div class="menu-rule"></div><div class="menu-head"><span class="menu-title">Tags</span>
          <button class="text-button" type="button" data-act="filter-tags-clear" ${wanted.length === 0 ? 'disabled' : ''}>Clear</button></div>${tags
            .map((tag) =>
              checkItem('filter-tag', tag, `#${tag}`, wanted.includes(tag.toLowerCase()), icon('tag', 'lead'))
            )
            .join('')}`
  const dueGroup = `<div class="menu-rule"></div><div class="menu-head"><span class="menu-title">Due</span></div>${DUE_FILTERS.map(
    (due) =>
      `<button class="menu-item check-item" type="button" role="menuitemradio" aria-checked="${state.prefs.due === due}" data-act="filter-due" data-value="${due}"><span class="tick">${state.prefs.due === due ? icon('check') : ''}</span>${icon('calendar', 'lead')}<span class="grow">${DUE_FILTER_LABELS[due]}</span></button>`
  ).join('')}`
  return `<div class="popover filter-popover" role="menu">${projectGroup}${priorityGroup}${tagGroup}${dueGroup}</div>`
}

/** The menu behind the list's name: the lists, and what can be done with this one. */
export function listsPopover(state: UiState): string {
  const current = currentList(state.prefs)
  const choices = projectChoices(state)
  // A list's default project, as its button says it: the one set, or the one its name matches.
  const projectNow = (list: TodoList) => {
    const guess = guessListProject(list, choices)
    return list.project === undefined ? (guess ? `${guess} (from the name)` : 'the last one used') : list.project || 'none: the last one used'
  }
  const picking = state.prefs.lists.find((list) => list.id === state.pickingListProject)
  if (picking) {
    const guess = guessListProject(picking, choices)
    const radio = (value: string, label: string, on: boolean, sub = '') =>
      `<button class="menu-item check-item" type="button" role="menuitemradio" aria-checked="${on}" data-act="list-project-pick" data-value="${e(value)}"><span class="tick">${on ? icon('check') : ''}</span><span class="grow ${sub ? 'menu-two' : 'truncate'}">${sub ? `<span>${e(label)}</span><span class="menu-sub truncate">${e(sub)}</span>` : e(label)}</span></button>`
    // A default that no longer exists anywhere still shows, as itself.
    const names = picking.project && !choices.includes(picking.project) ? [...choices, picking.project] : choices
    return `<div class="popover lists-popover" role="menu" aria-label="Default project">
      <div class="menu-head"><span class="menu-title">New to-dos in "${e(picking.title)}" start with</span></div>
      ${radio(LIST_PROJECT_AUTO, 'Match the list name', picking.project === undefined, guess ?? 'No project matches; the last one used')}
      ${radio(LIST_PROJECT_NONE, 'None', picking.project === NO_PROJECT, 'The last one used')}
      <div class="menu-rule"></div>
      ${names.map((name) => radio(PROJECT_PREFIX + name, name, picking.project === name)).join('')}
      <div class="menu-rule"></div>
      <button class="menu-item" type="button" role="menuitem" data-act="list-project-cancel">${icon('undo', 'lead')}<span class="grow">Back</span></button>
    </div>`
  }
  const openIn = (id: string) =>
    state.todos.filter((todo) => (todo.list ?? DEFAULT_LIST) === id && !todo.done && todo.archivedAt === undefined).length
  const all = (id: string) => state.todos.filter((todo) => (todo.list ?? DEFAULT_LIST) === id).length
  // Each list with its own rename and delete, shown when pointed at: no need to open a list to
  // change it. The first list is never deleted.
  const shown = (id: string) => !state.allLists && id === current.id
  // Every list's to-dos together, when there is more than one list: a view, not a list.
  const openAll = state.todos.filter((todo) => !todo.done && todo.archivedAt === undefined).length
  const allLists =
    state.prefs.lists.length > 1
      ? `<button class="menu-item check-item" type="button" role="menuitemradio" aria-checked="${state.allLists}" data-act="list-all" data-value=""><span class="tick">${state.allLists ? icon('check') : ''}</span><span class="grow truncate">${ALL_LISTS_TITLE}</span><span class="count">${openAll}</span></button><div class="menu-rule"></div>`
      : ''
  const lists = state.prefs.lists
    .map((list) => {
      const title = e(list.title)
      if (state.confirmList === list.id) {
        const count = all(list.id)
        return `<div class="menu-confirm"><span class="grow">Delete "${title}"${count > 0 ? ` and its ${count} to-do${count === 1 ? '' : 's'}` : ''}?</span>
            <button class="text-button" type="button" data-act="list-delete-no">Keep</button>
            <button class="text-button danger" type="button" data-act="list-delete-yes" data-value="${e(list.id)}">Delete</button></div>`
      }
      return `<div class="list-row">
        <button class="menu-item check-item" type="button" role="menuitemradio" aria-checked="${shown(list.id)}" data-act="list-pick" data-value="${e(list.id)}"><span class="tick">${shown(list.id) ? icon('check') : ''}</span><span class="grow truncate">${title}</span><span class="count">${openIn(list.id)}</span></button>
        <span class="list-row-actions">
          ${iconButton('list-rename', 'edit', `Rename "${list.title}"`, `data-value="${e(list.id)}"`)}
          ${iconButton('list-project-edit', 'folder', `Default project of "${list.title}": ${projectNow(list)}`, `data-value="${e(list.id)}"`)}
          ${list.id === DEFAULT_LIST ? '' : iconButton('list-delete', 'trash', `Delete "${list.title}"`, `data-value="${e(list.id)}"`)}
        </span>
      </div>`
    })
    .join('')
  const item = (act: string, name: IconName, label: string, className = '') =>
    `<button class="menu-item ${className}" type="button" role="menuitem" data-act="${act}">${icon(name, 'lead')}<span class="grow">${label}</span></button>`
  // The folder box takes the whole menu: next to every list it would not fit.
  if (state.editingVault) {
    return `<div class="popover lists-popover" role="dialog" aria-label="Obsidian vault folder">
      <div class="menu-form">
        <label class="menu-label" for="vault-folder">Obsidian vault folder</label>
        <input id="vault-folder" class="field menu-input" data-input="vault" value="${e(state.vaultFolder)}" placeholder="D:\\Obsidian\\Vault\\To-dos" autocomplete="off" spellcheck="false">
        <div class="menu-hint">The full path of a folder of its own in your vault. Each list becomes a note there, and Obsidian Sync carries them to your other machines. Leave it empty to stop.</div>
        <div class="menu-actions">
          <button class="text-button" type="button" data-act="vault-cancel">Cancel</button>
          <button class="text-button" type="button" data-act="vault-save">Save</button>
        </div>
      </div>
    </div>`
  }
  const vault = `<button class="menu-item" type="button" role="menuitem" data-act="vault-edit" title="${e(state.vaultFolder || 'Keep the lists in an Obsidian vault')}">${icon('folder', 'lead')}<span class="grow menu-two"><span>Obsidian vault…</span><span class="menu-sub truncate">${state.vaultFolder ? e(state.vaultFolder) : 'Off'}</span></span></button>`
  const skillState = !state.agentSkill ? 'Off' : state.skillRemoved ? 'On, but you deleted the skill' : 'On'
  const skill = `<button class="menu-item" type="button" role="menuitemcheckbox" aria-checked="${state.agentSkill}" data-act="skill-toggle" title="${e(
    state.skillRemoved && state.agentSkill
      ? 'Turn off and on again to put the skill back'
      : 'Keeps a skill in ~/.agents/skills, linked into ~/.claude/skills, that tells coding agents how to add a to-do'
  )}">${icon('agent', 'lead')}<span class="grow menu-two"><span>Let agents add to-dos</span><span class="menu-sub truncate">${skillState}</span></span></button>`
  const more = state.listsMore
    ? `<div class="menu-sub-items">
        ${state.allLists ? '' : item('export-markdown', 'download', 'Export this list (Markdown)')}
        ${item('export-json', 'download', 'Export a backup (JSON)')}
        ${state.allLists ? '' : item('import', 'upload', 'Import a file…')}
        ${item('copy-inbox', 'copy', 'Copy instructions for agents')}
      </div>`
    : ''
  return `<div class="popover lists-popover" role="menu">
    <div class="menu-head"><span class="menu-title">Lists</span></div>
    ${allLists}
    ${lists}
    ${item('list-new', 'plus', 'New list')}
    <div class="menu-rule"></div>
    <button class="menu-item" type="button" role="menuitem" data-act="lists-more" aria-expanded="${state.listsMore}">${icon('download', 'lead')}<span class="grow">Export and import</span>${icon('chevron', `caret${state.listsMore ? ' open' : ''}`)}</button>
    ${more}
    <div class="menu-rule"></div>
    ${vault}
    ${skill}
  </div>`
}

/** The parts of the progress bar, in the order a to-do moves through them, finished first. */
const PROGRESS_PARTS = [
  { key: 'done', label: 'done' },
  { key: 'working', label: 'working' },
  { key: 'needsYou', label: 'need you' },
  // Not "open", which the subtitle counts with working and waiting ones too.
  { key: 'open', label: 'to do' }
] as const

/**
 * A thin bar of the list's to-dos by what they wait for, with a legend that says each count in
 * words, so no part is told by its color alone. Nothing while the list is empty.
 */
function progressBar(progress: Progress): string {
  if (progress.total === 0) {
    return ''
  }
  const parts = PROGRESS_PARTS.filter((part) => progress[part.key] > 0)
  const words = (part: (typeof PROGRESS_PARTS)[number]) =>
    `${progress[part.key]} ${part.key === 'needsYou' && progress.needsYou === 1 ? 'needs you' : part.label}`
  const percent = Math.round((progress.done / progress.total) * 100)
  const summary = `${progress.done} of ${progress.total} done, ${percent}%: ${parts.map(words).join(', ')}`
  return `<div class="list-progress">
    <div class="progress-track" role="img" aria-label="${e(summary)}">${parts
      .map((part) => `<span class="progress-part part-${part.key}" style="flex-grow:${progress[part.key]}" data-tip="${e(words(part))}"></span>`)
      .join('')}</div>
    <div class="progress-legend" aria-hidden="true"><span class="legend-item"><span class="legend-dot part-done"></span>${progress.done} of ${progress.total} done · ${percent}%</span><span class="grow"></span>${parts
      // The share done, first, already says how many are done.
      .filter((part) => part.key !== 'done')
      .map((part) => `<span class="legend-item"><span class="legend-dot part-${part.key}"></span>${words(part)}</span>`)
      .join('')}</div>
  </div>`
}

export function header(state: UiState, now: number): string {
  const counts = countsOf(listTodos(state), dayOf(now))
  const subtitle = [
    `${counts.open} open`,
    counts.urgent > 0 ? `${counts.urgent} urgent` : '',
    counts.overdue > 0 ? `<span class="overdue">${counts.overdue} overdue</span>` : ''
  ]
    .filter(Boolean)
    .join(' · ')
  const filtered = isFiltered(state)
  const filterOpen = state.popover === 'filter'
  const listsOpen = state.popover === 'lists'
  const title = shownTitle(state)
  // A list still called by the default name shows its pencil all the time, as an invitation.
  const unnamed = state.prefs.lists.length === 1 && title === DEFAULT_TITLE
  const rename = state.allLists
    ? ''
    : `<button class="title-edit${unnamed ? ' unnamed' : ''}" type="button" data-act="title-edit" title="Rename" aria-label="Rename the list, now &quot;${e(title)}&quot;">${icon('edit')}</button>`
  return `<div class="header">
    <div class="grow">
      ${
        state.renaming
          ? `<input class="title-input" data-input="title" maxlength="${MAX_TITLE_LENGTH}" aria-label="List name" value="${e(title)}" autocomplete="off" spellcheck="false">`
          : `<div class="title-row anchor">
              <button class="title" type="button" data-act="lists-toggle" aria-expanded="${listsOpen}" title="Lists, export and import"><span class="truncate">${e(title)}</span>${icon('chevron', 'title-caret')}</button>
              ${rename}
              ${listsOpen ? listsPopover(state) : ''}
            </div>`
      }
      <div class="subtitle">${subtitle}</div>
    </div>
    ${iconButton('search-toggle', 'search', state.searching ? 'Close search' : 'Search', `aria-expanded="${state.searching}"`)}
    <div class="anchor">
      ${iconButton('filter-toggle', 'filter', filtered ? 'Filter (active)' : 'Filter', `aria-expanded="${filterOpen}" ${filtered ? 'data-on="true"' : ''}`)}
      ${filterOpen ? filterPopover(state) : ''}
    </div>
    ${iconButton('add-toggle', state.adding ? 'close' : 'plus', state.adding ? 'Close' : 'New to-do')}
    ${progressBar(progressOf(listTodos(state)))}
  </div>`
}

// --- the summary line: which to-dos, how many, in what order --------------------------------

const VIEW_LABELS: Record<View, string> = { open: 'Open', done: 'Done', all: 'All', archived: 'Archived' }

export function summary(state: UiState, now: number): string {
  const today = dayOf(now)
  const shown = visibleTodos(state, today)
  const archived = state.prefs.view === 'archived'
  const doneShown = archived ? 0 : shown.filter((todo) => todo.done).length
  const sortOpen = state.popover === 'sort'
  const sortItem = (sort: Sort) =>
    `<button class="menu-item check-item" type="button" role="menuitemradio" aria-checked="${state.prefs.sort === sort}" data-act="sort" data-value="${sort}"><span class="tick">${state.prefs.sort === sort ? icon('check') : ''}</span><span class="grow">${SORT_LABELS[sort]}</span></button>`
  const clear = state.confirmClear
    ? `<span class="confirm">Delete ${doneShown} done?
        <button class="text-button" type="button" data-act="clear-no">Keep</button>
        <button class="text-button danger" type="button" data-act="clear-yes">Delete</button></span>`
    : doneShown > 0
      ? `<button class="text-button" type="button" data-act="archive-done" title="Put the done to-dos listed here away">Archive done</button><button class="text-button" type="button" data-act="clear-ask">Clear done</button>`
      : ''
  const counts = countsOf(listTodos(state), today)
  const viewOpen = state.popover === 'view'
  const viewItem = (view: View, count: number) =>
    `<button class="menu-item check-item" type="button" role="menuitemradio" aria-checked="${state.prefs.view === view}" data-act="tab" data-value="${view}"><span class="tick">${state.prefs.view === view ? icon('check') : ''}</span><span class="grow">${VIEW_LABELS[view]}</span><span class="count">${count}</span></button>`
  return `<div class="summary">
    <div class="anchor">
      <button class="view-button" type="button" data-act="view-toggle" aria-expanded="${viewOpen}" aria-label="Show ${VIEW_LABELS[state.prefs.view]} to-dos, ${shown.length} listed">${VIEW_LABELS[state.prefs.view]}<span class="count">${shown.length}</span>${icon('chevron')}</button>
      ${viewOpen ? `<div class="popover view-popover" role="menu">${viewItem('open', counts.open)}${viewItem('done', counts.done)}${viewItem('all', counts.open + counts.done)}<div class="menu-rule"></div>${viewItem('archived', counts.archived)}</div>` : ''}
    </div>
    <span class="grow"></span>
    ${clear}
    <div class="anchor">
      <button class="text-button sort-button" type="button" data-act="sort-toggle" aria-expanded="${sortOpen}">${SORT_LABELS[state.prefs.sort]}${icon('chevron')}</button>
      ${sortOpen ? `<div class="popover sort-popover" role="menu">${SORTS.map(sortItem).join('')}</div>` : ''}
    </div>
  </div>`
}

// --- the task form -------------------------------------------------------------------------

function option(value: string, label: string, selected: boolean): string {
  return `<option value="${e(value)}" ${selected ? 'selected' : ''}>${e(label)}</option>`
}

/** Values of the project picker. Real names are prefixed so none can collide with a keyword. */
const OTHER = 'other'
export const NO_PROJECT_CHOICE = 'none'
export const PROJECT_PREFIX = 'p:'
/** Values of the list's default project menu, besides a prefixed project name. */
export const LIST_PROJECT_AUTO = 'auto'
export const LIST_PROJECT_NONE = 'none'

/**
 * A field of the task form that opens a list of its choices, drawn by the panel (a native select
 * draws its list itself, and cannot show a project's or a priority's color). `lead` shows the
 * current choice's dot or icon beside its label.
 */
function picker(
  state: UiState,
  field: 'project' | 'priority' | 'list',
  scope: 'add' | 'edit',
  current: { lead: string; label: string },
  choices: { value: string; lead: string; label: string; selected: boolean }[]
): string {
  const open = state.picker?.field === field && state.picker.scope === scope
  const name = field === 'project' ? 'Project' : field === 'list' ? 'List' : 'Priority'
  const list = open
    ? `<div class="popover picker-popover" role="listbox" aria-label="${name}">${choices
        .map(
          (choice) =>
            `<button class="menu-item check-item" type="button" role="option" aria-selected="${choice.selected}" data-act="pick-${field}" data-scope="${scope}" data-value="${e(choice.value)}"><span class="tick">${choice.selected ? icon('check') : ''}</span>${choice.lead}<span class="grow truncate">${e(choice.label)}</span></button>`
        )
        .join('')}</div>`
    : ''
  return `<div class="picker anchor grow">
      <button class="field select picker-button" type="button" data-act="picker-toggle" data-value="${field}" data-scope="${scope}" aria-haspopup="listbox" aria-expanded="${open}" aria-label="${name}: ${e(current.label)}">${current.lead}<span class="grow truncate">${e(current.label)}</span>${icon('chevron', 'caret')}</button>
      ${list}
    </div>`
}

// Two lines, to show how a to-do reads best: its first line is drawn as the title. The line
// break is written as a character reference so it survives inside the attribute.
const TEXT_PLACEHOLDER =
  'Title, e.g. Fix the login redirect&#10;Details or a checklist. Type / for formatting.'

/** The inputs of a task, shared by the new-task form and the editor. `scope` keeps their controls apart. */
export function taskForm(state: UiState, form: TaskForm, scope: 'add' | 'edit'): string {
  const choices = projectChoices(state)
  // A stored project that no longer exists anywhere still shows, as itself.
  const names = form.project && !choices.includes(form.project) ? [...choices, form.project] : choices
  const ready = form.text.trim().length > 0
  // A project not given a color yet (one typed in this form) shows gray until it has a to-do.
  const colors = state.prefs.projectColors
  const body = form.preview
    ? `<div class="preview md">${form.text.trim() ? renderMarkdown(form.text, { readOnly: true }) : '<span class="muted">Nothing to preview.</span>'}</div>`
    : `<textarea class="field textarea" rows="3" data-input="text" data-scope="${scope}" placeholder="${TEXT_PLACEHOLDER}" aria-label="${scope === 'add' ? 'New to-do' : 'Edit to-do'}">${e(form.text)}</textarea>`
  // Showing every list, a new to-do needs to be told which one it goes to.
  const into = currentList(state.prefs)
  const target =
    scope === 'add' && state.allLists
      ? `<div class="form-row">${picker(
          state,
          'list',
          scope,
          { lead: icon('list', 'lead'), label: into.title },
          state.prefs.lists.map((list) => ({ value: list.id, lead: icon('list', 'lead'), label: list.title, selected: list.id === into.id }))
        )}</div>`
      : ''
  return `<div class="form" data-scope="${scope}">
    ${body}
    ${target}
    <div class="form-row">
      ${picker(
        state,
        'project',
        scope,
        form.custom
          ? { lead: icon('plus', 'lead'), label: 'Other name…' }
          : form.project === NO_PROJECT
            ? { lead: icon('folder', 'lead'), label: 'No project' }
            : { lead: projectDot(colors, form.project, 'lead'), label: form.project },
        [
          { value: NO_PROJECT_CHOICE, lead: icon('folder', 'lead'), label: 'No project', selected: !form.custom && form.project === NO_PROJECT },
          ...names.map((name) => ({
            value: PROJECT_PREFIX + name,
            lead: projectDot(colors, name, 'lead'),
            label: name,
            selected: !form.custom && form.project === name
          })),
          { value: OTHER, lead: icon('plus', 'lead'), label: 'Other name…', selected: form.custom }
        ]
      )}
      ${picker(
        state,
        'priority',
        scope,
        { lead: priorityDot(form.priority, 'lead'), label: PRIORITY_LABELS[form.priority] },
        (['none', 'urgent', 'high', 'medium', 'low'] as Priority[]).map((p) => ({
          value: p,
          lead: priorityDot(p, 'lead'),
          label: PRIORITY_LABELS[p],
          selected: form.priority === p
        }))
      )}
    </div>
    <div class="form-row">
      <label class="input-wrap grow">${icon('tag', 'lead')}
        <input class="field" data-input="tags" data-scope="${scope}" placeholder="Tags, e.g. bug, idea" aria-label="Tags" autocomplete="off" spellcheck="false" value="${e(form.tags)}">
      </label>
      <label class="input-wrap date-wrap">${icon('calendar', 'lead')}
        <input class="field date${form.due ? '' : ' unset'}" type="date" data-input="due" data-scope="${scope}" aria-label="Due day" value="${e(form.due)}">
      </label>
    </div>
    ${form.custom ? `<input class="field" data-input="customProject" data-scope="${scope}" placeholder="New project name, e.g. website" maxlength="60" aria-label="Project name" value="${e(form.customProject)}">` : ''}
    <div class="form-actions">
      <button class="text-button" type="button" data-act="form-preview" data-scope="${scope}">${form.preview ? 'Write' : 'Preview'}</button>
      <span class="grow"></span>
      <span class="hint">⌘↵</span>
      <button class="button ghost" type="button" data-act="form-cancel" data-scope="${scope}">Cancel</button>
      <button class="button primary" type="button" data-act="form-submit" data-scope="${scope}" ${ready ? '' : 'disabled'}>${scope === 'add' ? 'Add' : 'Save'}</button>
    </div>
  </div>`
}

/** The "/" menu of the task editor: the commands the typed query finds, one of them current. */
export function slashMenu(commands: readonly SlashCommand[], active: number): string {
  if (commands.length === 0) {
    return `<div class="slash-empty">No match</div>`
  }
  return commands
    .map(
      (command, index) =>
        `<button class="menu-item slash-item" type="button" role="option" aria-selected="${index === active}" data-slash="${index}"><span class="glyph">${e(command.glyph)}</span><span class="grow">${e(command.label)}</span><span class="slash-hint">${e(command.hint)}</span></button>`
    )
    .join('')
}

/** The value the project select reports for "Other name…". */
export const OTHER_PROJECT = OTHER

export function composer(state: UiState): string {
  return state.adding ? `<div class="composer">${taskForm(state, state.draft, 'add')}</div>` : ''
}

// --- task rows -----------------------------------------------------------------------------

function menu(state: UiState, todo: Todo): string {
  const jumpable = state.projects.some((project) => project.name === todo.project)
  const item = (act: string, name: IconName, label: string, className = '') =>
    `<button class="menu-item ${className}" type="button" role="menuitem" data-act="${act}" data-id="${e(todo.id)}">${icon(name, 'lead')}<span class="grow">${label}</span></button>`
  if (todo.archivedAt !== undefined) {
    return `<div class="popover row-popover" role="menu">
      ${item('restore', 'undo', 'Restore')}
      <div class="menu-rule"></div>
      ${item('delete', 'trash', 'Delete', 'danger')}
    </div>`
  }
  return `<div class="popover row-popover" role="menu">
    ${item('send', 'agent', 'Send to agent')}
    ${item('copy-handoff', 'copy', 'Copy for agent')}
    ${item('edit', 'edit', 'Edit')}
    ${jumpable ? item('jump', 'external', 'Open project') : ''}
    ${item('card-color-pick', 'palette', 'Card color…')}
    ${todo.project ? item('color-pick', 'palette', 'Project color…') : ''}
    <div class="menu-rule"></div>
    ${item('move-up', 'up', 'Move up')}
    ${item('move-down', 'down', 'Move down')}
    ${state.prefs.lists.length > 1 ? item('move-list', 'move', 'Move to list…') : ''}
    <div class="menu-rule"></div>
    ${item('archive', 'archive', 'Archive')}
    ${item('delete', 'trash', 'Delete', 'danger')}
  </div>`
}

/** The colors a task's project can take: picking one changes it on every card of the project. */
function colorSection(state: UiState, todo: Todo): string {
  const project = todo.project ?? ''
  const current = colorOf(state.prefs.projectColors, project)
  const choices: ProjectColor[] = [...PROJECT_COLORS, NO_COLOR]
  return `<div class="section">
    <div class="section-title">Color for ${e(project)}</div>
    <div class="swatches" role="radiogroup" aria-label="Color for ${e(project)}">${choices
      .map(
        (color) =>
          `<button class="swatch" type="button" role="radio" aria-checked="${color === current}" data-act="project-color" data-id="${e(todo.id)}" data-value="${color}" title="${COLOR_LABELS[color]}" aria-label="${COLOR_LABELS[color]}"><span class="dot pc-${color}"></span></button>`
      )
      .join('')}</div>
  </div>`
}

/** The tints a card can take, and the panel's own card color. */
function cardColorSection(todo: Todo): string {
  const swatch = (value: string, label: string, on: boolean, inner: string) =>
    `<button class="swatch" type="button" role="radio" aria-checked="${on}" data-act="card-color" data-id="${e(todo.id)}" data-value="${value}" data-tip="${label}" aria-label="${label}">${inner}</button>`
  return `<div class="section">
    <div class="section-title">Card color</div>
    <div class="swatches" role="radiogroup" aria-label="Card color">${swatch('', 'Default', todo.color === undefined, '<span class="dot card-default"></span>')}${HUES.map((hue) =>
      swatch(hue, HUE_LABELS[hue], todo.color === hue, `<span class="dot pc-${hue}"></span>`)
    ).join('')}</div>
  </div>`
}

/** Where a task can go: every list but its own. */
function moveSection(state: UiState, todo: Todo): string {
  const own = todo.list ?? DEFAULT_LIST
  return `<div class="section">
    <div class="section-title">Move to list</div>
    <div class="choices">${state.prefs.lists
      .filter((list) => list.id !== own)
      .map(
        (list) =>
          `<button class="choice" type="button" data-act="move-to" data-id="${e(todo.id)}" data-value="${e(list.id)}">${icon('list', 'lead')}<span class="grow truncate">${e(list.title)}</span></button>`
      )
      .join('')}</div>
  </div>`
}

/** A running agent: picking it sends the to-do there at once. */
function agentItem(state: UiState, todo: Todo, agent: AgentOption, send: SendState): string {
  const key = agentKey(agent)
  const sending = send.busy && send.target === key
  return `<button class="menu-item agent-item" type="button" role="menuitem" data-act="send-to" data-id="${e(todo.id)}" data-value="${e(key)}" ${send.busy ? 'disabled' : ''}>
    ${icon('agent', 'lead')}
    <span class="grow"><span class="choice-title truncate">${e(sending ? 'Sending…' : agent.title)}</span><span class="choice-detail truncate">${e(agentPlace(state.projects, agent))}</span></span>
  </button>`
}

/** The popup of the card's agent button: the agents running now, then a new one to start. */
function sendPopover(state: UiState, todo: Todo, send: SendState, agentKinds: readonly { value: string; label: string }[]): string {
  const own = projectOfTodo(state.projects, todo)
  const head = `<div class="menu-head"><span class="menu-title">${own ? `Send to an agent in ${e(own.name)}` : 'Send to an agent'}</span></div>`
  if (send.agents === null) {
    return `<div class="popover row-popover send-popover" role="menu" aria-label="Send to an agent">${head}<div class="muted loading send-note">Looking for agents…</div></div>`
  }
  // A to-do of an Orca project goes only to that project's agents and workspaces.
  const workspaces = workspaceOptions(sendProjects(state.projects, todo))
  const running =
    send.agents.length > 0
      ? send.agents.map((agent) => agentItem(state, todo, agent, send)).join('')
      : `<div class="muted send-note">${own ? `No agent is running in ${e(own.name)}.` : 'No agent is running.'}</div>`
  const starting = send.busy && send.target === NEW_AGENT
  const fresh =
    workspaces.length === 0
      ? `<div class="muted send-note">Orca listed no workspace to start an agent in.</div>`
      : `<div class="send-new">
          <label class="select-wrap">${icon('agent', 'lead')}
            <select class="field select" data-input="send-agent" aria-label="Agent">
              ${agentKinds.map((kind) => option(kind.value, kind.label, state.prefs.agentKind === kind.value)).join('')}
            </select>${icon('chevron', 'caret')}
          </label>
          <label class="select-wrap">${icon('folder', 'lead')}
            <select class="field select" data-input="send-workspace" aria-label="Workspace">
              ${workspaces.map((w) => option(w.value, w.label, send.workspace === w.value)).join('')}
            </select>${icon('chevron', 'caret')}
          </label>
          <button class="button primary" type="button" data-act="send-to" data-id="${e(todo.id)}" data-value="${NEW_AGENT}" ${canSend(state.projects, { ...send, target: NEW_AGENT }) ? '' : 'disabled'}>${starting ? 'Starting…' : 'Start a new agent'}</button>
        </div>`
  return `<div class="popover row-popover send-popover" role="menu" aria-label="Send to an agent">
    ${head}
    ${running}
    <div class="menu-rule"></div>
    <div class="menu-head"><span class="menu-title">New agent</span></div>
    ${fresh}
  </div>`
}

function jumpSection(state: UiState, todo: Todo): string {
  const project = state.projects.find((candidate) => candidate.name === todo.project)
  if (!project) {
    return ''
  }
  return `<div class="section">
    <div class="section-title">Open a workspace of ${e(project.name)}</div>
    <div class="choices">${project.workspaces
      .map(
        (workspace) =>
          `<button class="choice" type="button" data-act="open-workspace" data-value="${e(workspaceKey(workspace))}">${icon(workspace.kind === 'worktree' ? 'branch' : 'folder', 'lead')}<span class="grow truncate">${e(workspaceLabel(workspace))}</span></button>`
      )
      .join('')}</div>
  </div>`
}

function deleteSection(todo: Todo): string {
  return `<div class="section confirm-row">
    <span class="grow">Delete this to-do?</span>
    <button class="button ghost" type="button" data-act="row-close">Keep</button>
    <button class="button danger" type="button" data-act="delete-yes" data-id="${e(todo.id)}">Delete</button>
  </div>`
}

/** What pointing at a to-do's address says: what it is, and what a click does. */
function refTip(ref: string): string {
  return `${ref} is this to-do's address: it never changes, so you and agents can name the to-do by it. Click to copy it.`
}

/** What pointing at the agent on a card says: where clicking goes, and what its state means. */
function agentTitle(title: string, tone: string | undefined): string {
  const why: Record<string, string> = {
    review: 'It stopped without reporting: check its work, then tick the to-do.',
    failed: 'Its run failed.',
    stopped: 'Its run was stopped before it finished.',
    blocked: 'It needs you.'
  }
  return [`Go to ${title}`, tone ? why[tone] : undefined].filter(Boolean).join('. ')
}

/** A to-do longer than this is folded to a preview until it is opened. */
const FOLD_LINES = 8
const FOLD_CHARS = 480

export function isLong(text: string): boolean {
  return text.split('\n').length > FOLD_LINES || text.length > FOLD_CHARS
}

export function row(
  state: UiState,
  todo: Todo,
  now: number,
  agentKinds: readonly { value: string; label: string }[]
): string {
  const action = state.row?.id === todo.id ? state.row : null
  if (action?.kind === 'edit') {
    return `<li class="row editing priority-${priorityOf(todo)}" data-id="${e(todo.id)}">${taskForm(state, action.form, 'edit')}</li>`
  }
  const today = dayOf(now)
  const title = titleOf(todo)
  const priority = priorityOf(todo)
  const archived = todo.archivedAt !== undefined
  const progress = taskProgress(todo.text)
  const due = todo.due && !todo.done ? dueStatus(todo.due, today) : null
  const agent = todo.agent
  const status = agentStatus(todo)
  const report = agent?.report?.text ? agent.report : null
  const listTitle = state.prefs.lists.find((candidate) => candidate.id === (todo.list ?? DEFAULT_LIST))?.title ?? ''
  const meta = [
    // Showing every list, which one a to-do is in comes first; a click opens that list.
    state.allLists
      ? `<button class="meta-item list-chip" type="button" data-act="list-pick" data-value="${e(todo.list ?? DEFAULT_LIST)}" data-tip="In the list ${e(listTitle)}: click to open it" aria-label="In the list ${e(listTitle)}, open it">${icon('list')}<span class="truncate">${e(listTitle)}</span></button>`
      : '',
    priority === 'none'
      ? ''
      : `<span class="meta-item priority-text priority-${priority}">${icon('flag')}${PRIORITY_LABELS[priority]}</span>`,
    todo.due
      ? `<span class="meta-item due${due ? ` due-${due}` : ''}">${icon('calendar')}${todo.done ? e(todo.due) : dueLabel(todo.due, today)}</span>`
      : '',
    progress.total > 0
      ? `<span class="meta-item progress" title="${progress.done} of ${progress.total} done"><span class="bar"><span style="width:${Math.round((progress.done / progress.total) * 100)}%"></span></span>${progress.done}/${progress.total}</span>`
      : '',
    todo.project ? `<span class="meta-item project">${projectDot(state.prefs.projectColors, todo.project)}<span class="truncate">${e(todo.project)}</span></span>` : '',
    ...(todo.tags ?? []).map((tag) => `<button class="chip" type="button" data-act="tag" data-value="${e(tag)}" title="Show only #${e(tag)}">#${e(tag)}</button>`),
    agent
      ? `<button class="meta-item agent${status ? ` agent-${status.tone}` : ''}" type="button" data-act="agent-open" data-id="${e(todo.id)}" data-tip="${e(agentTitle(agent.title, status?.tone))}" aria-label="${e(agentTitle(agent.title, status?.tone))}">${icon('agent')}<span class="truncate">${e(agent.title)}</span>${status ? `<span class="agent-state">${status.label}</span>` : ''}</button>`
      : '',
    ...linksOf(todo.text).map(
      (link) =>
        `<button class="chip link-chip" type="button" data-act="link" data-href="${e(link.href)}" data-tip="Open ${e(link.href)}">${icon(LINK_ICONS[link.kind])}<span class="truncate">${e(link.label)}</span></button>`
    ),
    todo.origin === 'agent' ? `<span class="meta-item" title="Added through the agent inbox">${icon('agent')}from an agent</span>` : '',
    `<span class="meta-item">${icon('clock')}${ageOf(todo.createdAt, now)}</span>`,
    todo.ref
      ? `<button class="meta-item ref" type="button" data-act="copy-ref" data-value="${e(todo.ref)}" data-tip="${e(refTip(todo.ref))}" aria-label="Copy the address ${e(todo.ref)}">${e(todo.ref)}</button>`
      : ''
  ].join('')
  const below =
    action?.kind === 'jump'
      ? jumpSection(state, todo)
      : action?.kind === 'move'
        ? moveSection(state, todo)
        : action?.kind === 'color'
          ? colorSection(state, todo)
          : action?.kind === 'card-color'
            ? cardColorSection(todo)
            : action?.kind === 'delete'
              ? deleteSection(todo)
              : ''
  const long = isLong(todo.text)
  const folded = long && !state.expanded.includes(todo.id)
  const classes = ['row', `priority-${priority}`, todo.color ? `cc-${todo.color}` : '', todo.done ? 'done' : '', archived ? 'archived' : '', action ? 'active' : '']
    .filter(Boolean)
    .join(' ')
  return `<li class="${classes}" data-id="${e(todo.id)}">
    ${archived ? '<span class="grip-space"></span>' : `<span class="grip" draggable="true" role="button" tabindex="0" data-drag="${e(todo.id)}" title="Drag to re-order (or focus and press ↑ ↓)" aria-label="Re-order &quot;${e(title)}&quot;: drag, or press the up and down arrow keys">${icon('grip')}</span>`}
    <div class="row-main">
      <div class="row-actions anchor">
        ${archived || todo.done ? '' : iconButton('send', 'agent', `Send "${title}" to an agent`, `data-id="${e(todo.id)}" aria-expanded="${action?.kind === 'send'}"`)}
        ${archived ? '' : iconButton('done', todo.done ? 'undo' : 'check', `${todo.done ? 'Reopen' : 'Mark done'} "${title}"`, `data-id="${e(todo.id)}"`)}
        ${iconButton('menu', 'more', `Actions for "${title}"`, `data-id="${e(todo.id)}" aria-expanded="${action?.kind === 'menu'}"`)}
        ${action?.kind === 'menu' ? menu(state, todo) : ''}
        ${action?.kind === 'send' ? sendPopover(state, todo, action.send, agentKinds) : ''}
      </div>
      <div class="md${folded ? ' folded' : ''}">${renderMarkdown(todo.text, { boxId: todo.id, readOnly: archived })}</div>
      ${long ? `<button class="text-button fold-toggle" type="button" data-act="fold" data-id="${e(todo.id)}">${folded ? 'Show more' : 'Show less'}</button>` : ''}
      <div class="meta">${meta}</div>
      ${report ? `<div class="agent-report report-${report.kind}" title="What ${e(agent?.title ?? 'the agent')} reported">${icon(report.kind === 'done' ? 'circleCheck' : 'agent')}<span>${e(report.text)}</span></div>` : ''}
    </div>
    ${below}
  </li>`
}

const EMPTY: Record<View, { title: string; detail: string }> = {
  open: { title: 'All done', detail: 'Nothing is open.' },
  done: { title: 'Nothing done yet', detail: 'To-dos you finish are listed here.' },
  all: { title: 'No to-dos', detail: 'Press + to add one.' },
  archived: { title: 'Nothing archived', detail: 'Done to-dos you put away are kept here.' }
}

export function list(
  state: UiState,
  now: number,
  agentKinds: readonly { value: string; label: string }[]
): string {
  const shown = visibleTodos(state, dayOf(now))
  if (shown.length > 0) {
    // Those that wait on the person lead, under a heading, when there are any.
    const waiting = shown.filter(needsYou).length
    const heading = (text: string, count?: number) =>
      `<li class="group-label" role="presentation">${text}${count === undefined ? '' : `<span class="count">${count}</span>`}</li>`
    const rows = shown.map((todo) => row(state, todo, now, agentKinds))
    return waiting === 0
      ? `<ul class="rows">${rows.join('')}</ul>`
      : `<ul class="rows">${heading('Needs you', waiting)}${rows.slice(0, waiting).join('')}${
          rows.length > waiting ? heading('Everything else') : ''
        }${rows.slice(waiting).join('')}</ul>`
  }
  const narrowed = inView(state).length > 0
  const nothing = listTodos(state).filter((todo) => todo.archivedAt === undefined).length === 0
  const empty = narrowed ? null : nothing && state.prefs.view !== 'archived' ? EMPTY.all : EMPTY[state.prefs.view]
  return `<div class="empty">
    ${icon(empty ? 'circleCheck' : 'search', 'empty-icon')}
    <div class="empty-title">${empty ? empty.title : 'No match'}</div>
    <div class="empty-detail">${empty ? empty.detail : 'No to-do matches the search and filters.'}</div>
  </div>`
}

export function toast(state: UiState): string {
  if (!state.toast) {
    return ''
  }
  const undo = state.toast.undo ? `<button class="text-button toast-undo" type="button" data-act="undo">Undo</button>` : ''
  return `<div class="toast ${state.toast.tone}" role="status"><span class="grow">${e(state.toast.text)}</span>${undo}${iconButton('toast-close', 'close', 'Dismiss')}</div>`
}
