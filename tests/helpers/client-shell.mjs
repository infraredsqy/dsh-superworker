/* The built browser half, booted the way the shell boots it — one copy for the cases that need a
 * mounted panel rather than a unit of the panel.
 *
 * jsdom is put in place before `react` is loaded (React touches window/document once at load time),
 * the bundle is loaded through the shell's own module loader, its factory is handed the module table
 * the shell hands it, the host half sits behind it over the in-memory port, and the panel is mounted
 * on the slot roster. What comes back is what a case judges: the container, the readings the boot
 * took (`asked`, `consulted`, `consoleErrors`), and a `settle()` that lets every read it started
 * land before the judge.
 *
 * `loadSpecOnly` is the boot's opt-in narrower face: the same globals, the same loader, the same
 * spec→factory assembly — and no host half, no roster, no mount. A file that wants the plugin's
 * units (`apply`, the descriptors) against a stand-in gateway it builds itself takes this face
 * instead of re-stating the boot.
 *
 * Needs `lib/client.js`; `npm test` builds it first. `bundleSkip` is that missing reason, so a file
 * can skip itself with it instead of failing on an import that cannot load.
 */
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { JSDOM, VirtualConsole } from 'jsdom'
import assert from 'node:assert/strict'
import { fakeSettingsForm, fakeSlotRoster } from './dsh-standins.mjs'
import { fakeWorkspaceFiles, hostWorkspaceFiles } from './workspace-files-port.mjs'

const repoRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

/** The built browser half this helper mounts. */
export const BUNDLE = join(repoRoot, 'lib', 'client.js')

/** Why a case has to skip, or `false` when the bundle is there. */
export const bundleSkip = existsSync(BUNDLE) ? false : `${BUNDLE} is not there: run npm run bundle:client first (npm test runs it first)`

/**
 * The spec the bundle hands the shell. A module is loaded once per process, so a second mount in the
 * same file reuses it: the spec is the module's own, not the page's.
 */
let loadedSpec = null

/**
 * Load the bundle through the shell's loader (the first time only) and hand back its spec.
 */
async function specOf(window) {
  if (loadedSpec !== null) return loadedSpec
  let loaded = null
  window.__ModuleLoader__ = { load: (spec) => { loaded = spec } }
  await import(pathToFileURL(BUNDLE).href)
  if (loaded === null) throw new Error('the bundle loaded without handing the shell a spec')
  loadedSpec = loaded
  return loadedSpec
}

/** Put one global back to the descriptor the boot snapshotted: `undefined` means Node had none. */
const putBack = (name, descriptor) => {
  if (descriptor === undefined) delete globalThis[name]
  else Object.defineProperty(globalThis, name, descriptor)
}

/** The module table the shell hands the factory: react comes from the test's own install. */
const clientOf = (loaded, React) => loaded.factory((name) => {
  if (name === 'react') return React
  throw new Error(`this module table has no ${name}`)
})

/**
 * The jsdom page and the globals the bundle's load-time touches need, one copy for both faces of
 * the boot: `pretendToBeVisual` so the frame callbacks exist, and `navigator` riding the same
 * write as the rest — its original descriptor (the getter Node gives it) is what `restore` puts
 * back.
 *
 * Every global the boot writes is snapshotted first, and what comes back carries `restore` beside
 * `window`: the unmount paths call it, so the page's bindings go back to exactly the shapes the
 * machine had — a `--test-isolation=none` file cannot leak its page into the files after it.
 */
function bootPage({ sessionStorage = true } = {}) {
  /* The page's own virtual console: everything the page itself prints still reaches the console —
   * and through it, the boot's every-error-is-a-failure reading — while jsdom's own environment
   * gaps ("Not implemented: X") are held out. Those are the sandbox's shape, not the panel's
   * words: a canvas the page cannot paint is a drawing the panel skips, not a console error. */
  const virtualConsole = new VirtualConsole()
  virtualConsole.sendTo(console, { omitJSDOMErrors: true })
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="app"></div></body></html>', {
    url: 'http://127.0.0.1/',
    pretendToBeVisual: true,
    virtualConsole,
  })
  const globals = [
    ['window', dom.window],
    ['document', dom.window.document],
    ['HTMLElement', dom.window.HTMLElement],
    ['Node', dom.window.Node],
    ['Event', dom.window.Event],
    ['MouseEvent', dom.window.MouseEvent],
    ['KeyboardEvent', dom.window.KeyboardEvent],
    ['getComputedStyle', dom.window.getComputedStyle],
    ['localStorage', dom.window.localStorage],
    ['SVGElement', dom.window.SVGElement],
    ['requestAnimationFrame', dom.window.requestAnimationFrame],
    ['cancelAnimationFrame', dom.window.cancelAnimationFrame],
    ['MutationObserver', dom.window.MutationObserver],
    ['sessionStorage', sessionStorage ? dom.window.sessionStorage : undefined],
    /* `navigator` is a getter-only property on Node, so it rides the same write as the rest and its
     * original descriptor — the getter — is what `restore` puts back. */
    ['navigator', dom.window.navigator],
  ]
  const originals = new Map()
  for (const [name, value] of globals) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  }
  return {
    window: dom.window,
    restore: () => {
      for (const [name, descriptor] of originals) putBack(name, descriptor)
    },
  }
}

/**
 * The boot's spec-only face: the globals go up, the bundle loads through the shell's loader, the
 * factory gets the module table — and nothing mounts. What comes back is the plugin unit a case
 * applies against a gateway stand-in of its own.
 */
export async function loadSpecOnly() {
  const page = bootPage()
  try {
    const loaded = await specOf(page.window)
    const React = await import('react')
    return { client: clientOf(loaded, React), window: page.window, restore: page.restore }
  } catch (error) {
    /* The boot failed before any case held the page: put the machine's globals back before the
     * refusal travels, so a red boot leaves nothing written over the process's own shapes. */
    page.restore()
    throw error
  }
}

/**
 * The settings page's own mount, one copy for the files that judge it: the spec-only boot goes up,
 * `SettingsSection` renders into one holder of that page over the source and port the case brings,
 * the act loop drains what the first render started, and `unmount` takes the holder back off. The
 * settings files used to keep a hand-rolled copy of this scaffold apiece; the differences were
 * their options, so the options are all that is left at the caller. The page comes from
 * `loadSpecOnly`, so every case brings its own page and nothing a case touches outlives its
 * `unmount`; what comes back carries `client` too, so a case reading a word off the plugin's own
 * unit (`failureWord`) need not boot a second time.
 */
export async function mountSettingsSection({ source, port, host, readonly, includeUpdateSettings } = {}) {
  const { client, window, restore } = await loadSpecOnly()
  const actEnvironment = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  let holder = null
  let root = null
  let act = null
  try {
    const React = await import('react')
    const { createRoot } = await import('react-dom/client')
    act = React.act
    holder = window.document.createElement('div')
    window.document.body.appendChild(holder)
    root = createRoot(holder)
    await act(async () => {
      root.render(React.createElement(client.SettingsSection, { source, port, host, readonly, includeUpdateSettings }))
    })
    const settle = async () => {
      for (let round = 0; round < 5; round += 1) {
        await act(async () => { await Promise.resolve() })
      }
    }
    await settle()
    return {
      holder,
      window,
      act,
      settle,
      client,
      source,
      port,
      async unmount() {
        await act(async () => { root.unmount() })
        holder.remove()
        putBack('IS_REACT_ACT_ENVIRONMENT', actEnvironment)
        restore()
        window.close()
      },
    }
  } catch (error) {
    /* The mount died before any case held it: tear down what was created and put the globals back
     * before the refusal travels, matching `loadSpecOnly` and `mountBuiltPanel`. */
    if (root !== null && act !== null) {
      await act(async () => { root.unmount() }).catch(() => undefined)
    }
    holder?.remove()
    putBack('IS_REACT_ACT_ENVIRONMENT', actEnvironment)
    restore()
    window.close()
    throw error
  }
}

/**
 * The bare foreign-host page the standalone artifact is judged in: a plain jsdom window with no
 * DSH anywhere and `runScripts: 'outside-only'`, so `window.eval` is on — the artifact is a classic
 * script, and this is how a page consumes it. `console.error` is captured while the body runs
 * (every error is a failure) and restored in the `finally` beside closing the page, so a red body
 * can leave neither the capture behind nor the page open.
 */
export async function withStandalonePage(run) {
  const consoleErrors = []
  const realError = console.error
  console.error = (...args) => { consoleErrors.push(args.map(String).join(' ')); realError(...args) }
  const window = new JSDOM('<!doctype html><html><head></head><body><div id="host-root"></div></body></html>', {
    url: 'http://127.0.0.1/',
    pretendToBeVisual: true,
    runScripts: 'outside-only',
  }).window
  try {
    await run(window)
    assert.deepEqual(consoleErrors, [], 'there is an error in the console')
  } finally {
    console.error = realError
    window.close()
  }
}

/**
 * Boot the built panel and mount it on the in-memory port.
 *
 * `record` is the port's filename → text dict (the five sources with something in each, when a case
 * wants a drawn panel), or a function of the scope for a case that puts **two records** under one
 * mount — the scope carries the root being read, so a switch between workspaces draws a different
 * record; `workspaceRoot` is the root the session header hands the gateway.
 * `useSessions` is the seat's session-list hook, `sessionsService` lands in the context as DSH's
 * `sessions` service, `workspaces` is the workspace-list source — all three optional, all three
 * forwarded the way the real seat forwards them. `settingsForm` replaces the stand-in settings
 * document the boot attaches (a case that needs the write round trip held open passes one built with
 * `deferred`); it comes back as `form`, so the case can answer what stands queued. `onConsult`
 * answers the host's consult doors for a case that presses one: it is handed
 * `{ door, sessionId, workspaceRoot }` (`door` is `route`, `conduct` or `init`) and may answer with a
 * promise (a case holding the call open to judge a door mid-flight); every call is recorded on
 * `consulted`, so a case can read which door the press opened and which workspace it named.
 * `openSession` is DSH's navigation gateway, the same hand the seat passes
 * down; without it every press on the panel is inert, which is what a deployment with no gateway
 * really draws (the sessions service it switches through is the stand-in `uiWorkspace`). `rerender`
 * re-renders the mounted panel with the same props, so a case that holds a mutable snapshot can move
 * it and redraw. `openView` opens one view by whichever road it stands on — a tab in the row or an
 * item under the menu — so a case that wants a pane need not also assert where the reader left it.
 * `localStorageSeed` seeds entries into the page's `window.localStorage` before the first render,
 * the way a returning reader's browser already holds them — the celebration ledger is the reader a
 * case needs to have come back.
 * `withPrefs: false` mounts the way a seat with no settings service does — the panel is handed no
 * prefs source at all (`props.prefs === undefined`), which is the one host the panel cannot ask a
 * document anything of.
 * `withConfigForms: false` mounts the shape the product really has when the settings service is
 * missing: the panel is still handed its prefs store (the mount point always does), but `configForms`
 * is never served, so no form ever attaches and the store's reading stays `unavailable` forever. A case
 * measuring that host asks for this, not `withPrefs: false`. Because the stand-in says what Cordis says
 * — an injection callback runs only once every name it declares is served, so the settings assembly
 * never even hears back from its own wait — this is also the shape that proves the assembly settles on
 * its round completing rather than on a callback that may never come.
 * `lateConfigForms: true` mounts the same store, but the settings service is not served yet: the panel
 * draws first and `deliverConfigForms()` puts the service in place and fires the injections it
 * completed. That is the shape a settings document that arrives a beat after the first screen has.
 * `beforePort` hands the case the port object before the panel first renders, so a case that needs
 * one call held open from the very first read (a node's own config, say) can replace that member
 * before the mount asks it anything — the same replacement a later frame would need, only earlier.
 */
export async function mountBuiltPanel({ record, workspaceRoot = 'C:\\workspace-for-the-render-check', sessionId = 'render-check-session', useSessions, sessionsService, workspaces, settingsForm, onConsult, openSession, agents, weightsFolder, guideSeen = true, withPrefs = true, withConfigForms = true, lateConfigForms = false, sessionStorage = true, sessionStorageSeed, localStorageSeed, beforeMount, beforePort }) {
  const page = { ...bootPage({ sessionStorage }), actEnvironment: Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT') }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const realError = console.error
  try {
    return await bootMountedPanel(page, { record, workspaceRoot, sessionId, useSessions, sessionsService, workspaces, settingsForm, onConsult, openSession, agents, weightsFolder, guideSeen, withPrefs, withConfigForms, lateConfigForms, sessionStorageSeed, localStorageSeed, beforeMount, beforePort })
  } catch (error) {
    /* The boot died before any case held the mount: put everything the boot wrote back before the
     * refusal travels — the same taking-down the mount's own `unmount` performs. */
    console.error = realError
    putBack('IS_REACT_ACT_ENVIRONMENT', page.actEnvironment)
    page.restore()
    throw error
  }
}

/** The boot itself, over the page the wrapper laid down: the globals it may still write are the
 * console capture (restored by `unmount`), and the page's own bindings ride `page.restore()`. */
async function bootMountedPanel(page, { record, workspaceRoot = 'C:\\workspace-for-the-render-check', sessionId = 'render-check-session', useSessions, sessionsService, workspaces, settingsForm, onConsult, openSession, agents, weightsFolder, guideSeen = true, withPrefs = true, withConfigForms = true, lateConfigForms = false, sessionStorage = true, sessionStorageSeed, localStorageSeed, beforeMount, beforePort }) {
  const { window } = page
  /* A stand-in the page needs before its first render (a browser API the harness would otherwise
   * lack) is put in place here, ahead of the mount that reaches for it. */
  if (beforeMount !== undefined) await beforeMount(window)
  if (sessionStorage && sessionStorageSeed !== undefined) {
    for (const [key, value] of Object.entries(sessionStorageSeed)) window.sessionStorage.setItem(key, value)
  }
  if (localStorageSeed !== undefined) {
    for (const [key, value] of Object.entries(localStorageSeed)) window.localStorage.setItem(key, value)
  }

  /* Every `console.error` is a failure: this is the one reading a smoke case can take without
   * pinning copy. */
  const consoleErrors = []
  const realError = console.error
  console.error = (...args) => { consoleErrors.push(args.map(String).join(' ')); realError(...args) }

  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { act } = React

  /* ---- what the shell gets: one spec, then a factory ---- */
  const loaded = await specOf(window)
  const client = clientOf(loaded, React)

  /* ---- the host half behind it, read through the in-memory port ---- */
  const { SuperworkerRecordsGateway } = await import(pathToFileURL(join(repoRoot, 'src', 'host', 'index.ts')).href)
  const gateway = new SuperworkerRecordsGateway({
    workspaceFiles: hostWorkspaceFiles(fakeWorkspaceFiles(record)),
    /* The real host resolves a session's workspace from its header's cwd. */
    sessions: { get: () => ({ header: { cwd: workspaceRoot } }) },
    sandboxPolicy: { workspaceRoot },
    /* Where the issue pool's weight table is read from, when a case wants a host with no table at all:
     * the shipped plugin folder is the default and is what a real deployment reads. */
    weightsFolder,
    /* No further services on this stand-in: every reading the panel asks for above answers from the
     * workspace-files port, and a service that is missing is a reading the panel has words for
     * rather than an error. The one exception is the agent registry: the stranded judgment asks it
     * who is alive, and a host that cannot answer says nobody is (that is the whole reading), so a
     * case that wants the judgment has to hand a roster over. */
    get: (name) => (name === 'agents' ? agents : undefined),
    provide: () => undefined,
  })

  /** The face the generated remote client would hand out: every call answers `{ ok, value }`. */
  const asked = []
  /* Every standing-corner press a case made, with the door it named and the answer that case chose to give it. */
  const consulted = []
  /* Every line advance and every cell retry a case made: the two writes the 当前页's own stage and
   * drawer hand out. An advance's entry is `{ cycle, sessionId, workspaceRoot }`, a retry's adds
   * the `node`; the answers are this boot's own. */
  const advanced = []
  const retried = []
  const wrapped = (run) => async (...values) => {
    try {
      return { ok: true, value: await run(...values) }
    } catch (error) {
      return { ok: false, error: { code: 'render-check', message: String(error) } }
    }
  }
  const remoteFace = {
    read: wrapped((...values) => { asked.push('read'); return gateway.read(...values) }),
    readSessions: wrapped((...values) => gateway.readSessions(...values)),
    readConfig: wrapped((...values) => gateway.readConfig(...values)),
    readGlobalConfig: wrapped((_sessionId, root) => ({
      workspaceRoot: root ?? workspaceRoot,
      ok: true,
      text: '',
      refusal: null,
      presetMode: 'general',
      entries: {
        code: { value: 'off', layer: 'default' },
        node_review_rounds: { value: '0', layer: 'default' },
        review_auto: { value: 'off', layer: 'default' },
        answer: { value: 'plain', layer: 'default' },
        worktree_mode: { value: 'off', layer: 'default' },
        starter_preset: { value: 'general', layer: 'default' },
      },
    })),
    /* The node doors answer from the same real gateway the record reads do: the inspector's reads
     * and writes over the mounted panel walk the engine at the root in play, the way the live host
     * serves them, so a case can follow a value onto the workspace it really landed on. */
    readNodeConfig: wrapped((sessionId, root, node) => gateway.readNodeConfig(sessionId, root, node)),
    setNodeConfig: wrapped((sessionId, root, node, key, value) => gateway.setNodeConfig(sessionId, root, node, key, value)),
    unsetNodeConfig: wrapped((sessionId, root, node, key, host) => gateway.unsetNodeConfig(sessionId, root, node, key, host)),
    /* The channel is a stream, not a call: the face hands out the same shape the mounted namespace
     * does — an async iterable whose `dispose` cancels it — so the panel under test subscribes to it
     * exactly the way it does on a real host. */
    watch: (sessionId, workspaceRoot) => {
      const controller = new AbortController()
      asked.push('watch')
      const stream = (async function* () {
        try {
          for await (const frame of gateway.watch(sessionId, workspaceRoot, controller.signal)) yield frame
        } catch {
          /* The mount is done: the stream ends with it. */
        }
      })()
      return Object.assign(stream, { dispose: () => { controller.abort() } })
    },
    consultRoute: wrapped((sessionId, workspaceRoot) => {
      consulted.push({ door: 'route', sessionId, workspaceRoot })
      return onConsult === undefined ? { ok: true, session: 'consult-check-session' } : onConsult({ door: 'route', sessionId, workspaceRoot })
    }),
    consultConduct: wrapped((sessionId, workspaceRoot) => {
      consulted.push({ door: 'conduct', sessionId, workspaceRoot })
      return onConsult === undefined ? { ok: true, session: 'consult-check-session' } : onConsult({ door: 'conduct', sessionId, workspaceRoot })
    }),
    consultInit: wrapped((sessionId, workspaceRoot) => {
      consulted.push({ door: 'init', sessionId, workspaceRoot })
      return onConsult === undefined ? { ok: true, session: 'consult-check-session' } : onConsult({ door: 'init', sessionId, workspaceRoot })
    }),
    advanceCycle: wrapped((sessionId, workspaceRoot, cycle) => {
      advanced.push({ cycle, sessionId, workspaceRoot })
      return { ok: true, session: `advance-${cycle}-session` }
    }),
    retryNode: wrapped((sessionId, workspaceRoot, cycle, node) => {
      retried.push({ cycle, node, sessionId, workspaceRoot })
      return { ok: true, session: `retry-${node}-session` }
    }),
  }

  /* ---- boot the plugin the way the shell does ---- */
  const { ledger, slots } = fakeSlotRoster()
  const provided = {}
  /* The quick start's memory rides the settings document with the panel's other preferences: a case
   * that wants the first-run modal asks for `guideSeen: false`, and every other case stands on a
   * reader who has already seen it. */
  const form = settingsForm ?? fakeSettingsForm(guideSeen ? { guideSeen: true, guideVersions: { core: 3 } } : {}, { watchCount: true })
  const services = {
    'remote:superworker': remoteFace,
    slots,
    ...(withConfigForms && !lateConfigForms ? { configForms: { get: () => form } } : {}),
    uiWorkspace: { openSession: () => undefined },
  }
  if (sessionsService !== undefined) services.sessions = sessionsService
  /* Injections waiting on a name nothing serves yet. Cordis runs the callback only once *every* name
   * the call declares is available, so a service nobody serves is a callback that never comes — and
   * the stand-in says the same thing instead of firing every callback regardless. `deliverConfigForms`
   * is what puts the settings service in place and fires what it completed. */
  const waiting = []
  const serves = (names) => names.every((name) => services[name] !== undefined)
  const ctx = {
    get: (name) => services[name],
    inject: (names, callback) => {
      if (serves(names)) callback(ctx)
      else waiting.push({ names, callback })
    },
    effect: (run, name) => {
      const off = run()
      const dispose = () => { if (typeof off === 'function') off() }
      ctx.effects.push({ name, dispose })
      return dispose
    },
    effects: [],
    provide: (key, value) => { provided[key] = value },
  }
  client.apply(ctx)

  const panel = provided[client.SERVICE_KEY]
  if (panel === undefined) throw new Error('the plugin provided no panel')

  /* ---- mount it, and let every read it starts land before judging ---- */
  const container = window.document.getElementById('app')
  const reactRoot = createRoot(container)
  const inFlight = []
  const track = (promise) => { inFlight.push(promise.catch(() => undefined)); return promise }
  const port = {
    ...panel.port,
    read: (id, root, signal) => track(panel.port.read(id, root, signal)),
    readSessions: (id, root, signal) => track(panel.port.readSessions(id, root, signal)),
    readGlobalConfig: (id, root) => track(panel.port.readGlobalConfig(id, root)),
    /* The panel subscribes once and draws frames; a case waits for the first frame the way it waits
     * for its reads, so "let the reading land" still means what it says. */
    watch: (id, root, onFrame) => {
      let land
      track(new Promise((resolve) => { land = resolve }))
      return panel.port.watch(id, root, (frame) => { land(); onFrame(frame) })
    },
  }
  const settle = async () => {
    for (let round = 0; round < 6; round++) {
      const pending = inFlight.splice(0)
      if (pending.length === 0) return
      await act(async () => { await Promise.all(pending) })
    }
  }

  if (beforePort !== undefined) await beforePort(port)
  await act(async () => {
    /* `windows` is the panel api's own forwarding face over the context's `sessions` service — the
     * same object the slot's inject hands the real panel. */
    reactRoot.render(React.createElement(panel.Panel, { port, sessionId, prefs: withPrefs ? panel.prefs : undefined, useSessions, workspaces, windows: panel.windows, openSession }))
  })
  await settle()

  const rerender = async () => {
    await act(async () => {
      reactRoot.render(React.createElement(panel.Panel, { port, sessionId, prefs: withPrefs ? panel.prefs : undefined, useSessions, workspaces, windows: panel.windows, openSession }))
    })
    await settle()
  }

  /* The held-back settings service arrives now: put it in place, then let every injection it
   * completed run — the form attaches and the store reads the document, a beat after first draw. */
  const deliverConfigForms = async () => {
    services.configForms = { get: () => form }
    await act(async () => {
      for (let round = 0; round < 8; round += 1) {
        const ready = waiting.filter((one) => serves(one.names))
        if (ready.length === 0) return
        for (const one of ready) {
          waiting.splice(waiting.indexOf(one), 1)
          one.callback(ctx)
        }
      }
    })
    await settle()
  }

  const unmount = async () => {
    await act(async () => { reactRoot.unmount() })
    console.error = realError
    putBack('IS_REACT_ACT_ENVIRONMENT', page.actEnvironment)
    page.restore()
  }

  return {
    window,
    React,
    act,
    client,
    loaded,
    panel,
    provided,
    ledger,
    container,
    form,
    asked,
    consulted,
    advanced,
    retried,
    consoleErrors,
    /* The panel's own port object — a case that holds one write open to judge a control mid-flight
     * replaces a member on this object (the panel looks its members up at call time). */
    port,
    settle,
    rerender,
    deliverConfigForms,
    unmount,
    tabs: () => [...container.querySelectorAll('.superworker-tab')],
    /* Open one view, by whichever road it stands on at this moment.
     *
     * The row holds only what the reader pinned, so a view can be a tab in the row, an item under
     * the menu, or — for the settings page alone — the gear at the header's right end. A case asking
     * "does pressing this view show its pane" should not also be asserting which of those it
     * currently is: that is a choice the reader makes, and `client-view` is the file that measures
     * it. Returns `undefined` instead of throwing when the view stands nowhere, so a caller can
     * assert with its own words. */
    openView: async (pane) => {
      const find = () => container.querySelector(`.superworker-tab[aria-controls="${pane}"]`)
        ?? container.querySelector(`.superworker-more-pick[aria-controls="${pane}"]`)
        ?? container.querySelector(`.superworker-gear[aria-controls="${pane}"]`)
      let control = find()
      if (control === null) {
        const trigger = container.querySelector('.superworker-more-trigger')
        if (trigger === null) return undefined
        await act(async () => { trigger.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
        control = find()
        if (control === null) return undefined
      }
      await act(async () => { control.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
      await settle()
      return control
    },
  }
}

/**
 * Run one case body over a mounted panel, and always put the panel down: the mount goes up, the
 * body runs, `unmount` runs whether the body passed or went red, and the empty-console reading is
 * taken at the very end — the two lines every case used to restate at its own tail.
 *
 * The point is the red path: an assertion that failed mid-body used to leave the panel mounted, and
 * a panel holding a watch stream or the stopwatch interval kept the runner open — one red case
 * degraded into a hung file. Here the `finally` is the wrapper's own, so the body cannot forget it.
 *
 * @param options - the `mountBuiltPanel` arguments, verbatim.
 * @param run - the case body, handed the mounted panel.
 */
export async function withMountedPanel(options, run) {
  const mounted = await mountBuiltPanel(options)
  try {
    await run(mounted)
  } finally {
    await mounted.unmount()
  }
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
}

/**
 * The board's own opener, one copy for the files that measure the node page: the mount goes up
 * through `withMountedPanel`, the `pane-nodes` view opens the way the reader opens it (the row, the
 * menu, wherever it stands — `openView`'s own road), and the page settles before the body judges.
 *
 * `mode` is the optional sub-mode the board opens on: `'map'` holds the board to the map drawing.
 * `before` runs after the mount but before the pane opens — the one case that lays a box down while
 * the drawing is not yet measuring itself needs it.
 *
 * @param options - `record` and every other `mountBuiltPanel` argument, plus `mode` and `before`.
 * @param run - the case body, handed the mounted panel with the board pane open.
 */
export function openBoardPane({ record, mode, before, ...extra }, run) {
  return withMountedPanel({ record, ...extra }, async (mounted) => {
    if (before !== undefined) await before(mounted)
    const control = await mounted.openView('pane-nodes')
    assert.notEqual(control, undefined, 'the board pane did not open')
    if (mode === 'map') {
      assert.equal(mounted.container.querySelector('#node-mode-map')?.getAttribute('aria-pressed'), 'true', 'the board opens on the map')
    }
    await run(mounted)
  })
}

/**
 * The delivered past's own opener: the mount goes up through `withMountedPanel`, the `pane-wins`
 * view opens the way the reader opens it (the row, wherever it stands), and the page settles before
 * the body judges. The past is a view of its own now, not a drawing of the board.
 */
export function openWinsPane({ record, before, ...extra }, run) {
  return withMountedPanel({ record, ...extra }, async (mounted) => {
    if (before !== undefined) await before(mounted)
    const control = await mounted.openView('pane-wins')
    assert.notEqual(control, undefined, 'the delivered past pane did not open')
    await run(mounted)
  })
}
