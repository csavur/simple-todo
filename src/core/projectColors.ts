// A color for each project, for the dot beside its name. Colors are handed out in a fixed order,
// as projects first get to-dos, and kept: a project's color never changes because another one
// came or went. The order puts the hues easiest to tell apart first, so a person with a few
// projects gets well-separated ones; red is left out, as it already means urgent and failed. A
// project past the last color is gray until one is picked for it. The project's name always
// shows beside its dot, so no project is told by color alone.
import { HUE_LABELS, HUES, type Hue } from './palette.ts'
import type { Todo } from './types.ts'

/** In the order they are handed out (see core/palette.ts). */
export const PROJECT_COLORS = HUES
/** For a project past the last color, or one set to no color. */
export const NO_COLOR = 'gray'
export type ProjectColor = Hue | typeof NO_COLOR

export const COLOR_LABELS: Record<ProjectColor, string> = { ...HUE_LABELS, gray: 'Gray' }

/** A project's name to its color, by the name lower-cased. */
export type ProjectColors = Record<string, ProjectColor>

export function isProjectColor(value: unknown): value is ProjectColor {
  return value === NO_COLOR || (PROJECT_COLORS as readonly unknown[]).includes(value)
}

/** What storage holds, as colors: anything malformed is dropped. */
export function parseProjectColors(value: unknown): ProjectColors {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).filter(([name, color]) => name && isProjectColor(color)))
    : {}
}

export function colorOf(colors: ProjectColors, project: string): ProjectColor {
  return colors[project.toLowerCase()] ?? NO_COLOR
}

/**
 * Gives each project of the list that has no color the first one no project has, oldest
 * project first; once all are taken, gray. Answers the same object when nothing changes.
 */
export function withProjectColors(colors: ProjectColors, todos: readonly Todo[]): ProjectColors {
  const oldestFirst = [...todos].sort((a, b) => a.createdAt - b.createdAt)
  const missing = [...new Set(oldestFirst.flatMap((todo) => (todo.project ? [todo.project.toLowerCase()] : [])))].filter(
    (project) => !(project in colors)
  )
  if (missing.length === 0) {
    return colors
  }
  const taken = new Set(Object.values(colors))
  const free = PROJECT_COLORS.filter((color) => !taken.has(color))
  const next = { ...colors }
  for (const project of missing) {
    next[project] = free.shift() ?? NO_COLOR
  }
  return next
}
