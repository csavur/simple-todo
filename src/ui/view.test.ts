// The view is pure: each region is a string, checked here without a browser.
import { assert, test } from 'orca/testing'
import type { Todo } from '../core/types.ts'
import type { OrcaProject } from '../protocol.ts'
import { DEFAULT_PREFS, EMPTY_FORM, formOf, initialState, NEW_AGENT, startSend, withAgents, type UiState } from './state.ts'
import { matchSlash } from '../core/slash.ts'
import { dayOf } from '../core/todos.ts'
import { addDays } from '../core/transfer.ts'
import { agentStatus } from '../core/todos.ts'
import { ageOf, composer, filterPopover, header, isLong, list, listsPopover, slashMenu, summary, toast } from './view.ts'

const NOW = 10 * 24 * 60 * 60_000
const minutes = (n: number) => NOW - n * 60_000
const seed: Todo[] = [
  { id: 'a', text: 'Write docs', done: false, createdAt: minutes(5), project: 'orca' },
  { id: 'b', text: 'Ship it', done: true, createdAt: minutes(90), project: 'web' },
  { id: 'c', text: 'Fix **login**\n- [ ] repro', done: false, createdAt: minutes(3000), project: 'web', priority: 'urgent' },
  { id: 'd', text: '<img src=x onerror=alert(1)>', done: false, createdAt: minutes(0) }
]
const projects: OrcaProject[] = [
  {
    name: 'web',
    workspaces: [
      { id: 'web-main', kind: 'worktree', name: 'web', branch: 'main' },
      { id: 'web-fix', kind: 'worktree', name: 'fix-login', branch: 'fix-login' }
    ]
  }
]
const KINDS = [{ value: 'claude', label: 'Claude Code' }, { value: 'codex', label: 'Codex' }]

function stateOf(patch: Partial<UiState> = {}): UiState {
  return { ...initialState(), todos: seed, projects, ...patch }
}
const count = (html: string, needle: string) => html.split(needle).length - 1

test('ages are short', () => {
  assert.equal(ageOf(minutes(0), NOW), 'now')
  assert.equal(ageOf(minutes(5), NOW), '5m ago')
  assert.equal(ageOf(minutes(90), NOW), '1h ago')
  assert.equal(ageOf(minutes(3000), NOW), '2d ago')
})

test('the header counts open to-dos and lights the filter when it hides something', () => {
  const plain = header(stateOf(), NOW)
  assert.ok(plain.includes('3 open · 1 urgent'))
  assert.ok(plain.includes('data-act="lists-toggle" aria-expanded="false"'))
  assert.ok(plain.includes('<span class="truncate">Simple Todo</span>'))
  // Still called by the default name: the pencil shows all the time.
  assert.ok(plain.includes('<button class="title-edit unnamed" type="button" data-act="title-edit"'))
  assert.ok(plain.includes('aria-label="New to-do"'))
  assert.ok(plain.includes('data-act="search-toggle" title="Search" aria-label="Search" aria-expanded="false"'))
  assert.ok(header(stateOf({ searching: true }), NOW).includes('aria-label="Close search" aria-expanded="true"'))
  assert.ok(!plain.includes('data-on="true"'))
  assert.ok(!plain.includes('class="popover'))

  const filtered = header(stateOf({ prefs: { ...DEFAULT_PREFS, hiddenProjects: ['web'] }, popover: 'filter', adding: true }), NOW)
  assert.ok(filtered.includes('data-on="true"'))
  assert.ok(filtered.includes('class="popover filter-popover"'))
  assert.ok(filtered.includes('aria-label="Close"'))

  const late: Todo[] = [...seed, { id: 'o', text: 'Late', done: false, createdAt: NOW, due: addDays(dayOf(NOW), -3) }]
  assert.ok(header(stateOf({ todos: late }), NOW).includes('<span class="overdue">1 overdue</span>'))
})

test('the title is the name of the list shown, and becomes a text box while renaming', () => {
  const prefs = { ...DEFAULT_PREFS, lists: [{ id: 'default', title: 'Work <now>' }] }
  const named = stateOf({ prefs })
  assert.ok(header(named, NOW).includes('<span class="truncate">Work &lt;now&gt;</span>'))
  assert.ok(header(named, NOW).includes('<button class="title-edit" type="button"'))
  const renaming = header({ ...named, renaming: true }, NOW)
  assert.ok(renaming.includes('data-input="title" maxlength="40" aria-label="List name" value="Work &lt;now&gt;"'))
  assert.ok(!renaming.includes('data-act="lists-toggle"'))
})

test('the list menu switches lists, renames and deletes each one, and folds export and import', () => {
  const prefs = { ...DEFAULT_PREFS, lists: [...DEFAULT_PREFS.lists, { id: 'work', title: 'Work' }], list: 'default' }
  const todos: Todo[] = [...seed, { id: 'w', text: 'Work thing', done: false, createdAt: NOW, list: 'work' }]
  const html = listsPopover(stateOf({ todos, prefs }))
  assert.ok(html.includes('aria-checked="true" data-act="list-pick" data-value="default"'))
  assert.ok(html.includes('<span class="grow truncate">Simple Todo</span><span class="count">3</span>'))
  assert.ok(html.includes('<span class="grow truncate">Work</span><span class="count">1</span>'))
  // Any list can be renamed or deleted from the menu, not only the one shown; never the first list.
  assert.ok(html.includes('data-act="list-rename" title="Rename &quot;Work&quot;" aria-label="Rename &quot;Work&quot;" data-value="work"'))
  assert.ok(html.includes('data-act="list-delete" title="Delete &quot;Work&quot;" aria-label="Delete &quot;Work&quot;" data-value="work"'))
  assert.ok(html.includes('data-value="default"') && !html.includes('data-act="list-delete" title="Delete &quot;Simple Todo&quot;"'))
  // Export and import are folded into one item.
  assert.ok(html.includes('data-act="lists-more" aria-expanded="false"') && !html.includes('data-act="export-json"'))
  const more = listsPopover(stateOf({ todos, prefs, listsMore: true }))
  for (const act of ['export-markdown', 'export-json', 'import', 'copy-inbox']) {
    assert.ok(more.includes(`data-act="${act}"`), act)
  }
  // Deleting asks first, saying how many to-dos go with the list.
  const asking = listsPopover(stateOf({ todos, prefs, confirmList: 'work' }))
  assert.ok(asking.includes('Delete "Work" and its 1 to-do?'))
  assert.ok(asking.includes('data-act="list-delete-yes" data-value="work"'))
  assert.ok(header(stateOf({ popover: 'lists' }), NOW).includes('class="popover lists-popover"'))
  // With one list there is nothing to gather.
  assert.ok(!listsPopover(stateOf()).includes('data-act="list-all"'))
})

test('the list menu shows and sets each list\'s default project', () => {
  const prefs = (title: string, project?: string) => ({
    ...DEFAULT_PREFS,
    lists: [{ id: 'default', title, ...(project !== undefined ? { project } : {}) }]
  })
  // Each list's folder button says its default project, and opens the choice of it.
  const guessed = listsPopover(stateOf({ prefs: prefs('Web') }))
  assert.ok(guessed.includes('data-act="list-project-edit" title="Default project of &quot;Web&quot;: web (from the name)"'))
  assert.ok(guessed.includes('data-value="default"'))
  assert.ok(listsPopover(stateOf({ prefs: prefs('Errands') })).includes('Default project of &quot;Errands&quot;: the last one used'))
  assert.ok(listsPopover(stateOf({ prefs: prefs('Web', 'orca') })).includes('Default project of &quot;Web&quot;: orca'))

  const picking = listsPopover(stateOf({ prefs: prefs('Web', 'orca'), pickingListProject: 'default' }))
  assert.ok(picking.includes('New to-dos in "Web" start with'))
  assert.ok(!picking.includes('data-act="list-project-edit"'))
  assert.ok(picking.includes('aria-checked="true" data-act="list-project-pick" data-value="p:orca"'))
  assert.ok(picking.includes('aria-checked="false" data-act="list-project-pick" data-value="auto"'))
  assert.ok(picking.includes('data-value="none"') && picking.includes('data-act="list-project-cancel"'))
  // A default that no longer exists still shows.
  assert.ok(listsPopover(stateOf({ prefs: prefs('Web', 'gone'), pickingListProject: 'default' })).includes('data-value="p:gone"'))
})

test('All lists shows every list\'s to-dos, labelled, and asks which list a new one goes to', () => {
  const prefs = { ...DEFAULT_PREFS, lists: [...DEFAULT_PREFS.lists, { id: 'work', title: 'Work' }], list: 'work' }
  const todos: Todo[] = [...seed, { id: 'w', text: 'Work thing', done: false, createdAt: NOW, list: 'work' }]
  const one = listsPopover(stateOf({ todos, prefs }))
  assert.ok(one.includes('aria-checked="false" data-act="list-all" data-value=""'))
  assert.ok(one.includes('<span class="grow truncate">All lists</span><span class="count">4</span>'))

  const all = stateOf({ todos, prefs, allLists: true })
  const menu = listsPopover(all)
  assert.ok(menu.includes('aria-checked="true" data-act="list-all"'))
  assert.ok(menu.includes('aria-checked="false" data-act="list-pick" data-value="work"'))
  // Each list keeps its own rename and delete; what acts on the list shown waits until one is.
  assert.ok(menu.includes('data-act="list-delete" title="Delete &quot;Work&quot;"'))
  const more = listsPopover({ ...all, listsMore: true })
  for (const act of ['export-markdown', 'import']) {
    assert.ok(!more.includes(`data-act="${act}"`), act)
  }
  assert.ok(more.includes('data-act="export-json"') && more.includes('data-act="list-new"'))

  const top = header(all, NOW)
  assert.ok(top.includes('<span class="truncate">All lists</span>'))
  assert.ok(top.includes('4 open'))
  assert.ok(!top.includes('data-act="title-edit"'))

  const rows = list(all, NOW, KINDS)
  // Each card says which list it is in, first, and a click opens that list.
  assert.ok(rows.includes('class="meta-item list-chip" type="button" data-act="list-pick" data-value="work" data-tip="In the list Work: click to open it"'))
  assert.ok(rows.includes('data-value="default" data-tip="In the list Simple Todo: click to open it"'))
  assert.ok(!list(stateOf({ todos, prefs }), NOW, KINDS).includes('list-chip'))

  // The form asks which list, with the panel's own picker.
  const form = composer({ ...all, adding: true })
  assert.ok(form.includes('data-act="picker-toggle" data-value="list" data-scope="add" aria-haspopup="listbox" aria-expanded="false" aria-label="List: Work"'))
  const open = composer({ ...all, adding: true, picker: { field: 'list', scope: 'add' } })
  assert.ok(open.includes('aria-selected="true" data-act="pick-list" data-scope="add" data-value="work"'))
  assert.ok(open.includes('data-act="pick-list" data-scope="add" data-value="default"'))
  assert.ok(!composer(stateOf({ todos, prefs, adding: true })).includes('data-value="list"'))
})

test('the filter lists projects with tasks and every priority, ticked unless hidden', () => {
  const html = filterPopover(stateOf({ prefs: { ...DEFAULT_PREFS, hiddenProjects: ['web'], hiddenPriorities: ['low'] } }))
  assert.equal(count(html, 'data-act="filter-project"'), 3)
  assert.ok(html.includes('aria-checked="false" data-act="filter-project" data-value="web"'))
  assert.ok(html.includes('aria-checked="true" data-act="filter-project" data-value="orca"'))
  assert.ok(html.includes('aria-checked="true" data-act="filter-project" data-value=""'))
  assert.ok(html.includes('No project'))
  assert.equal(count(html, 'data-act="filter-priority"'), 5)
  assert.ok(html.includes('aria-checked="false" data-act="filter-priority" data-value="low"'))
  // With no tagged or untagged task there is no project group at all.
  assert.ok(!filterPopover(stateOf({ todos: [] })).includes('Projects'))
  // No to-do has a tag: no tag group. The due group is always there.
  assert.ok(!html.includes('data-act="filter-tag"'))
  assert.equal(count(html, 'data-act="filter-due"'), 5)
  assert.ok(html.includes('aria-checked="true" data-act="filter-due" data-value="any"'))
})

test('the filter offers tags, ticked only when chosen, and a due day', () => {
  const todos: Todo[] = [...seed, { id: 't', text: 'Tagged', done: false, createdAt: NOW, tags: ['bug', 'ui'] }]
  const html = filterPopover(stateOf({ todos, prefs: { ...DEFAULT_PREFS, tags: ['BUG'], due: 'week' } }))
  assert.ok(html.includes('aria-checked="true" data-act="filter-tag" data-value="bug"'))
  assert.ok(html.includes('aria-checked="false" data-act="filter-tag" data-value="ui"'))
  assert.ok(html.includes('#ui'))
  assert.ok(html.includes('aria-checked="true" data-act="filter-due" data-value="week"'))
})

test('the status dropdown names the current view, and lists all three with their counts', () => {
  const closed = summary(stateOf({ prefs: { ...DEFAULT_PREFS, view: 'done' } }), NOW)
  assert.ok(closed.includes('data-act="view-toggle" aria-expanded="false"'))
  assert.ok(closed.includes('>Done<span class="count">1</span>'))
  assert.ok(!closed.includes('view-popover'))

  const open = summary(stateOf({ popover: 'view' }), NOW)
  assert.ok(open.includes('class="popover view-popover"'))
  assert.ok(open.includes('aria-checked="true" data-act="tab" data-value="open"'))
  assert.ok(open.includes('<span class="grow">Done</span><span class="count">1</span>'))
  assert.ok(open.includes('<span class="grow">All</span><span class="count">4</span>'))
  assert.ok(open.includes('<span class="grow">Archived</span><span class="count">0</span>'))
})

test('the summary counts what shows and offers to clear done tasks in view', () => {
  const open = summary(stateOf(), NOW)
  assert.ok(open.includes('>Open<span class="count">3</span>'))
  assert.ok(!open.includes('Clear done'))

  const all = stateOf({ prefs: { ...DEFAULT_PREFS, view: 'all' } })
  assert.ok(summary(all, NOW).includes('data-act="clear-ask"'))
  assert.ok(summary(all, NOW).includes('data-act="archive-done"'))
  // Archived to-dos are already put away: nothing to clear from there.
  const put: Todo[] = [{ id: 'z', text: 'Old', done: true, createdAt: NOW, archivedAt: NOW }]
  assert.ok(!summary(stateOf({ todos: put, prefs: { ...DEFAULT_PREFS, view: 'archived' } }), NOW).includes('clear-ask'))
  const asking = summary({ ...all, confirmClear: true }, NOW)
  assert.ok(asking.includes('Delete 1 done?') && asking.includes('data-act="clear-yes"'))
  // The count is what is listed, so a search narrows it.
  assert.ok(summary(stateOf({ search: 'docs' }), NOW).includes('>Open<span class="count">1</span>'))

  const sorting = summary(stateOf({ popover: 'sort', prefs: { ...DEFAULT_PREFS, sort: 'newest' } }), NOW)
  assert.ok(sorting.includes('aria-checked="true" data-act="sort" data-value="newest"'))
  assert.ok(sorting.includes('data-act="sort" data-value="manual"'))
  assert.ok(sorting.includes('data-act="sort" data-value="due"'))
})

test('the composer shows only when adding, with the draft in it', () => {
  assert.equal(composer(stateOf()), '')
  const html = composer(stateOf({ adding: true, draft: { ...EMPTY_FORM, text: 'a <b>', project: 'web', priority: 'high' } }))
  assert.ok(html.includes('>a &lt;b&gt;</textarea>'))
  assert.ok(html.includes('placeholder="Title, e.g. Fix the login redirect&#10;Details or a checklist. Type / for formatting."'))
  // Closed pickers show the choice, with its color.
  assert.ok(html.includes('data-act="picker-toggle" data-value="project" data-scope="add" aria-haspopup="listbox" aria-expanded="false" aria-label="Project: web"'))
  assert.ok(html.includes('aria-label="Priority: High"><span class="dot priority-high lead" aria-hidden="true"></span><span class="grow truncate">High</span>'))
  assert.ok(!html.includes('role="listbox"'))
  // Open, a picker lists its choices, each with its dot, the current one ticked.
  const prefs = { ...DEFAULT_PREFS, projectColors: { web: 'green' as const } }
  const draft = { ...EMPTY_FORM, text: 'x', project: 'web', priority: 'high' as const }
  const projectsOpen = composer(stateOf({ adding: true, prefs, draft, picker: { field: 'project', scope: 'add' } }))
  assert.ok(projectsOpen.includes('class="popover picker-popover" role="listbox" aria-label="Project"'))
  assert.ok(projectsOpen.includes('role="option" aria-selected="true" data-act="pick-project" data-scope="add" data-value="p:web"><span class="tick">'))
  assert.ok(projectsOpen.includes('<span class="dot pc-green lead" aria-hidden="true"></span><span class="grow truncate">web</span>'))
  assert.ok(projectsOpen.includes('data-value="none"') && projectsOpen.includes('data-value="other"'))
  const prioritiesOpen = composer(stateOf({ adding: true, draft, picker: { field: 'priority', scope: 'add' } }))
  assert.equal(count(prioritiesOpen, 'data-act="pick-priority"'), 5)
  assert.ok(prioritiesOpen.includes('aria-selected="true" data-act="pick-priority" data-scope="add" data-value="high"'))
  // A picker of the editor stays shut in the new-task form.
  assert.ok(!composer(stateOf({ adding: true, draft, picker: { field: 'priority', scope: 'edit' } })).includes('role="listbox"'))
  assert.ok(html.includes('data-act="form-submit" data-scope="add" >Add</button>'))
  assert.ok(html.includes('data-input="tags" data-scope="add"'))
  assert.ok(html.includes('class="field date unset" type="date" data-input="due" data-scope="add"'))
  const filled = composer(stateOf({ adding: true, draft: { ...EMPTY_FORM, text: 'x', tags: 'bug, "ui"', due: '2026-03-09' } }))
  assert.ok(filled.includes('value="bug, &quot;ui&quot;"'))
  assert.ok(filled.includes('class="field date" type="date" data-input="due" data-scope="add" aria-label="Due day" value="2026-03-09"'))
  assert.ok(composer(stateOf({ adding: true })).includes('data-scope="add" disabled>Add</button>'))
})

test('a form offers a hand-typed project, keeps a vanished one, and previews', () => {
  const custom = composer(stateOf({ adding: true, draft: { ...EMPTY_FORM, text: 'x', custom: true, customProject: 'err"ands' } }))
  assert.ok(custom.includes('aria-label="Project: Other name…"'))
  assert.ok(custom.includes('data-input="customProject" data-scope="add"'))
  assert.ok(custom.includes('value="err&quot;ands"'))

  const vanished = composer(stateOf({ adding: true, draft: { ...EMPTY_FORM, text: 'x', project: 'gone' } }))
  assert.ok(vanished.includes('aria-label="Project: gone"'))
  assert.ok(composer(stateOf({ adding: true, draft: { ...EMPTY_FORM, text: 'x', project: 'gone' }, picker: { field: 'project', scope: 'add' } })).includes('aria-selected="true" data-act="pick-project" data-scope="add" data-value="p:gone"'))

  const preview = composer(stateOf({ adding: true, draft: { ...EMPTY_FORM, text: '**b**', preview: true } }))
  assert.ok(preview.includes('<strong>b</strong>') && !preview.includes('<textarea'))
})

test('rows show the task as Markdown, escaped, with its priority, project and age', () => {
  const html = list(stateOf(), NOW, KINDS)
  assert.equal(count(html, '<li class="row'), 3)
  // Most pressing first.
  assert.ok(html.indexOf('data-id="c"') < html.indexOf('data-id="a"'))
  assert.ok(html.includes('<strong>login</strong>'))
  assert.ok(html.includes('data-act="box" data-box="0" data-id="c"'))
  // The row carries its priority, which colours its left edge.
  assert.ok(html.includes('<li class="row priority-urgent" data-id="c">') && html.includes('Urgent'))
  assert.ok(html.includes('2d ago') && html.includes('5m ago'))
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'))
  assert.ok(!html.includes('<img'))
  assert.ok(html.includes('aria-label="Mark done &quot;Write docs&quot;"'))
  // Each row has a handle to drag it by.
  assert.equal(count(html, 'draggable="true"'), 3)
  assert.ok(html.includes('data-drag="a"'))
  assert.ok(html.includes('aria-label="Re-order &quot;Write docs&quot;: drag, or press the up and down arrow keys"'))
})

test('a done row can be reopened', () => {
  const html = list(stateOf({ prefs: { ...DEFAULT_PREFS, view: 'done' } }), NOW, KINDS)
  assert.ok(html.includes('<li class="row priority-none done"'))
  assert.ok(html.includes('aria-label="Reopen &quot;Ship it&quot;"'))
  // Only an open to-do has a button to send it to an agent.
  assert.ok(!html.includes('data-act="send"'))
})

test('an open row has a button to send it to an agent, pressed while sending', () => {
  const html = list(stateOf({}), NOW, KINDS)
  assert.ok(html.includes('aria-label="Send &quot;Write docs&quot; to an agent" data-id="a" aria-expanded="false"'))
  assert.equal(count(html, 'data-act="send"'), 3)
  const sending = list(stateOf({ row: { kind: 'send', id: 'c', send: startSend(projects, seed[2]) } }), NOW, KINDS)
  assert.ok(sending.includes('data-act="send" title="Send &quot;Fix login&quot; to an agent" aria-label="Send &quot;Fix login&quot; to an agent" data-id="c" aria-expanded="true"'))
})

test('a row\'s menu offers its actions, and opening the project only for an Orca project', () => {
  const web = list(stateOf({ row: { kind: 'menu', id: 'c' } }), NOW, KINDS)
  for (const act of ['send', 'edit', 'jump', 'move-up', 'move-down', 'archive', 'delete']) {
    assert.ok(web.includes(`data-act="${act}" data-id="c"`), act)
  }
  // "orca" is a name typed by hand: there is nothing to open.
  const typed = list(stateOf({ row: { kind: 'menu', id: 'a' } }), NOW, KINDS)
  assert.ok(typed.includes('data-act="edit" data-id="a"') && !typed.includes('data-act="jump"'))
  // Moving to another list is only offered when there is one.
  assert.ok(!typed.includes('data-act="move-list"'))
  const prefs = { ...DEFAULT_PREFS, lists: [...DEFAULT_PREFS.lists, { id: 'work', title: 'Work' }] }
  assert.ok(list(stateOf({ prefs, row: { kind: 'menu', id: 'a' } }), NOW, KINDS).includes('data-act="move-list" data-id="a"'))
  const moving = list(stateOf({ prefs, row: { kind: 'move', id: 'a' } }), NOW, KINDS)
  assert.ok(moving.includes('data-act="move-to" data-id="a" data-value="work"'))
  assert.ok(!moving.includes('data-value="default"'))
})

test('a row can be edited in place, asked about before deleting, and offer its workspaces', () => {
  const editing = list(stateOf({ row: { kind: 'edit', id: 'c', form: formOf(seed[2]) } }), NOW, KINDS)
  assert.ok(editing.includes('<li class="row editing priority-urgent" data-id="c">'))
  assert.ok(editing.includes('data-input="text" data-scope="edit"'))
  assert.ok(editing.includes('aria-label="Priority: Urgent"'))
  assert.ok(editing.includes('>Save</button>'))

  const deleting = list(stateOf({ row: { kind: 'delete', id: 'a' } }), NOW, KINDS)
  assert.ok(deleting.includes('Delete this to-do?') && deleting.includes('data-act="delete-yes" data-id="a"'))

  const jumping = list(stateOf({ row: { kind: 'jump', id: 'c' } }), NOW, KINDS)
  assert.ok(jumping.includes('data-act="open-workspace" data-value="|web-fix"'))
  assert.ok(jumping.includes('web (main)'))
})

test('the agent button pops up the running agents and a new one to start', () => {
  const start = startSend(projects, seed[2])
  const loading = list(stateOf({ row: { kind: 'send', id: 'c', send: start } }), NOW, KINDS)
  assert.ok(loading.includes('class="popover row-popover send-popover"') && loading.includes('Looking for agents'))

  const agents = [{ terminalId: 't1', title: 'Fix login', agent: 'codex', workspaceId: 'web-fix' }]
  const send = withAgents(projects, start, agents, seed[2])
  const running = list(stateOf({ row: { kind: 'send', id: 'c', send } }), NOW, KINDS)
  // The popup sits with the card's buttons, not under the card.
  assert.ok(/class="row-actions anchor">[\s\S]*send-popover[\s\S]*<\/div>\s*<\/li>/.test(running))
  assert.ok(running.includes('data-act="send-to" data-id="c" data-value="|t1" >'))
  assert.ok(running.includes('codex · web / fix-login'))
  assert.ok(running.includes('<option value="|web-main" selected>'))
  assert.ok(running.includes('<option value="claude" selected>Claude Code</option>'))
  assert.ok(running.includes('data-act="send-to" data-id="c" data-value="new" >Start a new agent</button>'))

  assert.ok(running.includes('Send to an agent in web'))
  const idle = list(stateOf({ row: { kind: 'send', id: 'c', send: { ...send, agents: [] } } }), NOW, KINDS)
  assert.ok(idle.includes('No agent is running in web.'))
  // A to-do without an Orca project can go anywhere.
  const loose = list(stateOf({ row: { kind: 'send', id: 'd', send: { ...startSend(projects, seed[3]), agents: [] } } }), NOW, KINDS)
  assert.ok(loose.includes('>Send to an agent<') && loose.includes('No agent is running.'))
  const nowhere = list(stateOf({ projects: [], row: { kind: 'send', id: 'c', send: { ...send, agents: [] } } }), NOW, KINDS)
  assert.ok(nowhere.includes('no workspace') && !nowhere.includes('data-value="new"'))

  const busy = list(stateOf({ row: { kind: 'send', id: 'c', send: { ...send, target: '|t1', busy: true } } }), NOW, KINDS)
  assert.ok(busy.includes('data-value="|t1" disabled>') && busy.includes('Sending…'))
  assert.ok(busy.includes('data-value="new" disabled>Start a new agent'))
  const starting = list(stateOf({ row: { kind: 'send', id: 'c', send: { ...send, target: NEW_AGENT, busy: true } } }), NOW, KINDS)
  assert.ok(starting.includes('disabled>Starting…'))
})

test('a card shows tags, the due day, progress on its task boxes, and where it was sent', () => {
  const todos: Todo[] = [
    {
      id: 'x',
      text: 'Release\n- [x] tag\n- [ ] build\n- [ ] publish',
      done: false,
      createdAt: NOW,
      tags: ['rel<1>'],
      due: addDays(dayOf(NOW), 1),
      agent: { terminalId: 't1', title: 'Fix <it>', sentAt: NOW, state: 'working', started: true }
    },
    { id: 'y', text: 'From inbox', done: false, createdAt: NOW, due: addDays(dayOf(NOW), -2), origin: 'agent', agent: { terminalId: 't2', title: 'Idle', sentAt: NOW, state: 'done' } }
  ]
  const html = list(stateOf({ todos }), NOW, KINDS)
  assert.ok(html.includes('data-act="tag" data-value="rel&lt;1&gt;"'))
  assert.ok(html.includes('#rel&lt;1&gt;</button>'))
  assert.ok(html.includes('class="meta-item due due-soon"') && html.includes('Tomorrow'))
  assert.ok(html.includes('class="meta-item due due-overdue"') && html.includes('2d overdue'))
  assert.ok(html.includes('title="1 of 3 done"') && html.includes('style="width:33%"') && html.includes('1/3'))
  // A click on the agent goes to it.
  assert.ok(html.includes('class="meta-item agent agent-working" type="button" data-act="agent-open" data-id="x" data-tip="Go to Fix &lt;it&gt;"'))
  assert.ok(html.includes('<span class="agent-state">working</span>'))
  // An agent that was idle when it got the to-do is not reported as finished.
  assert.ok(html.includes('class="meta-item agent" type="button" data-act="agent-open" data-id="y" data-tip="Go to Idle"'))
  assert.ok(html.includes('from an agent'))
})

test('a project shows with its color, which the card menu changes', () => {
  const prefs = { ...DEFAULT_PREFS, projectColors: { web: 'violet' as const } }
  const html = list(stateOf({ prefs }), NOW, KINDS)
  assert.ok(html.includes('<span class="meta-item project"><span class="dot pc-violet " aria-hidden="true"></span><span class="truncate">web</span></span>'))
  // A project without a stored color yet is gray.
  assert.ok(html.includes('<span class="dot pc-gray " aria-hidden="true"></span><span class="truncate">orca</span>'))
  assert.ok(list(stateOf({ prefs, row: { kind: 'menu', id: 'c' } }), NOW, KINDS).includes('data-act="color-pick" data-id="c"'))
  // No project, no color to pick.
  assert.ok(!list(stateOf({ prefs, row: { kind: 'menu', id: 'd' } }), NOW, KINDS).includes('data-act="color-pick"'))
  const picking = list(stateOf({ prefs, row: { kind: 'color', id: 'c' } }), NOW, KINDS)
  assert.ok(picking.includes('Color for web'))
  assert.ok(picking.includes('role="radio" aria-checked="true" data-act="project-color" data-id="c" data-value="violet"'))
  assert.equal(count(picking, 'data-act="project-color"'), 8)
})

test('the header shows the list\'s progress, each part counted in words', () => {
  const link = { terminalId: 't1', title: 'Fix', sentAt: NOW, started: true }
  const todos: Todo[] = [
    ...seed,
    { id: 'w', text: 'Works', done: false, createdAt: NOW, agent: { ...link, state: 'working' } },
    { id: 'n', text: 'Waits', done: false, createdAt: NOW, agent: { ...link, state: 'blocked' } }
  ]
  const html = header(stateOf({ todos }), NOW)
  assert.ok(html.includes('role="img" aria-label="1 of 6 done, 17%: 1 done, 1 working, 1 needs you, 3 to do"'))
  assert.ok(html.includes('class="progress-part part-done" style="flex-grow:1" data-tip="1 done"'))
  assert.ok(html.includes('class="progress-part part-open" style="flex-grow:3" data-tip="3 to do"'))
  assert.ok(html.includes('1 of 6 done · 17%'))
  // A part with nothing in it is left out; an empty list has no bar.
  assert.ok(!header(stateOf(), NOW).includes('part-working'))
  assert.ok(!header(stateOf({ todos: [] }), NOW).includes('list-progress'))
})

test('a card takes the color picked from its menu', () => {
  const todos: Todo[] = [{ id: 'k', text: 'Tinted', done: false, createdAt: NOW, color: 'aqua' }, { id: 'p', text: 'Plain', done: false, createdAt: NOW }]
  const html = list(stateOf({ todos }), NOW, KINDS)
  assert.ok(html.includes('<li class="row priority-none cc-aqua" data-id="k">'))
  assert.ok(html.includes('<li class="row priority-none" data-id="p">'))
  assert.ok(list(stateOf({ todos, row: { kind: 'menu', id: 'p' } }), NOW, KINDS).includes('data-act="card-color-pick" data-id="p"'))
  const picking = list(stateOf({ todos, row: { kind: 'card-color', id: 'k' } }), NOW, KINDS)
  assert.equal(count(picking, 'data-act="card-color"'), 8)
  assert.ok(picking.includes('aria-checked="true" data-act="card-color" data-id="k" data-value="aqua"'))
  assert.ok(picking.includes('aria-checked="false" data-act="card-color" data-id="k" data-value=""'))
})

test('to-dos whose agent waits on the person lead the list under a heading', () => {
  const link = { terminalId: 't1', title: 'Fix', sentAt: NOW, started: true, state: 'blocked' as const }
  const todos: Todo[] = [...seed, { id: 'w', text: 'Waits', done: false, createdAt: NOW, agent: link }]
  const html = list(stateOf({ todos }), NOW, KINDS)
  assert.ok(html.startsWith('<ul class="rows"><li class="group-label" role="presentation">Needs you<span class="count">1</span></li><li class="row'))
  assert.ok(html.indexOf('data-id="w"') < html.indexOf('Everything else'))
  assert.ok(!list(stateOf(), NOW, KINDS).includes('group-label'))
})

test('a card shows its address to copy, and chips for the issues, pull requests and pages it names', () => {
  const todos: Todo[] = [
    {
      id: 'x',
      ref: 'WEB-12',
      text: 'Fix it, see acme/web#42 and https://github.com/acme/web/pull/7 or [docs](https://www.example.com/a?b=1&c=2)\n`not/this#1`',
      done: false,
      createdAt: NOW
    }
  ]
  const html = list(stateOf({ todos }), NOW, KINDS)
  assert.ok(html.includes('class="meta-item ref" type="button" data-act="copy-ref" data-value="WEB-12" data-tip="WEB-12 is this to-do&#39;s address: it never changes, so you and agents can name the to-do by it. Click to copy it." aria-label="Copy the address WEB-12">WEB-12</button>'))
  assert.ok(html.includes('data-href="https://github.com/acme/web/issues/42"'))
  assert.ok(html.includes('<span class="truncate">acme/web#42</span>'))
  assert.ok(html.includes('<span class="truncate">acme/web#7</span>'))
  assert.ok(html.includes('<span class="truncate">example.com</span>'))
  assert.ok(!html.includes('not/this#1</span>'))
  // The menu copies the to-do for an agent.
  assert.ok(list(stateOf({ todos, row: { kind: 'menu', id: 'x' } }), NOW, KINDS).includes('data-act="copy-handoff" data-id="x"'))
})

test('a card says what its agent reported, and asks for a review when it stopped without a word', () => {
  const link = { terminalId: 't1', title: 'Fixer', sentAt: NOW, started: true }
  const sent = (agent: Todo['agent'], done = false): Todo => ({ id: 'a', text: 'Fix it', done, createdAt: NOW, agent })
  const status = (agent: Todo['agent'], done = false) => agentStatus(sent(agent, done))

  assert.equal(status(undefined), null)
  assert.equal(status({ ...link, started: false }), null)
  assert.deepEqual(status({ ...link, state: 'working' }), { label: 'working', tone: 'working' })
  assert.deepEqual(status({ ...link, state: 'blocked' }), { label: 'needs you', tone: 'blocked' })
  // Stopped: the person checks, unless they already ticked it.
  assert.deepEqual(status({ ...link, state: 'done' }), { label: 'review', tone: 'review' })
  // Ticked, it is no longer followed: an old state says nothing, only the agent's own report does.
  assert.equal(status({ ...link, state: 'done' }, true), null)
  assert.equal(status({ ...link, state: 'working' }, true), null)
  assert.deepEqual(status({ ...link, state: 'working', report: { kind: 'done', text: 'ok', at: NOW } }, true), { label: 'reported done', tone: 'done' })
  // Orca's "waiting" waits on the person, as "blocked" does.
  assert.deepEqual(status({ ...link, state: 'waiting' }), { label: 'needs you', tone: 'blocked' })
  assert.equal(status({ ...link, started: false, state: 'done' }), null)
  // The agent's report says more than its terminal.
  const done = { kind: 'done' as const, text: 'Fixed <it>', at: NOW }
  const stuck = { kind: 'stuck' as const, text: 'Needs the key', at: NOW }
  assert.deepEqual(status({ ...link, state: 'done', report: done }), { label: 'reported done', tone: 'done' })
  assert.deepEqual(status({ ...link, state: 'done', report: stuck }), { label: 'stuck', tone: 'blocked' })
  // Answered and back at work.
  assert.deepEqual(status({ ...link, state: 'working', report: stuck }), { label: 'working', tone: 'working' })
  // How Orca says the run ended.
  assert.deepEqual(status({ ...link, state: 'done', outcome: 'failure' }), { label: 'failed', tone: 'failed' })
  assert.deepEqual(status({ ...link, state: 'done', outcome: 'interruption' }), { label: 'stopped', tone: 'stopped' })
  assert.deepEqual(status({ ...link, state: 'done', outcome: 'cancellation' }), { label: 'stopped', tone: 'stopped' })
  assert.deepEqual(status({ ...link, state: 'done', outcome: 'success' }), { label: 'review', tone: 'review' })
  assert.deepEqual(status({ ...link, state: 'done', outcome: 'failure', report: done }), { label: 'reported done', tone: 'done' })

  const html = list(stateOf({ todos: [sent({ ...link, state: 'done', report: done }, false)] }), NOW, KINDS)
  assert.ok(html.includes('class="agent-report report-done" title="What Fixer reported"'))
  assert.ok(html.includes('<span>Fixed &lt;it&gt;</span>'))
  const review = list(stateOf({ todos: [sent({ ...link, state: 'done' })] }), NOW, KINDS)
  assert.ok(review.includes('agent-review') && review.includes('It stopped without reporting') && !review.includes('agent-report'))
})

test('a long to-do is folded until it is opened', () => {
  const long = Array.from({ length: 12 }, (_, i) => `line ${i}`).join('\n')
  assert.equal(isLong(long), true)
  assert.equal(isLong('short'), false)
  assert.equal(isLong('x'.repeat(600)), true)
  const todos: Todo[] = [{ id: 'l', text: long, done: false, createdAt: NOW }]
  const folded = list(stateOf({ todos }), NOW, KINDS)
  assert.ok(folded.includes('<div class="md folded">') && folded.includes('>Show more</button>'))
  const opened = list(stateOf({ todos, expanded: ['l'] }), NOW, KINDS)
  assert.ok(opened.includes('<div class="md">') && opened.includes('>Show less</button>'))
  assert.ok(!list(stateOf(), NOW, KINDS).includes('data-act="fold"'))
})

test('an archived to-do can only be restored or deleted', () => {
  const todos: Todo[] = [{ id: 'z', text: '- [ ] Old', done: true, createdAt: NOW, archivedAt: NOW }]
  const prefs = { ...DEFAULT_PREFS, view: 'archived' as const }
  const html = list(stateOf({ todos, prefs, row: { kind: 'menu', id: 'z' } }), NOW, KINDS)
  assert.ok(html.includes('data-act="restore" data-id="z"') && html.includes('data-act="delete" data-id="z"'))
  assert.ok(!html.includes('data-act="edit"') && !html.includes('data-act="done"') && !html.includes('draggable'))
  // Its task boxes are read-only.
  assert.ok(html.includes('disabled'))
  assert.ok(list(stateOf({ prefs }), NOW, KINDS).includes('Nothing archived'))
})

test('empty states say why nothing shows', () => {
  assert.ok(list(stateOf({ todos: [] }), NOW, KINDS).includes('No to-dos'))
  assert.ok(list(stateOf({ todos: [seed[1]] }), NOW, KINDS).includes('All done'))
  assert.ok(list(stateOf({ todos: [seed[0]], prefs: { ...DEFAULT_PREFS, view: 'done' } }), NOW, KINDS).includes('Nothing done yet'))
  assert.ok(list(stateOf({ search: 'zzz' }), NOW, KINDS).includes('No match'))
})

test('the slash menu lists the matching commands and marks the current one', () => {
  const html = slashMenu(matchSlash('list'), 1)
  assert.equal(count(html, 'class="menu-item slash-item"'), 3)
  assert.ok(html.includes('aria-selected="true" data-slash="1"'))
  assert.ok(html.includes('Numbered list') && html.includes('- [ ]'))
  assert.ok(slashMenu([], 0).includes('No match'))
})

test('the toast shows a message, escaped', () => {
  assert.equal(toast(stateOf()), '')
  const html = toast(stateOf({ toast: { tone: 'danger', text: 'a <b>' } }))
  assert.ok(html.includes('class="toast danger"') && html.includes('a &lt;b&gt;'))
  assert.ok(!html.includes('data-act="undo"'))
  assert.ok(toast(stateOf({ toast: { tone: 'neutral', text: 'Deleted.', undo: [] } })).includes('data-act="undo">Undo</button>'))
})

test('the list menu shows whether agents can add to-dos, and turns it on and off', () => {
  const off = listsPopover(stateOf({}))
  assert.ok(off.includes('role="menuitemcheckbox" aria-checked="false" data-act="skill-toggle"'))
  assert.ok(off.includes('<span>Let agents add to-dos</span><span class="menu-sub truncate">Off</span>'))
  const on = listsPopover(stateOf({ agentSkill: true }))
  assert.ok(on.includes('aria-checked="true" data-act="skill-toggle"'))
  assert.ok(on.includes('<span class="menu-sub truncate">On</span>'))
  const removed = listsPopover(stateOf({ agentSkill: true, skillRemoved: true }))
  assert.ok(removed.includes('On, but you deleted the skill'))
  assert.ok(removed.includes('title="Turn off and on again to put the skill back"'))
  // Removed while off says nothing: turning it on installs it.
  assert.ok(listsPopover(stateOf({ skillRemoved: true })).includes('<span class="menu-sub truncate">Off</span>'))
})

test('the list menu shows the vault folder, and a box to set it', () => {
  const off = listsPopover(stateOf({}))
  assert.ok(off.includes('data-act="vault-edit"'))
  assert.ok(off.includes('<span class="menu-sub truncate">Off</span>'))
  const on = listsPopover(stateOf({ vaultFolder: 'D:\\Vault\\<To-dos>' }))
  assert.ok(on.includes('D:\\Vault\\&lt;To-dos&gt;'))
  const editing = listsPopover(stateOf({ vaultFolder: 'D:\\Vault', editingVault: true }))
  assert.ok(editing.includes('data-input="vault" value="D:\\Vault"'))
  assert.ok(editing.includes('placeholder="D:\\Obsidian\\Vault\\To-dos"'))
  assert.ok(editing.includes('data-act="vault-save"'))
  assert.ok(!editing.includes('data-act="vault-edit"'))
})
