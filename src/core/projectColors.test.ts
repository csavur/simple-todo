import { assert, test } from 'orca/testing'
import type { Todo } from './types.ts'
import { colorOf, NO_COLOR, parseProjectColors, PROJECT_COLORS, withProjectColors } from './projectColors.ts'

const todo = (id: string, createdAt: number, project?: string): Todo => ({ id, text: id, done: false, createdAt, ...(project ? { project } : {}) })

test('gives projects colors in a fixed order, oldest project first, and keeps them', () => {
  const list = [todo('b', 2, 'api'), todo('a', 1, 'Web'), todo('c', 3), todo('d', 4, 'web')]
  const colors = withProjectColors({}, list)
  assert.deepEqual(colors, { web: 'blue', api: 'orange' })
  assert.equal(colorOf(colors, 'WEB'), 'blue')
  assert.equal(withProjectColors(colors, list), colors)

  // A project that empties keeps its color; the next new one takes the first free color.
  const later = withProjectColors({ web: 'blue', api: 'aqua' }, [todo('e', 5, 'docs')])
  assert.equal(later.docs, 'orange')
})

test('past the last color a project is gray, and a stored color is checked', () => {
  const many = Array.from({ length: PROJECT_COLORS.length + 1 }, (_, i) => todo(String(i), i, `p${i}`))
  const colors = withProjectColors({}, many)
  assert.deepEqual(Object.values(colors), [...PROJECT_COLORS, NO_COLOR])
  assert.equal(colorOf(colors, 'unknown'), NO_COLOR)
  assert.deepEqual(parseProjectColors({ web: 'blue', api: 'red', '': 'blue', x: 3 }), { web: 'blue' })
  assert.deepEqual(parseProjectColors(null), {})
})
