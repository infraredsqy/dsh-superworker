/**
 * One module a shipped plugin owns, read out of that plugin's own folder.
 *
 * Three readers in this half do exactly that — the issue pool's weight table (`pool-weights.ts`),
 * the instruction account's scope vocabulary (`instruction-scopes.ts`), and the acceptance round's
 * own derivation (`review.ts`) — and they share the same disciplines: resolve the folder, cache the
 * promise per folder, dynamically import the plugin's module, hand the exports to a shape judge,
 * spell the module for a caller that has to name it. Those disciplines must not be fixed in one
 * copy and forgotten in the other, so they live here once; each module keeps what is really its
 * own — the plugin's folder name, the module's file inside it, and the shape judge, which also
 * names the exports it reads (a plugin may declare a pair that is only a declaration together,
 * like an issued list and a retired one).
 *
 * **Which folder to read is a seam, not a guess.** The plugin folder this package ships answers on a
 * normal deployment ({@link shippedPluginsDir}); a caller may name another, and a caller that passes
 * `null` means "do not look at all". The read goes through a dynamic `import` of the file's own path,
 * so nothing here is statically bundled into the host artifact and the plugin folder stays the thing
 * that ships.
 *
 * **A module that cannot be read is no module.** A missing folder, an unloadable file, an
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
   * Read the module, cached per folder for the life of this process. A `null` is remembered as
   * an answer, not retried.
   */
  read(folder?: DeclarationsFolder): Promise<T | null>
  /** The file the module is read from, for a caller that has to name it (a diagnostic, a refusal). */
  pathOf(folder?: DeclarationsFolder): string | null
}

/**
 * The reader for one module a plugin owns.
 *
 * @param pluginDir - The plugin's folder inside the plugins folder (`issue`, `instruction`, …).
 * @param shape - The module-specific judgement: it reads the exports it wants off the plugin's own
 *   module and answers the value, or `null` when the exports do not hold that shape.
 *   Judged here so nothing outside this file ever touches a raw module namespace.
 * @param moduleFile - The module inside that folder, plugin-relative (`tools/storage.mjs` when a
 *   caller states none).
 */
export function declarationOf<T>(
  pluginDir: string,
  shape: (declared: Readonly<Record<string, unknown>>) => T | null,
  moduleFile: string = STORAGE_FILE,
): DeclarationReading<T> {
  /** The per-folder answers already obtained, keyed by the resolved folder. The promise is cached, not the value, so two frames asking at once open the file once. */
  const cache = new Map<string, Promise<T | null>>()

  const folderOf = (folder: DeclarationsFolder): string | null =>
    folder === null ? null : (folder ?? shippedPluginsDir())

  /** The file one folder holds, plugin-relative — the one spelling every reader and its callers use. */
  const fileAt = (where: string): string => join(where, pluginDir, moduleFile)

  /** The read itself: one dynamic import of the plugin's module, and the exports judged for shape. */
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
