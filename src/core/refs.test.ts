import { assert, test } from 'orca/testing'
import type { Todo } from './types.ts'
import { findTodo, NO_PROJECT_PREFIX, parseRefState, prefixCandidates, withRefs } from './refs.ts'

const todo = (id: string, createdAt: number, extra: Partial<Todo> = {}): Todo => ({ id, text: id, done: false, createdAt, ...extra })
const EMPTY = { prefixes: {}, next: {} }

test('a project\'s prefix is its initials, or the start of a one-word name', () => {
  assert.equal(prefixCandidates('web')[0], 'WEB')
  assert.equal(prefixCandidates('simple-todo')[0], 'ST')
  assert.equal(prefixCandidates('Code Buddy')[0], 'CB')
  assert.equal(prefixCandidates('orcaPlugins')[0], 'OP')
  assert.equal(prefixCandidates('--')[0], 'PRJ')
  assert.ok(!prefixCandidates('todo-app-done-overflow').includes(NO_PROJECT_PREFIX))
  assert.ok(prefixCandidates('x').every((prefix) => prefix.length >= 2 && prefix.length <= 4))
})

test('gives each to-do an address, oldest first, and never a number twice', () => {
  const list = [todo('b', 2, { project: 'web' }), todo('a', 1, { project: 'web' }), todo('c', 3), todo('d', 4, { project: 'Web' })]
  const first = withRefs(list, EMPTY)
  assert.deepEqual(first.todos.map((t) => [t.id, t.ref]), [['b', 'WEB-2'], ['a', 'WEB-1'], ['c', 'TODO-1'], ['d', 'WEB-3']])
  assert.deepEqual(first.state, { prefixes: { web: 'WEB' }, next: { WEB: 4, TODO: 2 } })
  assert.equal(first.changed, true)

  // Nothing new: nothing changes.
  const again = withRefs(first.todos, first.state)
  assert.equal(again.changed, false)

  // The newest is deleted; its number is not given again.
  const after = withRefs([...first.todos.slice(0, 3), todo('e', 5, { project: 'web' })], first.state)
  assert.equal(after.todos[3].ref, 'WEB-4')
  // A to-do that moves to another project keeps its address.
  assert.equal(withRefs([{ ...after.todos[0], project: 'api' }], after.state).todos[0].ref, 'WEB-2')
})

test('two projects never share a prefix, and an imported address moves its series on', () => {
  const list = [todo('a', 1, { project: 'web' }), todo('b', 2, { project: 'website' }), todo('c', 3, { project: 'web', ref: 'WEB-40' })]
  const { todos, state } = withRefs(list, EMPTY)
  assert.deepEqual(todos.map((t) => t.ref), ['WEB-41', 'WEBS-1', 'WEB-40'])
  assert.deepEqual(state.prefixes, { web: 'WEB', website: 'WEBS' })
})

test('of two to-dos with one address, the newer gets a new one', () => {
  const list = [todo('new', 9, { project: 'web', ref: 'WEB-1' }), todo('old', 1, { project: 'web', ref: 'WEB-1' })]
  assert.deepEqual(withRefs(list, EMPTY).todos.map((t) => [t.id, t.ref]), [['new', 'WEB-2'], ['old', 'WEB-1']])
})

test('reads stored series, dropping what is malformed, and finds a to-do by address or id', () => {
  assert.deepEqual(parseRefState(null), EMPTY)
  assert.deepEqual(parseRefState({ prefixes: { web: 'WEB', bad: 'web!', x: 3 }, next: { WEB: 4, A: 0, B: 1.5, C: 'x' } }), {
    prefixes: { web: 'WEB' },
    next: { WEB: 4 }
  })
  const list = [todo('k3-ab', 1, { ref: 'WEB-1' }), todo('k4-cd', 2)]
  assert.equal(findTodo(list, 'web-1')?.id, 'k3-ab')
  assert.equal(findTodo(list, 'k4-cd')?.id, 'k4-cd')
  assert.equal(findTodo(list, 'WEB-2'), undefined)
})
