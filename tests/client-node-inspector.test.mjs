/* The map's node inspector panel: the head's status is the model's own bucket and the state
 * vocabulary's own word, the close control and the Escape key both hand the closing back, a
 * reopened panel re-reads the node's config instead of carrying a stale copy, and a delivered
 * node renders read-only while a live node's switch writes straight through to the node scope.
 *
 * The view is a `.tsx`, so the file compiles it once with the repo's own bundler into the
 * workspace `.tmp/` and imports that — react stays external, and the jsdom page is in place
 * before the module loads.
 *
 *   node --test tests/client-node-inspector.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'

const REPO = join(import.meta.dirname, '..')
const OUT = join(REPO, '.tmp', 'test-node-inspector')
process.once('exit', () => rmSync(OUT, { recursive: true, force: true }))

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>')
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { bucketOf } = await import('../src/model/index.ts')
const { inspectorStatusWord } = await import('../src/client/shared/words.ts')
const { createLocalePort } = await import('../src/client/seams/locale.ts')
const t = createLocalePort().getSnapshot().t

/* The view, compiled once: react left external, the relative graph bundled in. */
const { rolldown } = await import('rolldown')
await rm(OUT, { recursive: true, force: true })
await mkdir(OUT, { recursive: true })
{
  const bundle = await rolldown({
    input: join(REPO, 'src', 'client', 'views', 'node-inspector.tsx'),
    external: [/^react($|\/)/u],
    platform: 'neutral',
  })
  const { output } = await bundle.generate({ format: 'esm', entryFileNames: 'inspector.mjs' })
  await bundle.close()
  await writeFile(join(OUT, 'inspector.mjs'), output[0].code, 'utf8')
}
const { NodeInspector } = await import(pathToFileURL(join(OUT, 'inspector.mjs')).href)

/** A node reading pared to what the panel reads: identity, state, gate, hold and readiness. */
function nodeReading(over = {}) {
  return {
    id: 'n1',
    title: '实施读取路径',
    state: 'todo',
    running: false,
    ready: true,
    gate: null,
    dependencies: [],
    openDependencies: [],
    heldBy: [],
    ownedBy: [],
    createdAt: null,
    ...over,
  }
}

/** The config entries the panel's page grows out of: the two common rows and the kit pair. */
function nodeEntries(over = {}) {
  return {
    model: { value: { dsh: 'zai/glm-5.4' }, layer: 'node', layers: ['node', 'cycle', 'project'], sources: { dsh: 'node' } },
    host: { value: 'antigravity', layer: 'node', layers: ['node', 'cycle', 'project'] },
    code: { value: 'on', layer: 'default', layers: ['node', 'cycle', 'project', 'global'] },
    test_tier: { value: 'full', layer: 'default', layers: ['node', 'project', 'global'], options: ['full', 'minimal'] },
    doc_sync: { value: 'on', layer: 'default', layers: ['node', 'cycle', 'project', 'global'] },
    node_review_rounds: { value: 'unlimited', layer: 'default', layers: ['node', 'cycle', 'project', 'global'] },
    on_review_limit: { value: 'stop', layer: 'default', layers: ['node', 'cycle', 'project', 'global'], options: ['stop', 'continue'] },
    ...over,
  }
}

/** A port that answers reads out of one table and records every write, so a case can ask what landed. */
function fakePort(entries) {
  const calls = { read: 0, readNodes: [], set: [], unset: [] }
  return {
    calls,
    async readNodeConfig(_sessionId, _workspaceRoot, nodeId) {
      calls.read += 1
      calls.readNodes.push(nodeId)
      return { workspaceRoot: 'W', ok: true, text: '', refusal: null, entries, routes: [] }
    },
    async setNodeConfig(_sessionId, _workspaceRoot, nodeId, key, value) {
      calls.set.push({ nodeId, key, value })
      return { ok: true, text: '' }
    },
    async unsetNodeConfig(_sessionId, _workspaceRoot, nodeId, key, host) {
      calls.unset.push({ nodeId, key, host })
      return { ok: true, text: '' }
    },
  }
}

/** Mount the panel the way the map stands it up: open, with a session to read through. */
async function mountInspector(props) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const view = {
    container,
    render: async (next) => {
      await React.act(async () => {
        root.render(React.createElement(NodeInspector, { ...props, ...next }))
      })
    },
    unmount: async () => {
      await React.act(async () => { root.unmount() })
      container.remove()
    },
  }
  await view.render({})
  return view
}

const baseProps = (port) => ({
  port,
  sessionId: 's1',
  workspaceRoot: 'W',
  host: 'dsh',
  onNote: () => {},
  onToggle: () => {},
  onRefresh: () => {},
  panelId: 'superworker-node-inspector',
})

test('the head status is the model bucket, said in the state vocabulary\'s own word', () => {
  assert.equal(bucketOf(nodeReading()), 'todo')
  assert.equal(bucketOf(nodeReading({ running: true })), 'run')
  assert.equal(bucketOf(nodeReading({ state: 'completed' })), 'done')
  assert.equal(bucketOf(nodeReading({ gate: { kind: 'checkpoint', since: null } })), 'gate')
  assert.equal(bucketOf(nodeReading({ state: 'shelved' })), 'shelved')
  assert.equal(inspectorStatusWord(t, nodeReading({ state: 'completed' }), 'done'), t('state.done'))
  assert.equal(inspectorStatusWord(t, nodeReading({ running: true }), 'run'), t('state.running'))
  assert.equal(inspectorStatusWord(t, nodeReading({ ready: true }), 'todo'), t('state.ready'))
  assert.equal(inspectorStatusWord(t, nodeReading({ ready: false }), 'todo'), t('state.next'))
  assert.equal(inspectorStatusWord(t, nodeReading({ state: 'shelved' }), 'shelved'), t('state.shelved'))
  assert.equal(
    inspectorStatusWord(t, nodeReading({ gate: { kind: 'manual', since: null } }), 'gate'),
    t('gate.manual'),
    'a gate says its own kind, not a second state word',
  )
})

test('the panel carries the node id, the bucket state and the close control, and Escape closes it', async () => {
  const port = fakePort(nodeEntries())
  let toggles = 0
  const view = await mountInspector({ ...baseProps(port), node: nodeReading({ running: true }), onToggle: () => { toggles += 1 } })
  try {
    const aside = view.container.querySelector('aside.superworker-inspector')
    assert.ok(aside, 'the panel is the one aside')
    assert.equal(aside.dataset.nodeId, 'n1')
    assert.equal(aside.dataset.state, 'run', 'the head wears the model\'s own bucket')
    assert.equal(aside.id, 'superworker-node-inspector', 'the entry pill can name the panel')
    assert.ok(aside.querySelector('.superworker-inspector-title')?.textContent.includes('实施读取路径'), 'the head reads the node\'s name')
    const close = aside.querySelector('.superworker-inspector-close')
    assert.ok(close, 'the head carries its own close control')
    close.click()
    assert.equal(toggles, 1, 'pressing × hands the closing back')
    aside.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    assert.equal(toggles, 2, 'Escape inside the panel closes it too')
    aside.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    assert.equal(toggles, 2, 'another key is left alone')
  } finally {
    await view.unmount()
  }
})

test('a reopened panel re-reads its node, and switching nodes reads the node it switched to', async () => {
  const port = fakePort(nodeEntries())
  const props = { ...baseProps(port), node: nodeReading() }
  const first = await mountInspector(props)
  let firstMounted = true
  let second = null
  try {
    const afterFirst = port.calls.read
    assert.ok(afterFirst > 0, 'opening reads the node config')
    await first.unmount()
    firstMounted = false
    second = await mountInspector(props)
    assert.ok(port.calls.read > afterFirst, 'reopening reads again — no copy carried across')
    await second.render({ node: nodeReading({ id: 'n2' }) })
    assert.equal(port.calls.readNodes.at(-1), 'n2', 'a switched node is read by its own id')
  } finally {
    if (firstMounted) await first.unmount()
    if (second !== null) await second.unmount()
  }
})

test('a delivered node gates every control it draws, and a switch press never reaches the port', async () => {
  const port = fakePort(nodeEntries())
  const view = await mountInspector({ ...baseProps(port), node: nodeReading({ state: 'completed' }) })
  try {
    const aside = view.container.querySelector('aside.superworker-inspector')
    assert.equal(aside.dataset.state, 'done')
    assert.ok(aside.classList.contains('is-readonly'), 'the delivered panel wears its read-only state')
    const controls = [...aside.querySelectorAll('.superworker-inspector-body button, .superworker-inspector-body input, .superworker-inspector-body select')]
    assert.ok(controls.length > 0, 'the body does draw the settings')
    const gated = aside.querySelectorAll('.superworker-cfggate[disabled]')
    assert.ok(gated.length > 0, 'controls are gated, not removed')
    /* A delivered node only reads: the fold controls stay live (folding is reading — the module
     * cards' chevrons and the common block's fold head alike), every write control is barred by
     * its disabled fieldset. */
    for (const control of controls) {
      if (control.classList.contains('superworker-cfgmod-chevbtn')) continue
      if (control.classList.contains('superworker-inspector-foldhead')) continue
      assert.ok(
        control.closest('fieldset[disabled]') !== null || control.disabled === true,
        'no write control survives a delivered node',
      )
    }
    const before = port.calls.set.length
    assert.ok(aside.querySelector('.superworker-inspector-ro') !== null, 'the read-only word is on the head')
    await React.act(async () => {
      aside.querySelector('.superworker-cfgswitch')?.click()
      await Promise.resolve()
    })
    assert.equal(port.calls.set.length, before, 'a switch press on a delivered node reaches nothing')
  } finally {
    await view.unmount()
  }
})

test('a live node\'s kit switch writes to the node scope, apart from the card\'s fold', async () => {
  const port = fakePort(nodeEntries())
  const view = await mountInspector({ ...baseProps(port), node: nodeReading({ running: true }) })
  try {
    const aside = view.container.querySelector('aside.superworker-inspector')
    assert.equal(aside.dataset.state, 'run')
    const kitSwitch = aside.querySelector('.superworker-cfgmod-kitctrl .superworker-cfgswitch')
    assert.ok(kitSwitch, 'the kit card carries its own switch, apart from the fold')
    assert.equal(kitSwitch.getAttribute('aria-checked'), 'true')
    await React.act(async () => {
      kitSwitch.click()
      await Promise.resolve()
    })
    assert.deepEqual(
      port.calls.set.at(-1),
      { nodeId: 'n1', key: 'code', value: 'off' },
      'the press writes the kit key on the node layer',
    )
  } finally {
    await view.unmount()
  }
})
