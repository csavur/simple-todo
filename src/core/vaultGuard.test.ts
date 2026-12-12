import { assert, test } from 'orca/testing'
import { emptyGuard, guardWrites, HOLD_MS, MAX_WRITE_BYTES, REVERTS_TO_HOLD, type GuardState } from './vaultGuard.ts'

const MINE = '- [x] Done ✅ 2026-12-12\n'
const THEIRS = '- [x] Done ✅ 2026-12-11\n'

/** This machine writes its text over the other machine's, again and again. */
function tugOfWar(times: number, state: GuardState = emptyGuard(), start = 0): { state: GuardState; written: number; held: string[] } {
  let written = 0
  const held: string[] = []
  for (let n = 0; n < times; n++) {
    const result = guardWrites([{ name: 'Home.md', text: MINE }], [{ name: 'Home.md', text: THEIRS }], start + n * 20_000, state)
    state = result.state
    written += result.writes.length
    held.push(...result.held.filter((note) => note.first).map((note) => note.why))
  }
  return { state, written, held }
}

test('a note put back over another machine\'s change, again and again, is left alone for a while', () => {
  const { state, written, held } = tugOfWar(10)
  // The first write is not a revert; then two reverts go through, and the third is held.
  assert.equal(written, REVERTS_TO_HOLD)
  assert.deepEqual(held, ['another machine keeps writing it differently'])
  // After the hold it may write again.
  const later = guardWrites([{ name: 'Home.md', text: MINE }], [{ name: 'Home.md', text: THEIRS }], 10 * 20_000 + HOLD_MS, state)
  assert.equal(later.writes.length, 1)
})

test('writes that follow someone\'s edits are not a tug-of-war', () => {
  let state = emptyGuard()
  for (let n = 0; n < 10; n++) {
    // Each time the note changed (a person typing in Obsidian) and this machine writes something new.
    const result = guardWrites([{ name: 'Home.md', text: `edit ${n + 1}\n` }], [{ name: 'Home.md', text: `edit ${n}\n` }], n * 20_000, state)
    assert.equal(result.writes.length, 1)
    state = result.state
  }
})

test('reverts spread out over a long time are not a tug-of-war', () => {
  let state = emptyGuard()
  let written = 0
  for (let n = 0; n < 6; n++) {
    const result = guardWrites([{ name: 'Home.md', text: MINE }], [{ name: 'Home.md', text: THEIRS }], n * 3_600_000, state)
    state = result.state
    written += result.writes.length
  }
  assert.equal(written, 6)
})

test('a write that would make a note balloon is not made', () => {
  const small = '- [ ] One\n'
  const huge = small.repeat(20_000)
  const result = guardWrites([{ name: 'Home.md', text: huge }, { name: 'Work.md', text: small }], [{ name: 'Home.md', text: small }], 0, emptyGuard())
  assert.deepEqual(result.writes.map((file) => file.name), ['Work.md'])
  assert.equal(result.held[0].name, 'Home.md')
  // Nor a new note past the limit.
  const big = guardWrites([{ name: 'New.md', text: 'x'.repeat(MAX_WRITE_BYTES + 1) }], [], 0, emptyGuard())
  assert.equal(big.writes.length, 0)
})
