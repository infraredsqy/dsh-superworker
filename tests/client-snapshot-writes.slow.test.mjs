/* The record on screen as a stale snapshot: every business setting that rides that record stands
 * read-only while the banner is up, and a fresh reading for the same workspace restores explicit
 * edits. The first case drives the built panel over a throwaway project laid down by the engine
 * itself, every read/config write going through the real gateway and onto real disk; the second
 * stubs the config port so the project mode panel's preview, revert and starter backfill can be
 * exercised without a started record.
 *
 * What is pinned is the write boundary, not the panel's words: while the snapshot stands no write
 * request leaves the views and the files on disk stay put; once a fresh reading lands an explicit
 * edit changes only the target it names, and drafts typed against the old reading never ride
 * along. The instructions and sparks panes keep their existing read-only behaviour and recover
 * with the reading; the local appearance preference keeps its own seam.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 * Whole-file slow: every case mounts the built panel under jsdom (one also drives the real engine),
 * so `npm test` holds this file out of the fast lane and `SW_SLOW=1 npm test` is the one tier that
 * runs it.
 *
 *   SW_SLOW=1 node --test tests/client-snapshot-writes.slow.test.mjs
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bundleSkip, withMountedPanel } from './helpers/client-shell.mjs'
import { press, type } from './helpers/client-interact.mjs'
import { fakeSettingsForm } from './helpers/dsh-standins.mjs'
import { fakeContext } from './helpers/host-context.mjs'
import { readPage } from './helpers/workspace-files-port.mjs'
import { pinHome } from './helpers/env.mjs'
import { spark } from './helpers/record-fixtures.mjs'
import { chain, configRecord, entry, lineReading, projectReading } from './config-picker.helpers.mjs'
import { project as throwawayProject } from './helpers/superworker-project.mjs'
import { SuperworkerRecordsGateway } from '../src/host/gateway.ts'
import { NOT_FOUND } from '../src/host/records.ts'
import { PANEL_PREF_FIELDS } from '../src/host/settings-fields.ts'
import { zh } from '../src/client/locales/zh.ts'

/* The machine layer and the DSH skill root are pinned to a throwaway home: this file never reads
 * or writes the operator's own machine settings. */
const pinned = pinHome(['SUPERWORKER_HOME_DIR', 'DSH_HOME'], 'superworker-snapshot-writes-home-')
after(() => { pinned.restore() })

const SESSION = 'snapshot-session'

/** The words the panel draws come off the locale table, so copy may move without this file moving. */
const wordOf = (key) => zh[key]

const enabled = (b) => !!b && !b.disabled && !b.readOnly && !b.closest('[hidden],[inert],fieldset:disabled')

/** One throwaway project on real disk, seeded with an editable project, line and node layer. */
async function seededProject() {
  const { root, done } = await throwawayProject()
  const data = join(root, '.superworker')
  const write = (name, value) => writeFileSync(join(data, name), JSON.stringify(value), 'utf8')
  write('ideas.json', {
    nodes: {
      n1: { title: 'the only cell', mode: 'auto', status: 'todo', dependencies: [], created_at: '2026-01-01T00:00:00.000Z' },
    },
  })
  write('state.json', {
    cycles: [{
      id: 'the-line',
      title: 'the line',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-02T00:00:00.000Z',
      policies: {},
      holding: [],
      path: [],
      nodes: ['n1'],
    }],
  })
  write('config.json', { parallel: 3 })
  write('instructions.json', {
    instructions: [{ id: 'i1', text: 'a sentence', scope: 'global', target: 'stage', state: 'live', cycle: null, node: null, at: '2026-01-01T00:00:00.000Z' }],
  })
  write('sparks.json', {
    version: 1,
    sparks: { 's-open': spark({ id: 's-open', created_at: '2026-01-10T00:00:00.000Z' }) },
  })
  mkdirSync(join(data, 'issues'), { recursive: true })
  writeFileSync(join(data, 'issues', 'issues.json'), JSON.stringify({ issues: {} }), 'utf8')
  mkdirSync(join(data, 'nodes', 'n1'), { recursive: true })
  writeFileSync(join(data, 'nodes', 'n1', 'config.json'), JSON.stringify({ host: 'alpha-host' }), 'utf8')
  const read = (name) => JSON.parse(readFileSync(join(data, name), 'utf8'))
  return {
    root,
    data,
    done,
    project: () => read('config.json').parallel,
    linePolicy: () => read('state.json').cycles.find((cycle) => cycle.id === 'the-line')?.policies?.parallel ?? null,
    nodeHost: () => read('nodes/n1/config.json').host,
  }
}

/** The real workspace-files port over one throwaway project's tree, shaped as the gateway reads it. */
function diskPort(root) {
  const local = (run) => async (scope, relative, ...rest) => {
    assert.equal(scope.workspaceRoot, root)
    const p = join(root, relative)
    try {
      return run(p, ...rest)
    } catch (error) {
      if (error.code === 'ENOENT') error.code = NOT_FOUND
      throw error
    }
  }
  return {
    list: local((p) => ({
      path: p,
      entries: readdirSync(p, { withFileTypes: true })
        .map((entry) => ({ name: entry.name, type: entry.isDirectory() ? 'directory' : 'file' })),
      truncated: false,
    })),
    read: local((p, range) => readPage(readFileSync(p, 'utf8'), range)),
  }
}

/**
 * Track every port call a case stubbed or routed itself. The shared mount only awaits the reads
 * it wrapped at boot; these promises are what let a case drain the real engine's answers inside
 * `act` instead of leaving React updates to land after the fact.
 */
function tracked() {
  const pending = new Set()
  const track = (run) => (...args) => {
    const promise = run(...args)
    pending.add(promise)
    promise.catch(() => undefined).finally(() => { pending.delete(promise) })
    return promise
  }
  return { pending, track }
}

/** Let every tracked call land (and everything its landing starts) while React is inside act. */
async function drain(mounted, pending) {
  for (let round = 0; round < 200; round += 1) {
    if (pending.size > 0) {
      const batch = [...pending]
      await mounted.act(async () => { await Promise.all(batch.map((promise) => promise.catch(() => undefined))) })
      continue
    }
    await mounted.act(async () => { await new Promise((resolve) => setImmediate(resolve)) })
    if (pending.size === 0) return
  }
  throw new Error('the tracked port work did not settle')
}

test('a stale snapshot keeps every config write off the real record; a fresh reading restores explicit edits only', { skip: bundleSkip }, async () => {
  const seeded = await seededProject()
  const calls = []
  let locked = false
  let receiver = null
  try {
    const gate = new SuperworkerRecordsGateway(fakeContext({ root: seeded.root, port: diskPort(seeded.root) }).ctx)
    const { pending, track } = tracked()
    const form = fakeSettingsForm({ guideSeen: true, guideVersions: { core: 3 } }, { writeLog: true })
    const firstFrame = async () => {
      const controller = new AbortController()
      for await (const frame of gate.watch(SESSION, seeded.root, controller.signal)) {
        controller.abort()
        return frame
      }
      throw new Error('the gateway yielded no frame')
    }
    await withMountedPanel({
      record: {},
      workspaceRoot: seeded.root,
      sessionId: SESSION,
      settingsForm: form,
      beforePort: (port) => {
        /* The stream is driven by hand so every delivered frame lands inside act, the way a
         * pushed host frame does; the frames themselves are the gateway's own real readings. */
        port.watch = (_sid, _root, receive) => {
          receiver = receive
          return () => { if (receiver === receive) receiver = null }
        }
        for (const key of ['readConfig', 'readLineConfig', 'readNodeConfig', 'readGlobalConfig', 'readPluginEvents']) {
          port[key] = track(gate[key].bind(gate))
        }
        for (const key of ['setConfig', 'unsetConfig', 'setLineConfig', 'unsetLineConfig', 'setNodeConfig', 'unsetNodeConfig', 'applyGlobalPreset', 'backfillProjectPreset', 'dismissPluginEvent', 'setGlobalConfig']) {
          const real = gate[key].bind(gate)
          port[key] = track(async (...args) => {
            const item = { key, args, when: locked ? 'stale' : 'live' }
            calls.push(item)
            /* The machine layer is intercepted here: a regression must be caught without a
             * write into the operator's own settings, and the fix must never reach this line. */
            if (key === 'applyGlobalPreset' || key === 'setGlobalConfig') {
              item.intercepted = true
              return { ok: false, code: 'no-write-channel' }
            }
            const answer = await real(...args)
            item.ok = answer.ok
            return answer
          })
        }
      },
    }, async (mounted) => {
      const q = (selector) => mounted.container.querySelector(selector)
      const all = (selector) => [...mounted.container.querySelectorAll(selector)]
      const drainNow = () => drain(mounted, pending)
      const deliver = async (frame) => {
        await mounted.act(async () => { receiver?.(frame) })
        await drainNow()
      }
      const banner = () => q('.superworker-snapshot-tag')?.textContent ?? null
      const projectInput = () => q('#pane-config .superworker-cfgrow[data-key="parallel"] input.superworker-numword')
      const hostInput = () => q('.superworker-inspector [data-key="host"] input')
      const mapCard = () => q('[data-id="n1"].superworker-mnode')
      const quickEntry = () => q('.superworker-mquick[data-id="n1"]')
      const scopeButton = (scope) => all('#pane-config .superworker-cfgband .superworker-segbtn')
        .find((button) => button.textContent === wordOf(scope))
      const showMapWithInspector = async () => {
        await mounted.openView('pane-nodes')
        const mapButton = q('#node-mode-map')
        if (mapButton !== null && mapButton.getAttribute('aria-pressed') !== 'true') await press(mounted, mapButton)
        await drainNow()
        assert.notEqual(mapCard(), null, 'the map card is drawn')
        if (!mapCard().classList.contains('is-focused')) await press(mounted, mapCard())
        await drainNow()
        assert.notEqual(quickEntry(), null, 'the quick config entry stands')
        await press(mounted, quickEntry())
        await drainNow()
        assert.notEqual(hostInput(), null, 'the node inspector host row is drawn')
      }
      const enter = async (field, value) => {
        await type(mounted, field, value)
        await mounted.act(async () => {
          field.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        })
        await drainNow()
      }

      /* ---- the live record and the two pre-opened forms ---- */
      const good = await firstFrame()
      await deliver(good)
      assert.equal(banner(), null, 'a verified reading shows no snapshot banner')

      await mounted.openView('pane-config')
      await drainNow()
      const search = q('#pane-config .superworker-cfgsearch input')
      assert.notEqual(search, null, 'the project settings page is drawn')
      await type(mounted, search, 'parallel')
      await drainNow()
      assert.notEqual(projectInput(), null, 'the project parallel row is drawn')
      assert.equal(projectInput().value, '3')
      /* An uncommitted edit, typed against the live reading, before the snapshot arrives. */
      await type(mounted, projectInput(), '5')
      assert.equal(projectInput().value, '5')

      await showMapWithInspector()
      assert.equal(hostInput().value, 'alpha-host')
      await type(mounted, hostInput(), 'draft-host')
      assert.equal(hostInput().value, 'draft-host')

      /* ---- the read fails: the panel keeps the verified reading as an explicit snapshot ---- */
      locked = true
      await deliver({
        workspaceRoot: seeded.root,
        at: Date.now(),
        reading: null,
        sessions: null,
        failure: { code: 'not-connected' },
      })
      assert.equal(banner(), wordOf('panel.snapshot.readonly'), 'the read-only snapshot banner stands')
      assert.equal(seeded.project(), 3, 'the project file still holds its reading')
      assert.equal(seeded.linePolicy(), null, 'the line still holds no policy')
      assert.equal(seeded.nodeHost(), 'alpha-host', 'the node file still holds its reading')

      /* Both pre-opened forms drew out; the drafts typed against the old reading died with it. */
      assert.equal(enabled(hostInput()), false, 'the pre-opened inspector host row is disabled')
      assert.equal(hostInput().value, 'alpha-host', 'the inspector draft did not survive the snapshot')
      assert.equal(enabled(projectInput()), false, 'the pre-opened project row is disabled')
      assert.equal(projectInput().value, '3', 'the project draft did not survive the snapshot')

      /* Keyboard submit, on the stale inspector: no write leaves the view. */
      await enter(hostInput(), 'keyboard-host')
      /* Blur submit through the same text row. */
      await mounted.act(async () => {
        hostInput().focus()
        hostInput().dispatchEvent(new mounted.window.FocusEvent('focusout', { bubbles: true }))
      })
      await drainNow()
      assert.deepEqual(calls, [], 'no write request left the stale inspector')

      /* Back on the pre-opened settings page: keyboard submit and the stepper click both stay put. */
      await mounted.openView('pane-config')
      await drainNow()
      assert.equal(enabled(projectInput()), false, 'the project row is still disabled')
      await enter(projectInput(), '2')
      const stepper = all('#pane-config .superworker-cfgrow[data-key="parallel"] .superworker-numstep button')
      assert.equal(stepper.length, 2, 'the count row carries its two stepper hands')
      assert.equal(enabled(stepper[1]), false, 'the stepper is drawn out while stale')
      await press(mounted, stepper[1])
      await drainNow()
      assert.deepEqual(calls, [], 'no project write left the stale settings page')
      assert.equal(seeded.project(), 3)

      /* The line page is reachable while stale and reads, but its inherited field sends nothing. */
      await press(mounted, scopeButton('config.scope.line'))
      await drainNow()
      const lineInput = () => q('#pane-config .superworker-cfgrow[data-key="parallel"] input.superworker-numword')
      assert.notEqual(lineInput(), null, 'the line parallel row is drawn')
      assert.equal(lineInput().value, '3', 'the line reads the inherited project value')
      assert.equal(enabled(lineInput()), false, 'the line row is disabled while stale')
      await enter(lineInput(), '1')
      assert.deepEqual(calls, [], 'no line write left the stale line page')
      assert.equal(seeded.linePolicy(), null)
      await press(mounted, scopeButton('config.scope.project'))
      await drainNow()

      /* Instructions and sparks keep their existing read-only behaviour and recover afterwards. */
      await mounted.openView('pane-notes')
      await drainNow()
      assert.notEqual(q('#pane-notes [data-note]'), null, 'the instruction pane draws its note')
      assert.equal(all('#pane-notes [data-note] button').length, 0, 'instructions draw no write hands while stale')
      await mounted.openView('pane-spark')
      await drainNow()
      assert.notEqual(q('#pane-spark [data-spark]'), null, 'the spark pane draws its idea')
      assert.equal(all('#pane-spark [data-spark] button').length, 0, 'sparks draw no write hands while stale')

      /* The quick start still opens and reads the machine layer; its preset choice cannot land. */
      await press(mounted, q('#superworker-guide-door'))
      await drainNow()
      const codeTrack = () => q('.superworker-tour-sp-track[data-preset="code"]')
      assert.notEqual(codeTrack(), null, 'the quick start tour is drawn')
      assert.equal(enabled(codeTrack()), false, 'the quick start preset is drawn out while stale')
      await press(mounted, codeTrack())
      await drainNow()
      assert.equal(q('.superworker-tour-sp-confirm'), null, 'no confirmation preview opens for a stale choice')
      await press(mounted, q('.superworker-tour-skip'))
      await drainNow()
      assert.equal(q('.superworker-tour'), null, 'the quick start closes')
      assert.deepEqual(calls.filter((call) => call.key === 'applyGlobalPreset'), [], 'no machine-layer preset request left the stale guide')

      /* The panel's own preference document is not the record: its write still lands. */
      const prefWrites = form.writes.length
      let landed = false
      await mounted.act(async () => {
        landed = await mounted.panel.prefs.write(PANEL_PREF_FIELDS.mapStyle, 'plain')
      })
      assert.equal(landed, true, 'the local appearance preference still writes while stale')
      assert.ok(form.writes.length > prefWrites, 'the preference write reached the settings document')
      assert.equal(banner(), wordOf('panel.snapshot.readonly'), 'the snapshot banner still stands')

      /* ---- a fresh reading for the same workspace: the snapshot clears ---- */
      await press(mounted, q('.superworker-snapshot-act'))
      assert.notEqual(receiver, null, 'reconnect re-arms the watch')
      locked = false
      const fresh = await firstFrame()
      await deliver(fresh)
      assert.equal(banner(), null, 'the fresh reading clears the snapshot banner')
      assert.deepEqual(calls, [], 'recovering the reading wrote nothing by itself')

      /* Explicit edits now land on exactly their own targets. */
      await mounted.openView('pane-config')
      await drainNow()
      assert.equal(enabled(projectInput()), true, 'the project row is live again')
      assert.equal(projectInput().value, '3', 'the fresh reading is the value the row shows')
      await enter(projectInput(), '4')
      assert.equal(seeded.project(), 4, 'the project file holds the explicit edit')
      assert.equal(projectInput().value, '4', 'the project row shows its read-back')
      assert.equal(calls.length, 1)
      assert.equal(calls[0].key, 'setConfig')
      assert.deepEqual(calls[0].args.slice(2), ['parallel', '4'])

      await press(mounted, scopeButton('config.scope.line'))
      await drainNow()
      assert.notEqual(lineInput(), null, 'the line row comes back')
      assert.equal(enabled(lineInput()), true, 'the line row is live again')
      await enter(lineInput(), '1')
      assert.equal(String(seeded.linePolicy()), '1', 'the line policy holds the explicit edit')
      assert.equal(seeded.project(), 4, 'the project edit was not touched by the line edit')
      assert.equal(calls.length, 2)
      assert.equal(calls[1].key, 'setLineConfig')
      assert.deepEqual(calls[1].args.slice(2), ['the-line', 'parallel', '1'])

      await showMapWithInspector()
      assert.equal(enabled(hostInput()), true, 'the inspector host row is live again')
      assert.equal(hostInput().value, 'alpha-host')
      await enter(hostInput(), 'beta-host')
      assert.equal(seeded.nodeHost(), 'beta-host', 'the node file holds the explicit edit')
      assert.equal(calls.length, 3)
      assert.equal(calls[2].key, 'setNodeConfig')
      assert.deepEqual(calls[2].args.slice(2), ['n1', 'host', 'beta-host'])
      assert.equal(seeded.project(), 4, 'the project edit was not touched by the node edit')
      assert.equal(String(seeded.linePolicy()), '1', 'the line edit was not touched by the node edit')

      /* Recovered panes keep their write hands; nothing was ever sent under the old reading. */
      await mounted.openView('pane-notes')
      await drainNow()
      assert.ok(all('#pane-notes [data-note] button').length > 0, 'instructions regain their write hands after recovery')
      await mounted.openView('pane-spark')
      await drainNow()
      assert.ok(all('#pane-spark [data-spark] button').length > 0, 'sparks regain their write hands after recovery')
      assert.equal(calls.filter((call) => call.when === 'stale').length, 0, 'no write was sent while the snapshot stood')
      for (const call of calls) {
        assert.ok(call.args[1] === '' || call.args[1] === seeded.root, 'every write named the read workspace or this session\'s own root')
      }
    })
  } finally {
    seeded.done()
  }
})

test('the project mode panel draws out preview, revert and starter backfill while stale, and recovers', { skip: bundleSkip }, async () => {
  const project = projectReading(
    {
      code: entry('off', 'project', chain),
      parallel: entry('1', 'project', chain),
    },
    { missingCode: true },
  )
  const writes = []
  const { pending, track } = tracked()
  let pushFrame = null
  let savedReading = null
  const settingsForm = fakeSettingsForm({ guideSeen: true, guideVersions: { core: 3 } }, { writeLog: true })

  await withMountedPanel({
    record: configRecord(),
    settingsForm,
    beforePort: (port) => {
      port.readConfig = track(async () => project)
      port.readLineConfig = track(async () => lineReading())
      const record = (door, ...args) => { writes.push([door, ...args]); return { ok: true, text: '' } }
      port.setConfig = track(async (_sid, _root, key, value) => record('setConfig', key, value))
      port.unsetConfig = track(async (_sid, _root, key, host) => record('unsetConfig', key, host ?? ''))
      port.setLineConfig = track(async (_sid, _root, cycle, key, value) => record('setLineConfig', cycle, key, value))
      port.unsetLineConfig = track(async (_sid, _root, cycle, key, host) => record('unsetLineConfig', cycle, key, host ?? ''))
      port.backfillProjectPreset = track(async (_sid, _root, preset) => record('backfill', preset))
      port.applyGlobalPreset = track(async (_sid, _root, preset) => record('applyGlobalPreset', preset))
      const realWatch = port.watch.bind(port)
      port.watch = (sid, root, onFrame) => {
        pushFrame = onFrame
        return realWatch(sid, root, (next) => {
          if (next.reading !== null) savedReading = next
          onFrame(next)
        })
      }
    },
  }, async (mounted) => {
    const q = (selector) => mounted.container.querySelector(selector)
    const all = (selector) => [...mounted.container.querySelectorAll(selector)]
    const drainNow = () => drain(mounted, pending)
    const banner = () => q('.superworker-snapshot-tag')?.textContent ?? null
    const push = async (frame) => {
      await mounted.act(async () => { pushFrame(frame) })
      await drainNow()
    }

    await mounted.openView('pane-config')
    await drainNow()
    assert.notEqual(q('#pane-config .superworker-cfgmode'), null, 'the project mode panel is drawn')
    await press(mounted, q('#pane-config .superworker-cfgmode-delta'))
    const reverts = () => all('#pane-config .superworker-cfgdelta-revert')
    assert.ok(reverts().length >= 2, 'the adjustments list offers its reverts')
    assert.equal(enabled(reverts()[0]), true, 'a revert is live while the reading is fresh')

    /* A half-confirmed preset preview opened before the snapshot. */
    const generalCard = () => all('#pane-config .superworker-cfgmode-card').find((button) => button.classList.contains('is-general'))
    await press(mounted, generalCard())
    assert.notEqual(q('#pane-config .superworker-cfgmode-preview .is-primary'), null, 'the preset preview opens')
    assert.equal(writes.length, 0, 'opening the preview writes nothing')

    await push({
      workspaceRoot: savedReading.workspaceRoot,
      at: savedReading.at + 1000,
      reading: null,
      sessions: null,
      failure: { code: 'not-connected' },
    })
    assert.equal(banner(), wordOf('panel.snapshot.readonly'), 'the snapshot banner stands')
    assert.equal(q('#pane-config .superworker-cfgmode-preview'), null, 'the old preview did not stand into the snapshot')
    assert.equal(all('#pane-config .superworker-cfgmode-card').every((button) => button.disabled), true,
      'the preset mode cards are drawn out while stale')
    assert.equal(reverts().every((button) => button.disabled), true, 'the adjustment reverts are drawn out while stale')
    const backfill = () => q('#pane-config .superworker-cfgnotice .superworker-cfgpreset')
    assert.notEqual(backfill(), null, 'the starter backfill notice still stands')
    assert.equal(enabled(backfill()), false, 'the starter backfill is drawn out while stale')

    /* Forced presses on every writing control send nothing. */
    for (const control of [...all('#pane-config .superworker-cfgmode-card'), ...reverts(), backfill()]) {
      await press(mounted, control)
    }
    await drainNow()
    assert.deepEqual(writes, [], 'no project, line or machine write left the stale mode panel')

    /* A fresh reading re-enables the mode panel; an explicit choice writes only project preset keys. */
    await push({ ...savedReading, at: savedReading.at + 5000 })
    assert.equal(banner(), null, 'the fresh reading clears the snapshot')
    assert.deepEqual(writes, [], 'recovery itself wrote nothing')
    assert.equal(enabled(generalCard()), true, 'the preset cards are live again')
    await press(mounted, generalCard())
    const apply = () => q('#pane-config .superworker-cfgmode-preview .is-primary')
    assert.notEqual(apply(), null, 'the recovered preview opens')
    await press(mounted, apply())
    await drainNow()
    assert.ok(writes.length > 0, 'the explicit preset apply wrote')
    assert.equal(writes.every(([door]) => door === 'setConfig'), true, 'the project preset apply wrote the project layer alone')
  })
})
