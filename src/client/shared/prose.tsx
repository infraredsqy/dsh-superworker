/**
 * The small rich-text face a reading's own prose may wear, so views do not each grow a renderer:
 * a bold span, an inline code span, and the line breaks the sentence itself carries — three faces
 * and no more. The record's writing prints as it stands; anything outside these faces stays plain
 * characters, and the one class the face draws (`superworker-inline-code`) is the panel's own,
 * not a markdown engine's.
 */
import * as React from 'react'

/**
 * A passage read off the record, spelled with its three faces. `**bold**` rises into a `strong`,
 * `` `code` `` into the panel's inline-code face, and each `\n` breaks the line — everything else,
 * including a `**` or a backtick that opens nothing, is printed as it was written.
 */
export function prose(said: string): React.ReactNode {
  const pattern = /\*\*([^*]+)\*\*|`([^`]+)`/gu
  const out: React.ReactNode[] = []
  let at = 0
  let found = pattern.exec(said)
  while (found !== null) {
    if (found.index > at) out.push(...proseLines(said.slice(at, found.index)))
    out.push(found[1] === undefined
      ? <code className="superworker-inline-code" key={`c${String(at)}`}>{found[2]}</code>
      : <strong key={`s${String(at)}`}>{found[1]}</strong>)
    at = found.index + found[0].length
    found = pattern.exec(said)
  }
  if (at < said.length) out.push(...proseLines(said.slice(at)))
  return out
}

/** The breaks between a passage's lines: each `\n` past the first stands one `<br>` in front of its line. */
export function proseLines(said: string): React.ReactNode[] {
  return said.split('\n').flatMap((line, at) => (at === 0 ? [line] : [<br key={`n${String(at)}`} />, line]))
}
