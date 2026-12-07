import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { decodeText } from './encoding.ts'
import { inboxFileAt } from './files.ts'

const utf8 = (text: string) => new TextEncoder().encode(text)
/** As Windows PowerShell 5 writes text: UTF-16, little-endian. */
function utf16le(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length * 2)
  for (let i = 0; i < text.length; i++) {
    bytes[i * 2] = text.charCodeAt(i) & 0xff
    bytes[i * 2 + 1] = text.charCodeAt(i) >> 8
  }
  return bytes
}
function utf16be(text: string): Uint8Array {
  return utf16le(text).map((_, i, bytes) => bytes[i % 2 === 0 ? i + 1 : i - 1])
}
const join8 = (...parts: Uint8Array[]) => {
  const all = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}
const LE = new Uint8Array([0xff, 0xfe])
const BE = new Uint8Array([0xfe, 0xff])
const BOM8 = new Uint8Array([0xef, 0xbb, 0xbf])

test('reads UTF-8 as it is, its own byte-order mark dropped', () => {
  assert.equal(decodeText(utf8('- [ ] Düzelt şunu 🚀\ndone WEB-1 ok\n')), '- [ ] Düzelt şunu 🚀\ndone WEB-1 ok\n')
  assert.equal(decodeText(join8(BOM8, utf8('done WEB-1 ok\n'))), 'done WEB-1 ok\n')
  assert.equal(decodeText(new Uint8Array()), '')
})

test('reads a file Windows PowerShell 5 made: UTF-16, with or without its mark', () => {
  assert.equal(decodeText(join8(LE, utf16le('done WEB-1 Fixed the redirect\r\n'))), 'done WEB-1 Fixed the redirect\r\n')
  assert.equal(decodeText(utf16le('stuck WEB-2 Needs the key\r\n')), 'stuck WEB-2 Needs the key\r\n')
  assert.equal(decodeText(join8(BE, utf16be('done WEB-1 ok\r\n'))), 'done WEB-1 ok\r\n')
  // Not only ASCII within a line.
  assert.equal(decodeText(join8(LE, utf16le('done WEB-1 Düzeltildi, şimdi çalışıyor\r\n'))), 'done WEB-1 Düzeltildi, şimdi çalışıyor\r\n')
})

test('reads an inbox whose lines came from different shells, in either order', () => {
  // UTF-8 from bash, then PowerShell 5 appending, with or without a mark of its own.
  const lines = '- [ ] From bash\ndone WEB-1 From PowerShell\r\nstuck WEB-2 Also PowerShell\r\n'
  assert.equal(decodeText(join8(utf8('- [ ] From bash\n'), utf16le('done WEB-1 From PowerShell\r\nstuck WEB-2 Also PowerShell\r\n'))), lines)
  assert.equal(decodeText(join8(utf8('- [ ] From bash\n'), LE, utf16le('done WEB-1 From PowerShell\r\nstuck WEB-2 Also PowerShell\r\n'))), lines)
  // PowerShell first, then bash.
  assert.equal(
    decodeText(join8(LE, utf16le('done WEB-1 From PowerShell\r\n'), utf8('- [ ] From bash, ünlü\n'))),
    'done WEB-1 From PowerShell\r\n- [ ] From bash, ünlü\n'
  )
})

test('the inbox on disk is read whatever wrote it', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'simple-todo-inbox-'))
  const path = join(folder, 'inbox.md')
  await writeFile(path, join8(utf8('- [ ] One\n'), LE, utf16le('done WEB-1 Two\r\n')))
  assert.equal(await inboxFileAt(path).take(), '- [ ] One\ndone WEB-1 Two\r\n')
  assert.equal(await readFile(path).catch(() => null), null)
})
