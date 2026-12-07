// A CSS snippet for Obsidian, so the to-dos in a vault look as they do in the panel: due days as
// "Today", "Tomorrow" or "2d overdue" in the panel's colors, priorities as flags, projects as
// pills. Obsidian shows it in Reading view and in Tasks queries; the editor shows the raw line.
// Dates and priorities are marked by the Tasks plugin (its data attributes, see
// https://publish.obsidian.md/tasks/Advanced/Styling); project tags are styled without it.
// Colors are Obsidian's own variables, so the snippet follows the vault's theme.

/** The snippet's file name, in the vault's `.obsidian/snippets`; Obsidian lists it as "simple-todo". */
export const SNIPPET_FILE = 'simple-todo.css'

/** Open tasks: a due day is worth pointing out only while there is something left to do. */
const OPEN = '.task-list-item:is([data-task-status-type="TODO"], [data-task-status-type="IN_PROGRESS"])'

const DAYS = [1, 2, 3, 4, 5, 6, 7]

function dueLabel(attribute: string, label: string, tone: string): string {
  return `${OPEN} .task-due[data-task-due="${attribute}"] > span::after {
  content: "📅 ${label}";${tone}
}`
}

const RED = `
  color: var(--color-red);
  background: rgba(var(--color-red-rgb), 0.14);`
const ORANGE = `
  color: var(--color-orange);
  background: rgba(var(--color-orange-rgb), 0.14);`

export const OBSIDIAN_SNIPPET = `/* Simple Todo: to-dos in Obsidian as the Simple Todo panel in Orca shows them.
   Reading view and Tasks queries; dates and priorities need the Tasks plugin.
   Simple Todo writes this file again when asked to: to change it, edit a copy under another name. */

/* Due days of open to-dos, said as the panel says them. Further than a week, the date itself. */
${OPEN} .task-due[data-task-due]:not([data-task-due="future-far"]) > span {
  font-size: 0;
}

${OPEN} .task-due[data-task-due] > span::after,
${OPEN} .task-due[data-task-due="future-far"] > span {
  display: inline-block;
  padding: 0 7px;
  border-radius: 999px;
  background: var(--background-modifier-hover);
  color: var(--text-muted);
  font-size: var(--font-ui-smaller);
  line-height: 1.6;
}

${OPEN} .task-due[data-task-due="future-far"] > span::after {
  content: none;
}

${dueLabel('today', 'Today', ORANGE)}

${dueLabel('future-1d', 'Tomorrow', '')}

${DAYS.slice(1)
  .map((day) => dueLabel(`future-${day}d`, `In ${day} days`, ''))
  .join('\n\n')}

${DAYS.map((day) => dueLabel(`past-${day}d`, `${day}d overdue`, RED)).join('\n\n')}

${dueLabel('past-far', 'Overdue', RED)}

/* Priorities as the panel's flags. */
.task-priority[data-task-priority] > span {
  font-size: 0;
}

.task-priority[data-task-priority] > span::after {
  font-size: var(--font-ui-smaller);
  font-weight: 500;
}

.task-priority[data-task-priority="highest"] > span::after {
  content: "⚑ Urgent";
  color: var(--color-red);
}

.task-priority[data-task-priority="high"] > span::after {
  content: "⚑ High";
  color: var(--color-orange);
}

.task-priority[data-task-priority="medium"] > span::after {
  content: "⚑ Medium";
  color: var(--color-blue);
}

.task-priority[data-task-priority="low"] > span::after,
.task-priority[data-task-priority="lowest"] > span::after {
  content: "⚑ Low";
  color: var(--text-muted);
}

/* The day a to-do was done, quietly. */
.task-done > span {
  color: var(--text-faint);
  font-size: var(--font-ui-smaller);
}

/* Projects (#project/...) as pills, set apart from the other tags. */
a.tag[href^="#project/"],
a.tag[data-tag-name^="#project/"] {
  border: 1px solid var(--background-modifier-border);
  background: var(--background-modifier-hover);
  color: var(--text-muted);
}

a.tag[href^="#project/"]::before,
a.tag[data-tag-name^="#project/"]::before {
  content: "📁 ";
}
`
