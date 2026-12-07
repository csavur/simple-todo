// The inbox as text, whatever wrote it. Agents append to it from any shell: bash and zsh write
// UTF-8, but Windows PowerShell 5 writes UTF-16 (little-endian) with `>>`, without looking at what
// the file already holds. So one inbox can be UTF-8 lines followed by UTF-16 ones, or the other way
// round, with or without a byte-order mark. It is read a stretch at a time:
//
// - A byte-order mark, wherever it is, says what follows.
// - UTF-8 text never holds a zero byte; an ASCII character written as UTF-16LE is that character
//   and then a zero byte. So UTF-8 runs until such a pair, and UTF-16 starts there.
// - UTF-16 is read a line at a time, as PowerShell appends whole lines: after each line end, a
//   first character with its zero byte goes on in UTF-16, anything else is UTF-8 again. The lines
//   agents append start with ASCII (`- [ ]`, `done`, `stuck`), so this tells them apart.

const utf8 = new TextDecoder('utf-8')
const utf16le = new TextDecoder('utf-16le')
const utf16be = new TextDecoder('utf-16be')

type Mode = 'utf8' | 'utf16le' | 'utf16be'

function markAt(bytes: Uint8Array, at: number): Mode | null {
  if (bytes[at] === 0xff && bytes[at + 1] === 0xfe) {
    return 'utf16le'
  }
  if (bytes[at] === 0xfe && bytes[at + 1] === 0xff) {
    return 'utf16be'
  }
  return null
}

/** Whether the bytes at `at` are an ASCII character in UTF-16 of the given order. */
function asciiUnitAt(bytes: Uint8Array, at: number, mode: 'utf16le' | 'utf16be'): boolean {
  return mode === 'utf16le' ? bytes[at] !== 0 && bytes[at + 1] === 0 : bytes[at] === 0 && bytes[at + 1] !== 0
}

/** The text of an inbox's bytes, in UTF-8, UTF-16 or both, without byte-order marks. */
export function decodeText(bytes: Uint8Array): string {
  let text = ''
  let mode: Mode = 'utf8'
  let at = 0
  while (at < bytes.length) {
    const mark = markAt(bytes, at)
    if (mark) {
      mode = mark
      at += 2
      continue
    }
    if (mode === 'utf8') {
      let end = at
      while (end < bytes.length && !markAt(bytes, end) && !asciiUnitAt(bytes, end, 'utf16le')) {
        end++
      }
      text += utf8.decode(bytes.subarray(at, end))
      if (end < bytes.length && !markAt(bytes, end)) {
        mode = 'utf16le'
      }
      at = end
      continue
    }
    // One line of UTF-16, through its line end.
    const unit = (k: number) => (mode === 'utf16le' ? bytes[k] | (bytes[k + 1] << 8) : (bytes[k] << 8) | bytes[k + 1])
    let end = at
    while (end + 1 < bytes.length && unit(end) !== 0x0a) {
      end += 2
    }
    end = Math.min(end + 2, bytes.length)
    text += (mode === 'utf16le' ? utf16le : utf16be).decode(bytes.subarray(at, end))
    at = end
    if (at + 1 < bytes.length && !markAt(bytes, at) && !asciiUnitAt(bytes, at, mode)) {
      mode = 'utf8'
    }
  }
  return text.replace(/﻿/g, '')
}
