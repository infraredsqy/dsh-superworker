/* The one lifecycle for the host-side tests' throwaway directories and shared stages: a root is
 * registered where it is created and swept once at the end of the file; a shared stage is built on
 * first use and closed once; a case runs its body over a stage whose disposal the wrapper takes —
 * the try/finally discipline lives here, not in every case.
 *
 * Everything is keyed off the importing file's own root `after`, so a single file picked out of the
 * suite still sweeps its own trees.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after as fileAfter } from 'node:test'

/** The paths this file registered, removed once at the end of the file. */
const paths = new Set()

/** The disposals that must run before anything is removed (a live context is stopped first, so no open handle keeps a tree busy). */
const finalizers = []

let armed = false

function armSweep() {
  if (armed) return
  armed = true
  fileAfter(() => {
    while (finalizers.length > 0) finalizers.pop()()
    for (const path of paths) rmSync(path, { recursive: true, force: true })
    paths.clear()
  })
}

/* The sweep is armed the moment this module is imported: a root `after` only lands on the file's
 * root while the file is loading, so a registration that waited for the first temp root (deep
 * inside a running case) would never fire. Importing is opting in — every importer is a test file. */
armSweep()

/** Register a path with the file's end sweep and hand it back. */
export function swept(path) {
  paths.add(path)
  armSweep()
  return path
}

/** Run `dispose` once at the end of the file, before any swept path is removed. */
export function atFileEnd(dispose) {
  finalizers.push(dispose)
  armSweep()
}

/** One fresh temporary directory, registered for the file's end sweep. */
export function tempRoot(prefix) {
  return swept(mkdtempSync(join(tmpdir(), prefix)))
}

/**
 * Lazy-create-once, dispose-once-at-file-end: the getter builds the stage on its first call and
 * `dispose` (when the stage needs more than the sweep — a context to stop, a `done()` to close)
 * runs once at the end of the file, before the sweep removes anything.
 */
export function sharedOnce(create, dispose) {
  let stage = null
  atFileEnd(() => {
    if (stage !== null) {
      const held = stage
      stage = null
      dispose?.(held)
    }
  })
  return async () => {
    if (stage === null) stage = await create()
    return stage
  }
}

/**
 * One case body over a stage, with the stage's own disposal taken off the case's hands: `done`
 * for a project stage, `cleanup` for a rig, `stop` for a live context, an array when a case holds
 * several — every one of them taken down, in array order.
 */
export async function withStage(stage, fn) {
  try {
    return await fn(stage)
  } finally {
    await disposeOf(stage)
  }
}

async function disposeOf(stage) {
  if (Array.isArray(stage)) {
    for (const one of stage) await disposeOf(one)
    return
  }
  const disposer = stage?.done ?? stage?.cleanup ?? stage?.stop
  if (disposer !== undefined) await disposer.call(stage)
}

/** One bare temporary directory as a stage: `done` takes it back, the way a project stage closes. */
export function bareStage(prefix) {
  const root = mkdtempSync(join(tmpdir(), prefix))
  return { root, done: () => rmSync(root, { recursive: true, force: true }) }
}

/** A directory already made (a rig's record root) as a stage, with `beforeDone` (a relay to uninstall, a place to restore) run ahead of the removal. */
export function asStage(root, beforeDone) {
  return {
    root,
    done: () => {
      beforeDone?.()
      rmSync(root, { recursive: true, force: true })
    },
  }
}
