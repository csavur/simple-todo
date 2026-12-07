import { assert, test } from 'orca/testing'
import { linksOf, MAX_LINKS } from './links.ts'

test('names issues and pull requests by their short form, and other pages by their site', () => {
  assert.deepEqual(
    linksOf('See acme/web#42, https://github.com/acme/web/pull/7. Also (https://www.example.com/a?b=1) and https://gitlab.com/g/sub/p/-/merge_requests/3'),
    [
      { href: 'https://github.com/acme/web/issues/42', label: 'acme/web#42', kind: 'issue' },
      { href: 'https://github.com/acme/web/pull/7', label: 'acme/web#7', kind: 'pr' },
      { href: 'https://www.example.com/a?b=1', label: 'example.com', kind: 'link' },
      { href: 'https://gitlab.com/g/sub/p/-/merge_requests/3', label: 'g/sub/p!3', kind: 'pr' }
    ]
  )
})

test('counts a link once, skips code and paths, and stops at a few', () => {
  assert.deepEqual(linksOf('acme/web#1 and https://github.com/acme/web/issues/1').map((link) => link.label), ['acme/web#1'])
  assert.deepEqual(linksOf('`acme/web#1`\n```\nhttps://x.dev\n```\na deeper path is not one: x/src/a#2'), [])
  assert.deepEqual(linksOf('ftp://x.dev javascript:alert(1)'), [])
  const many = Array.from({ length: 9 }, (_, i) => `https://s${i}.dev`).join(' ')
  assert.equal(linksOf(many).length, MAX_LINKS)
})
