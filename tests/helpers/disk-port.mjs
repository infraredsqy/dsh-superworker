/* The disk-backed port stand-in and the junction alias the host-side tests share: the real record
 * directory read the way the real gateway does — whichever root the scope names, CRLF carriers
 * stripped, paged by the shared port's own semantics — and one second spelling of a root, which a
 * symlinked home or a short (8.3) name puts in front of this half.
 */
import { readdirSync, readFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { absentError, readPage } from './workspace-files-port.mjs'
import { swept } from './stage.mjs'

/**
 * The workspace-files port over the real tree: `list` reads the directory, `read` pages through
 * {@link readPage}. The base is whatever root the scope names — the opener resolves the record off
 * `scope.workspaceRoot`, so a call that skips canonicalising shows up here — falling back to
 * `fallback` when the scope names none. `seen` collects every root it was read through, which is
 * how a case judges the root a door handed the engine.
 */
export function diskPort(seen, fallback = '') {
  const baseOf = (scope) => scope?.workspaceRoot ?? fallback
  return {
    async list(scope, dir) {
      const base = baseOf(scope)
      if (seen !== undefined) seen.push(base)
      let entries
      try {
        entries = readdirSync(join(base, dir), { withFileTypes: true })
      } catch {
        throw absentError(dir)
      }
      return {
        path: dir,
        entries: entries.map((entry) => ({
          name: entry.name,
          type: entry.isFile() ? 'file' : entry.isDirectory() ? 'directory' : 'other',
        })),
        truncated: false,
      }
    },
    async read(scope, path, range) {
      const base = baseOf(scope)
      if (seen !== undefined) seen.push(base)
      let text
      try {
        text = readFileSync(join(base, path), 'utf8')
      } catch {
        throw absentError(path)
      }
      /* The real gateway moves lines, not bytes: a Windows CRLF record arrives
       * with its carriers stripped, so the prompt line arrives bare. */
      return readPage(text.split('\r\n').join('\n'), range)
    },
  }
}

/**
 * One root, one second spelling of it: a directory junction over it, taken back with the file's end
 * sweep — which removes the link and never what it points at.
 */
export function aliasOf(root) {
  const alias = join(tmpdir(), `superworker-alias-${process.pid}-${Math.random().toString(16).slice(2)}`)
  symlinkSync(root, alias, 'junction')
  return swept(alias)
}
