/**
 * One declaration a shipped plugin makes, read out of that plugin's own folder.
 *
 * Two readers in this half do exactly that — the issue pool's weight table (`pool-weights.ts`) and
 * the instruction account's scope vocabulary (`instruction-scopes.ts`) — and they were one file
 * written twice: resolve the folder, cache the promise per folder, dynamically import the plugin's
 * storage module, hand the exports to a shape judge, spell the file for a caller that has to name it.
 * The cache, the folder resolution and the path spelling are disciplines that must not be fixed in one
 * copy and forgotten in the other, so they live here once; each module keeps what is really its own —
 * the plugin's folder name and the shape judge, which also names the constants it reads (a plugin may
 * declare a pair that is only a declaration together, like an issued list and a retired one).
 *
 * **Which folder to read is a seam, not a guess.** The plugin folder this package ships answers on a
 * normal deployment ({@link shippedPluginsDir}); a caller may name another, and a caller that passes
 * `null` means "do not look at all". The read goes through a dynamic `import` of the file's own path,
 * so nothing here is statically bundled into the host artifact and the plugin folder stays the thing
 * that ships.
 *
 * **A declaration that cannot be read is no declaration.** A missing folder, an unloadable file, an
 * export of the wrong shape: every one of them answers `null`, and a `null` is cached too — a folder
 * with no such plugin in it will not grow one mid-process, and re-opening it on every frame would be a
 * file miss on every redraw. The bound is the module loader's load scope, not a watch: a frozen
 * constant cannot change under a running process.
 */
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { shippedPluginsDir } from './skill-paths.ts'

/**
 * Where a declaration comes from: the folder this package ships (the default), another folder a
 * caller names, or nothing at all (`null` — no file is opened).
 */
export type DeclarationsFolder = string | null | undefined

/** The file inside a plugin's own folder that holds the constants it declares, plugin-relative. */
const STORAGE_FILE = join('tools', 'storage.mjs')

/** One plugin's declarations, as one reader answers for them: the value, and the file it came from. */
export interface DeclarationReading<T> {
  /**
   * Read the declaration, cached per folder for the life of this process. A `null` is remembered as
   * an answer, not retried.
   * @param folder - Where to look: absent means the shipped plugin folder, `null` means do not look.
   */
  read(folder?: DeclarationsFolder): Promise<T | null>
  /** The file the declaration is read from, for a caller that has to name it (a diagnostic, a refusal). */
  pathOf(folder?: DeclarationsFolder): string | null
}

/**
 * The reader for one plugin's declarations.
 *
 * @param pluginDir - The plugin's folder inside the plugins folder (`issue`, `instruction`, …).
 * @param shape - The module-specific judgement: it reads the constants it wants off the plugin's own
 *   storage module and answers the declaration, or `null` when the exports do not hold that shape.
 *   Judged here so nothing outside this file ever touches a raw module namespace.
 */
export function declarationOf<T>(
  pluginDir: string,
  shape: (declared: Readonly<Record<string, unknown>>) => T | null,
): DeclarationReading<T> {
  /** The per-folder answers already obtained, keyed by the resolved folder. The promise is cached, not the value, so two frames asking at once open the file once. */
  const cache = new Map<string, Promise<T | null>>()

  /** Which folder a call really reads: the named one, the shipped one, or none at all. */
  const folderOf = (folder: DeclarationsFolder): string | null =>
    folder === null ? null : (folder ?? shippedPluginsDir())

  /** The file one folder holds, plugin-relative — the one spelling both readers and their callers use. */
  const fileAt = (where: string): string => join(where, pluginDir, STORAGE_FILE)

  /** The read itself: one dynamic import of the plugin's storage file, and the exports judged for shape. */
  const readAt = async (where: string): Promise<T | null> => {
    let loaded: unknown
    try {
      loaded = await import(pathToFileURL(fileAt(where)).href)
    } catch {
      /* No such plugin in that folder, or a file that will not load: neither is a declaration. The
       * engine's doctor names such a plugin; this half only has to answer "not obtained". */
      return null
    }
    return shape((loaded as Record<string, unknown> | null) ?? {})
  }

  return {
    async read(folder?: DeclarationsFolder): Promise<T | null> {
      const where = folderOf(folder)
      if (where === null) return null
      const known = cache.get(where)
      if (known !== undefined) return known
      const reading = readAt(where)
      cache.set(where, reading)
      return reading
    },
    pathOf(folder?: DeclarationsFolder): string | null {
      const where = folderOf(folder)
      return where === null ? null : fileAt(where)
    },
  }
}
