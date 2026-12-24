/* The DSH-facing stand-ins the fixtures share: the settings document the panel's preferences ride
 * on, the locale service the words ride on, the slot roster a boot registers onto, the machine
 * half's global-config port the settings page talks to, and the `remote.superworker` namespace a
 * mounted panel reads through with the gateway that mounts it. One copy of each; what one caller
 * needs beyond the common face stays at the caller as an opt-in — the unit
 * tests sometimes measure a face deliberately less than the real thing, and "less" is not unified
 * away here.
 */

/**
 * A settings document, shaped like what `configForms` hands out: the document, a ready snapshot
 * with its revision, a subscriber list the writes walk, and the revision-mismatch refusal — the
 * same contract as the real controller.
 *
 * `base` / `user` ride along `undefined`: the real snapshot carries them, and the reader treats
 * absent and undefined alike; a fixture measuring THEM stands its own face up.
 *
 * @param watchCount - adds `watching()`: the subscriber count, so "was the disposer returned" is
 *   judged by count alone (the render check's need).
 * @param writeLog - adds `writes` (every `mutate` recorded), `notify()` (wake subscribers without
 *   touching a byte — the "unchanged means no notification" path) and `bump()` (someone else moved
 *   the revision before this side read — the stale-fence path). The client-prefs tests' need.
 * @param deferred - the write is a real round trip: `mutate` returns a promise that stands pending
 *   until `land()` serves it, and the fence is judged when it is served, not when it is issued. That
 *   is the ordering a case needs when it judges what the panel does *while* a write is in flight —
 *   the panel's own echo of an earlier view landing after the reader has already picked a newer one
 *   (the view-flash case). `land()` answers queued writes in issue order, all of them unless a
 *   count is handed in, and `queued()` says how many stand unanswered now.
 */
export function fakeSettingsForm(initial, { watchCount = false, writeLog = false, deferred = false } = {}) {
  let value = { ...initial }
  let revision = 1
  let refuse = false
  const listeners = new Set()
  const writes = []
  const waiting = []
  /** Serve one write the way the settings service would: judge the fence, apply, bump, tell everyone. */
  const serve = (ops, expected) => {
    if (refuse || (expected !== undefined && expected !== revision)) return false
    for (const op of ops) if (op.op === 'set') value = { ...value, [op.path[0]]: op.value }
    revision += 1
    for (const listener of [...listeners]) listener()
    return true
  }
  const form = {
    document: () => value,
    getSnapshot: () => ({ status: 'ready', value, base: undefined, user: undefined, revision, writable: true }),
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    mutate(ops, expected) {
      if (writeLog) writes.push({ ops, expected })
      if (!deferred) return Promise.resolve(serve(ops, expected))
      return new Promise((resolve) => { waiting.push({ ops, expected, resolve }) })
    },
    /* This document refuses all writes: it backs the "no silence when both writes are voided" rule. */
    refuse: (on = true) => { refuse = on },
  }
  if (watchCount) form.watching = () => listeners.size
  if (writeLog) {
    form.writes = writes
    form.notify = () => { for (const listener of [...listeners]) listener() }
    form.bump = () => { revision += 1 }
  }
  if (deferred) {
    form.queued = () => waiting.length
    form.land = (count = waiting.length) => {
      let landed = 0
      for (; landed < count; landed += 1) {
        const next = waiting.shift()
        if (next === undefined) break
        next.resolve(serve(next.ops, next.expected))
      }
      return landed
    }
  }
  return form
}

/**
 * A stand-in for DSH's locale service, shaped like the interface `src/client/seams/locale.ts` binds to:
 * lookup tables registered per namespace (the same namespace+locale registered twice throws), a
 * translator bound per namespace, a snapshot saying which language is active, and a subscriber
 * list the language switch walks.
 *
 * The bound translator resolves against the language active at call time, which is exactly what
 * the port relies on: one bound reference serves every language.
 *
 * @param initial - the language active at birth; the deployment's own default is `zh`.
 */
export function fakeLocaleService(initial = 'zh') {
  const dicts = new Map()
  const listeners = new Set()
  let active = initial
  let revision = 0
  const nsOf = (ns) => { if (!dicts.has(ns)) dicts.set(ns, new Map()); return dicts.get(ns) }
  return {
    register(ns, locale, dict) {
      const held = nsOf(ns)
      if (held.has(locale)) throw new Error(`namespace ${ns} already has ${locale}`)
      held.set(locale, dict)
    },
    bind(ns) {
      return (key, params) => {
        const raw = nsOf(ns).get(active)?.[key] ?? key
        return params === undefined ? raw
          : raw.replace(/\{([A-Za-z0-9_]+)\}/gu, (whole, name) => (params[name] === undefined ? whole : String(params[name])))
      }
    },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    getSnapshot() { return { active, revision } },
    getLocale() { return { active, revision } },
    /* Flip the language the way DSH's own service does: change the fact, then tell subscribers. */
    switchTo(next) { active = next; revision += 1; for (const listener of [...listeners]) listener() },
  }
}

/**
 * The slot roster a boot registers onto, written to the real protocol: single-seat and list slots
 * match by `id`, the keyed slot by `key`, and registering the same identity twice throws — exactly
 * the accident to avoid. What the surrounding context wires (services, effects) stays with the
 * caller; a resumption (profile reload, HMR, the double-boot pass) passes its existing `ledger`
 * and `calls` back in so idempotency lands on the same roster.
 */
export function fakeSlotRoster({ ledger = new Map(), calls = [] } = {}) {
  return {
    ledger,
    calls,
    slots: {
      inject(key, register) {
        calls.push(`inject/${key}`)
        const off = register()
        return typeof off === 'function' ? off : () => undefined
      },
      register(options, component) {
        const id = `${options.name}:${options.id ?? options.key}`
        calls.push(`register/${id}`)
        if (ledger.has(id)) throw new Error(`list slot "${options.name}" already has an entry with id "${String(options.id ?? options.key)}"`)
        ledger.set(id, { options, component })
        return () => { ledger.delete(id) }
      },
    },
  }
}

/**
 * The machine half's port stand-in — the five global-config endpoints a settings page talks to,
 * over one object. `reading` is what every `readGlobalConfig` answers: one shared object, so a
 * write's read-back sees what landed. `writes` is the journal a case judges, one entry per call —
 * `['set', key, value]`, `['unset', key]` (a per-host unset carries the host: `['unset', key, host]`),
 * `['applyPreset', preset]`, `['resetAll']` — and `reads()`
 * says how many read-backs ran. A `set`/`unset` lands in the reading the way the host does (the
 * named cell takes the value; `unset` drops it to the off default) unless the case overrides that
 * road: `onWrite.set(key, value)` answers the write in its place (a held promise for a write in
 * flight, a refusal for the refused road), and `onRead(count)` answers the count-th read (the first
 * in hand, the rest still out).
 */
export function fakeGlobalConfigPort(reading, { onRead, onWrite } = {}) {
  const writes = []
  let reads = 0
  const land = (key, value, layer) => {
    const cell = reading.entries?.[key]
    if (cell !== undefined) reading.entries[key] = { ...cell, value, layer }
  }
  return {
    source: 'remote',
    writes,
    reads: () => reads,
    async readGlobalConfig() {
      reads += 1
      return onRead === undefined ? reading : onRead(reads)
    },
    async setGlobalConfig(_session, _root, key, value) {
      writes.push(['set', key, value])
      if (onWrite?.set !== undefined) return onWrite.set(key, value)
      land(key, value, 'global')
      return { ok: true, text: '' }
    },
    async unsetGlobalConfig(_session, _root, key, host) {
      writes.push(host === undefined || host === '' ? ['unset', key] : ['unset', key, host])
      if (onWrite?.unset !== undefined) return onWrite.unset(key)
      land(key, 'off', 'default')
      return { ok: true, text: '' }
    },
    async applyGlobalPreset(_session, _root, preset) {
      writes.push(['applyPreset', preset])
      if (onWrite?.applyPreset !== undefined) return onWrite.applyPreset(preset)
      return { ok: true, text: '' }
    },
    async resetGlobalConfig() {
      writes.push(['resetAll'])
      if (onWrite?.reset !== undefined) return onWrite.reset()
      return { ok: true, text: '' }
    },
  }
}

/**
 * The `remote.superworker` namespace stand-in: each named method is a recorded plain call —
 * `{ method, values }` into `calls` — answering `answer`, which may be a function of the method
 * when one endpoint must answer its own reading. `streamed` adds `watch` as the one-frame stream
 * the real gateway installs, and `opened` collects the arguments every open was called with.
 *
 * What a case needs beyond this face — a watch that yields its own frames, a dispose a case
 * observes — stays at the caller: the channel cases build those by hand on purpose.
 */
export function fakeNamespace({ methods = [], answer = { ok: true, value: { workspaceRoot: 'C:\\ws' } }, streamed = false } = {}) {
  const calls = []
  const opened = []
  const namespace = {}
  for (const method of methods) {
    namespace[method] = async (...values) => {
      calls.push({ method, values })
      return typeof answer === 'function' ? answer(method, values) : answer
    }
  }
  if (streamed) {
    namespace.watch = (...values) => {
      opened.push(values)
      const stream = (async function* () {
        yield { at: 1, workspaceRoot: 'C:\\ws', reading: { workspaceRoot: 'C:\\ws' }, sessions: null }
      })()
      return Object.assign(stream, { dispose: () => undefined })
    }
  }
  return { calls, namespace, opened }
}

/**
 * A stand-in for DSH's Client gateway: `$mount` records the contribution and can be held open, so a
 * case can put the port in the exact window the real one has (mount started, promise not settled).
 */
export function fakeRemote({ hold = false, refuse = null } = {}) {
  const mounts = []
  let release
  const remote = {
    $mount(contribution) {
      mounts.push(contribution)
      if (refuse !== null) return Promise.reject(refuse)
      if (!hold) return Promise.resolve(async () => undefined)
      return new Promise((resolve) => { release = () => resolve(async () => undefined) })
    },
  }
  return { remote, mounts, release: () => release?.() }
}
