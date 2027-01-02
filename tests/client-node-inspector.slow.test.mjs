/* The map's node inspector panel: the head's status is the model's own bucket and the state
 * vocabulary's own word, the close control and the Escape key both hand the closing back, a
 * reopened panel re-reads the node's config instead of carrying a stale copy, and a delivered
 * node renders read-only while a live node's switch writes straight through to the node scope.
 * The head's 「只看自定义」 press folds the inherited rows away while keeping the group titles and
 * the parent controls, any group peeks open to reach the inherited fields, a value set inside a
 * peeked group survives the collapse, restoring the last custom value hands the whole form back,
 * an explicit node value equal to its parent's still counts as the node's own, under the filter
 * the group presses say which way they fold, and the hold itself survives one close/open of the
 * same node and resets for another node or workspace, handing the borrowed fold and scroll back
 * on the way out.
 * The form itself is the inspector's flat shape: named fold groups, no 「模块配置」 layer and no
 * cards between them, no count of custom keys in any state, every group open on arrival, a custom
 * row marked by its own dot (with an accessible name, the label ink left to the wide pages), and
 * the rows speaking the node — never the line's "that pipeline" copy.
 * The field help rides on top of the flat shape: every row's own name is the entry that shows its
 * sentence — a real button for Tab and Enter, a touch's tap, one sentence open at a time, Escape
 * taking the sentence down before the panel, a press outside the open row taking it too, and no
 * open sentence surviving its row (the filter, the fold, the node switch, the panel itself).
 *
 * The view is a `.tsx`, so the file compiles it once with the repo's own bundler into the
 * workspace `.tmp/` and imports that — react stays external, and the jsdom page is in place
 * before the module loads.
 *
 *   SW_SLOW=1 node --test tests/client-node-inspector.slow.test.mjs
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
const { overriddenOn, rowStatedOn } = await import('../src/client/shared/config-rows.ts')
const { createLocalePort } = await import('../src/client/seams/locale.ts')
const t = createLocalePort().getSnapshot().t

/* The view, compiled once: react left external, the relative graph bundled in. */
const { rolldown } = await import('rolldown')
await rm(OUT, { recursive: true, force: true })
await mkdir(OUT, { recursive: true })
{
  const bundle = await rolldown({
    input: join(REPO, 'src', 'client', 'views', 'node-inspector.tsx'),
    external: [/^react(-dom)?($|\/)/u],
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

/** The same chain with every value inherited — nothing on the node layer — plus the two runtime
 * knobs the filter folds. The base fixtures the 「只看自定义」 cases read. */
function inheritedEntries(over = {}) {
  return nodeEntries({
    model: { value: { dsh: 'zai/glm-5.4' }, layer: 'project', layers: ['node', 'cycle', 'project'], sources: { dsh: 'project' } },
    host: { value: 'dsh', layer: 'project', layers: ['node', 'cycle', 'project'] },
    parallel: { value: 2, layer: 'project', layers: ['node', 'cycle', 'project'] },
    when_shelved: { value: 'stop', layer: 'project', layers: ['node', 'cycle', 'project'], options: ['stop', 'continue'] },
    ...over,
  })
}

/** A port over one mutable chain: a write lands the key on the node layer, an unset hands the
 * key back to the inherited table it started from, and every read answers with what now holds —
 * the loop's read-back sees its own write, the way the real host answers. */
function livePort(inherited, nodeOverrides = {}) {
  const base = inherited
  const entries = { ...inherited, ...nodeOverrides }
  const calls = { read: 0, readNodes: [], set: [], unset: [] }
  return {
    entries,
    calls,
    async readNodeConfig(_sessionId, _workspaceRoot, nodeId) {
      calls.read += 1
      calls.readNodes.push(nodeId)
      return { workspaceRoot: 'W', ok: true, text: '', refusal: null, entries: { ...entries }, routes: [] }
    },
    async setNodeConfig(_sessionId, _workspaceRoot, nodeId, key, value) {
      calls.set.push({ nodeId, key, value })
      entries[key] = { ...base[key], value, layer: 'node', sources: { ...base[key]?.sources, dsh: 'node' } }
      return { ok: true, text: '' }
    },
    async unsetNodeConfig(_sessionId, _workspaceRoot, nodeId, key, host) {
      calls.unset.push({ nodeId, key, host })
      entries[key] = { ...base[key] }
      return { ok: true, text: '' }
    },
  }
}

/** A port over several workspaces' own chains: each root reads its own table and every write
 * records the root it named, so a case can ask whether a word landed on the workspace it
 * belonged to — the crosstalk question the panel's subject switches have to answer. */
function twoWorkspacePort(tables) {
  const held = new Map(Object.entries(tables))
  const calls = { set: [], unset: [] }
  return {
    held,
    calls,
    async readNodeConfig(_sessionId, workspaceRoot, nodeId) {
      const entries = held.get(workspaceRoot)
      return { workspaceRoot, ok: true, text: '', refusal: null, entries: { ...entries }, routes: [] }
    },
    async setNodeConfig(_sessionId, workspaceRoot, nodeId, key, value) {
      calls.set.push({ workspaceRoot, nodeId, key, value })
      return { ok: true, text: '' }
    },
    async unsetNodeConfig(_sessionId, workspaceRoot, nodeId, key, host) {
      calls.unset.push({ workspaceRoot, nodeId, key, host })
      return { ok: true, text: '' }
    },
  }
}

/** Type into a box the way a real keypress lands: the native setter, then the input event — the
 * same road the mounted-panel helper takes, so the words reach React's own state. */
async function typeInto(field, words) {
  field.focus()
  await React.act(async () => {
    const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set
    setValue.call(field, words)
    field.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
}

/** Lets the loop's promise chain run out: the read lands, the re-render commits. */
async function settle() {
  await React.act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

/** The rows the panel body holds right now, by key. */
function rowKeys(aside) {
  return [...aside.querySelectorAll('.superworker-cfgrow[data-key]')].map((row) => row.dataset.key)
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
    aside.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: true }))
    assert.equal(toggles, 2, 'a composing Escape goes to the IME first, the panel stays')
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

test('a draft left uncommitted never rides to the workspace the panel switches to', async () => {
  /* Two workspaces, one node id in both — the shape a workspace switch really takes: the panel's
   * subject keys on the root too, so words typed on the first root cannot land on the second's
   * row when the switch lands under them. */
  const parallelOf = (value) => ({ value, layer: 'project', layers: ['node', 'cycle', 'project'] })
  const port = twoWorkspacePort({
    W: inheritedEntries({ parallel: parallelOf(2) }),
    W2: inheritedEntries({ parallel: parallelOf(5) }),
  })
  const view = await mountInspector({ ...baseProps(port), node: nodeReading() })
  try {
    await settle()
    const box = () => view.container.querySelector('.superworker-cfgrow[data-key="parallel"] input')
    await typeInto(box(), '7')
    await view.render({ workspaceRoot: 'W2' })
    await settle()
    const after = box()
    assert.equal(after.value, '5', 'the switch puts the new workspace\u2019s own reading in the box')
    assert.notEqual(after.value, '7', 'the draft typed on the first workspace did not follow it')
    after.focus()
    after.blur()
    await settle()
    assert.deepEqual(port.calls.set, [], 'the blur after the switch commits nothing of the old workspace\u2019s words')
  } finally {
    await view.unmount()
  }
})

test('words typed but not committed die with the node they were typed on', async () => {
  const port = twoWorkspacePort({ W: inheritedEntries(), W2: inheritedEntries() })
  const view = await mountInspector({ ...baseProps(port), node: nodeReading() })
  try {
    await settle()
    const box = () => view.container.querySelector('.superworker-cfgrow[data-key="parallel"] input')
    await typeInto(box(), '7')
    await view.render({ node: nodeReading({ id: 'n2' }) })
    await settle()
    const after = box()
    assert.notEqual(after, null, 'the switched-to node draws its own form')
    assert.notEqual(after.value, '7', 'the draft does not follow the node the panel moved to')
    after.focus()
    after.blur()
    await settle()
    assert.deepEqual(port.calls.set, [], 'and its blur commits nothing anywhere')
  } finally {
    await view.unmount()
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
     * cards' chevrons and the common block's fold head alike), the field-help entries stay live
     * too (a sentence on demand is reading as well), and every write control is barred by its
     * disabled fieldset. */
    for (const control of controls) {
      if (control.classList.contains('superworker-inspector-foldhead')) continue
      if (control.classList.contains('superworker-cfghelp')) continue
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

/* ---- 「只看自定义」: the filter, the field marks, the peek, and the hand-back ---------------- */

test('the 「只看自定义」 entry stands only while the panel holds a value on the node layer', async () => {
  const view = await mountInspector({ ...baseProps(fakePort(inheritedEntries())), node: nodeReading({ running: true }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    assert.equal(aside.querySelector('.superworker-inspector-focus'), null, 'nothing custom: no filter entry')
  } finally {
    await view.unmount()
  }
  const customHost = { value: 'antigravity', layer: 'node', layers: ['node', 'cycle', 'project'] }
  const view2 = await mountInspector({ ...baseProps(fakePort(inheritedEntries({ host: customHost }))), node: nodeReading({ id: 'f2', running: true }) })
  try {
    await settle()
    const focus = view2.container.querySelector('.superworker-inspector-focus')
    assert.ok(focus, 'a value on the node layer stands the filter entry up')
    assert.equal(focus.getAttribute('aria-pressed'), 'false', 'the entry starts unpressed — the full form first')
  } finally {
    await view2.unmount()
  }
})

test('the filter folds the inherited rows away and keeps the custom one, the group titles and the kit switch', async () => {
  const customHost = { value: 'antigravity', layer: 'node', layers: ['node', 'cycle', 'project'] }
  const view = await mountInspector({ ...baseProps(fakePort(inheritedEntries({ host: customHost }))), node: nodeReading({ id: 'f3', running: true }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    assert.ok(rowKeys(aside).includes('parallel'), 'the full form draws the inherited rows first')
    await React.act(async () => { aside.querySelector('.superworker-inspector-focus').click() })
    const kept = rowKeys(aside)
    assert.ok(kept.includes('host'), 'the custom row stays')
    assert.ok(!kept.includes('parallel') && !kept.includes('when_shelved'), 'the inherited runtime rows fold away')
    assert.ok(!kept.includes('model'), 'an inherited route folds away too')
    assert.ok(aside.querySelector('[data-block="common"] .superworker-cfgsecname') !== null, 'the group title stays')
    assert.ok(aside.querySelector('.superworker-cfgmod-kitctrl .superworker-cfgswitch') !== null, 'the kit switch stays within the group it leads')
    assert.equal(
      aside.querySelector('.superworker-inspector-foldhead').getAttribute('aria-expanded'),
      'true',
      'a group holding the custom row stands open under the filter',
    )
    assert.ok(aside.querySelector('[data-key="host"] .superworker-cfgreset') !== null, 'the custom row carries its own way back to the parent')
  } finally {
    await view.unmount()
  }
})

test('an explicit node value equal to its parent\'s is still this node\'s own', async () => {
  /* The judgement itself, pinned at the seam: the node scope reads the layer tag, whatever the
   * parent holds — the project scope's look-through rule (equal to the machine layer reads as the
   * machine's word) is that scope's own and must not leak into this one. */
  const equalParallel = { value: 2, layer: 'node', layers: ['node', 'cycle', 'project'] }
  assert.equal(rowStatedOn({ key: 'parallel', kind: 'text' }, { parallel: equalParallel }, 'node', 'dsh'), true, 'stated on the node layer is the node\'s own, even equal to the parent')
  assert.equal(overriddenOn(equalParallel, 'node'), true, 'the node scope reads the layer, not the value')
  assert.equal(overriddenOn({ value: 'x', layer: 'project' }, 'project', { value: 'x' }), false, 'the project scope keeps its own equal-to-machine look-through')
  const port = livePort(inheritedEntries(), { parallel: equalParallel })
  const view = await mountInspector({ ...baseProps(port), node: nodeReading({ id: 'fe', running: true }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    const row = () => aside.querySelector('.superworker-cfgrow[data-key="parallel"]')
    assert.ok(aside.querySelector('.superworker-inspector-focus') !== null, 'the entry stands for an equal value too')
    assert.equal(row().getAttribute('data-override'), '', 'the full view marks the equal-value row as the node\'s own')
    assert.equal(row().querySelector('.superworker-setlabel.is-override'), null, 'the label keeps its reading ink — the dot is this row\'s one mark')
    const dot = row().querySelector('.superworker-cfgpip')
    assert.notEqual(dot, null, 'the row\'s own dot marks the node\'s value')
    assert.equal(dot.getAttribute('role'), 'img', 'the dot is a named mark, not a decoration')
    assert.equal(dot.getAttribute('aria-label'), t('config.node.custom.mark'), 'the dot names what it marks')
    await React.act(async () => { aside.querySelector('.superworker-inspector-focus').click() })
    assert.ok(row() !== null, 'the equal-value row survives the filter')
    assert.ok(row().querySelector('.superworker-cfgpip') !== null, 'under the filter the dot stays the row\'s mark')
    await React.act(async () => { row().querySelector('.superworker-cfgreset').click() })
    await settle()
    assert.equal(aside.querySelector('.superworker-inspector-focus'), null, 'restoring the equal value stands the entry down')
    assert.ok(row() !== null, 'the whole form is back')
    assert.equal(row().getAttribute('data-override'), null, 'the restored row reads inherited again')
    assert.deepEqual(port.calls.unset.at(-1), { nodeId: 'fe', key: 'parallel', host: '' }, 'the restore rode the node scope\'s own unset')
  } finally {
    await view.unmount()
  }
})

test('under the filter the group press says which way it folds, and the filter names its body', async () => {
  const customHost = { value: 'antigravity', layer: 'node', layers: ['node', 'cycle', 'project'] }
  const view = await mountInspector({ ...baseProps(fakePort(inheritedEntries({ host: customHost }))), node: nodeReading({ id: 'fb', running: true }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    const foldhead = aside.querySelector('.superworker-inspector-foldhead')
    const focus = aside.querySelector('.superworker-inspector-focus')
    assert.equal(focus.getAttribute('aria-controls'), aside.querySelector('.superworker-inspector-body').id, 'the filter press names the body it folds')
    assert.equal(foldhead.getAttribute('aria-description'), null, 'out of the filter the fold speaks its plain fold')
    await React.act(async () => { focus.click() })
    assert.equal(foldhead.getAttribute('aria-description'), t('config.node.focus.group.open'), 'an open group showing only its custom rows names the expand-all press')
    await React.act(async () => { foldhead.click() })
    assert.equal(foldhead.getAttribute('aria-description'), t('config.node.focus.group.close'), 'a peeked group names the fold-the-inherited press')
    await React.act(async () => { focus.click() })
    assert.equal(foldhead.getAttribute('aria-description'), null, 'the naming leaves with the filter')
  } finally {
    await view.unmount()
  }
})

test('a custom row a closed gate holds out stands no filter entry', async () => {
  const entries = inheritedEntries({
    code: { value: 'off', layer: 'project', layers: ['node', 'cycle', 'project', 'global'] },
    test_tier: { value: 'minimal', layer: 'node', layers: ['node', 'project', 'global'], options: ['full', 'minimal'] },
  })
  const view = await mountInspector({ ...baseProps(fakePort(entries)), node: nodeReading({ id: 'f4', running: true }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    assert.equal(aside.querySelector('.superworker-inspector-focus'), null, 'the gated knob draws nowhere, so it counts nowhere')
  } finally {
    await view.unmount()
  }
})

test('the filter keeps a plugin switch above its custom child, and the kit group opens on it', async () => {
  const entries = inheritedEntries({
    issue_pool: { value: 'on', layer: 'project', layers: ['node', 'cycle', 'project', 'global'] },
    issue_pool_weight_limit: { value: 30, layer: 'node', layers: ['node', 'cycle', 'project', 'global'] },
  })
  const view = await mountInspector({ ...baseProps(fakePort(entries)), node: nodeReading({ id: 'f5', running: true }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    await React.act(async () => { aside.querySelector('.superworker-inspector-focus').click() })
    const kept = rowKeys(aside)
    assert.ok(kept.includes('issue_pool'), 'the switch stays above the custom child that needs it')
    assert.ok(kept.includes('issue_pool_weight_limit'), 'the custom limit stays')
    assert.ok(!kept.includes('test_tier') && !kept.includes('doc_sync'), 'the kit card\'s inherited knobs fold away')
    assert.ok(aside.querySelector('[data-block="kit"] .superworker-cfgrows') !== null, 'the kit group opens on its custom row')
    const kitChev = aside.querySelector('[data-block="kit"] .superworker-inspector-foldhead')
    assert.equal(kitChev.getAttribute('aria-description'), t('config.node.focus.group.open'), 'a group open on its custom rows names the expand-all press')
    assert.equal(
      aside.querySelector('[data-block="review"] .superworker-inspector-foldhead').getAttribute('aria-description'),
      null,
      'a group without custom rows keeps its plain fold',
    )
    await React.act(async () => { kitChev.click() })
    assert.equal(kitChev.getAttribute('aria-description'), t('config.node.focus.group.close'), 'a peeked group names the fold-the-inherited press')
  } finally {
    await view.unmount()
  }
})

test('a module group peeks open under the filter and folds back to its custom rows alone', async () => {
  const customHost = { value: 'antigravity', layer: 'node', layers: ['node', 'cycle', 'project'] }
  const view = await mountInspector({ ...baseProps(fakePort(inheritedEntries({ host: customHost }))), node: nodeReading({ id: 'f5b', running: true }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    await React.act(async () => { aside.querySelector('.superworker-inspector-focus').click() })
    assert.equal(aside.querySelector('[data-block="kit"] .superworker-cfgrows'), null, 'a group without custom rows stays closed')
    await React.act(async () => { aside.querySelector('[data-block="kit"] .superworker-inspector-foldhead').click() })
    const peeked = rowKeys(aside)
    assert.ok(peeked.includes('test_tier') && peeked.includes('doc_sync'), 'the peeked card shows the inherited fields for editing')
    await React.act(async () => { aside.querySelector('[data-block="kit"] .superworker-inspector-foldhead').click() })
    assert.equal(aside.querySelector('[data-block="kit"] .superworker-cfgrows'), null, 'the peek folds back')
  } finally {
    await view.unmount()
  }
})

test('a peeked group reaches the inherited fields, and a value set inside survives the collapse', async () => {
  const customHost = { value: 'antigravity', layer: 'node', layers: ['node', 'cycle', 'project'] }
  const port = livePort(inheritedEntries(), { host: customHost })
  const view = await mountInspector({ ...baseProps(port), node: nodeReading({ id: 'f6', running: true }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    const foldhead = aside.querySelector('.superworker-inspector-foldhead')
    await React.act(async () => { aside.querySelector('.superworker-inspector-focus').click() })
    assert.ok(!rowKeys(aside).includes('parallel'), 'the filter hides the inherited row while the group is closed')
    await React.act(async () => { foldhead.click() })
    assert.ok(rowKeys(aside).includes('parallel'), 'the peeked group shows the inherited row')
    assert.ok(rowKeys(aside).includes('when_shelved'), 'the peeked group shows the inherited pick')
    const pick = aside.querySelector('.superworker-cfgrow[data-key="when_shelved"] select')
    await React.act(async () => {
      pick.value = 'continue'
      pick.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
      await Promise.resolve()
    })
    await settle()
    await React.act(async () => { foldhead.click() })
    const kept = rowKeys(aside)
    assert.equal(port.entries['when_shelved'].value, 'continue', 'the write landed on the chain the port holds')
    assert.ok(kept.includes('when_shelved'), 'the value set inside the peeked group stays visible after the collapse')
    assert.ok(!kept.includes('parallel'), 'the still-inherited rows fold again')
    assert.equal(foldhead.getAttribute('aria-expanded'), 'true', 'the group stays open while it holds the new value')
  } finally {
    await view.unmount()
  }
})

test('restoring the last custom value hands the whole form back', async () => {
  const customHost = { value: 'antigravity', layer: 'node', layers: ['node', 'cycle', 'project'] }
  const port = livePort(inheritedEntries(), { host: customHost })
  const view = await mountInspector({ ...baseProps(port), node: nodeReading({ id: 'f7', running: true }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    await React.act(async () => { aside.querySelector('.superworker-inspector-focus').click() })
    assert.ok(!rowKeys(aside).includes('parallel'), 'the filter stands')
    await React.act(async () => { aside.querySelector('[data-key="host"] .superworker-cfgreset').click() })
    await settle()
    assert.ok(rowKeys(aside).includes('parallel'), 'the full form is back')
    assert.equal(aside.querySelector('.superworker-inspector-focus'), null, 'nothing custom left: the filter entry stands down')
    assert.deepEqual(port.calls.unset.at(-1), { nodeId: 'f7', key: 'host', host: '' }, 'the restore rode the node scope\'s own unset')
  } finally {
    await view.unmount()
  }
})

test('a refused write leaves the filtered view and the hold untouched', async () => {
  const customHost = { value: 'antigravity', layer: 'node', layers: ['node', 'cycle', 'project'] }
  const port = livePort(inheritedEntries(), { host: customHost })
  const refusals = []
  const notes = []
  const refusing = {
    ...port,
    async setNodeConfig(_sessionId, _workspaceRoot, nodeId, key, value) {
      refusals.push({ nodeId, key, value })
      return { ok: false, code: 'settings-refused' }
    },
  }
  const view = await mountInspector({
    ...baseProps(refusing),
    node: nodeReading({ id: 'fa', running: true }),
    onNote: (update) => { notes.push(typeof update === 'function' ? 'updater' : update.kind) },
  })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    const foldhead = aside.querySelector('.superworker-inspector-foldhead')
    await React.act(async () => { aside.querySelector('.superworker-inspector-focus').click() })
    await React.act(async () => { foldhead.click() })
    const pick = aside.querySelector('.superworker-cfgrow[data-key="when_shelved"] select')
    await React.act(async () => {
      pick.value = 'continue'
      pick.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
      await Promise.resolve()
    })
    await settle()
    assert.deepEqual(refusals, [{ nodeId: 'fa', key: 'when_shelved', value: 'continue' }], 'the write went out on the node scope and was refused')
    assert.ok(notes.includes('failure'), 'the refusal speaks on the note hand')
    assert.equal(port.entries['when_shelved'].value, 'stop', 'the chain keeps its inherited value')
    assert.ok(rowKeys(aside).includes('when_shelved'), 'the peeked group keeps showing the field')
    assert.equal(foldhead.getAttribute('aria-expanded'), 'true', 'the hold and the peek survive the refusal')
  } finally {
    await view.unmount()
  }
})

test('the filter survives one close/open of the same node and resets for another node or workspace', async () => {
  const customHost = { value: 'antigravity', layer: 'node', layers: ['node', 'cycle', 'project'] }
  const props = { ...baseProps(fakePort(inheritedEntries({ host: customHost }))), node: nodeReading() }
  const first = await mountInspector(props)
  let firstMounted = true
  let second = null
  try {
    await settle()
    await React.act(async () => { first.container.querySelector('.superworker-inspector-focus').click() })
    assert.ok(!rowKeys(first.container.querySelector('aside.superworker-inspector')).includes('parallel'), 'the filter stands')
    await first.unmount()
    firstMounted = false
    second = await mountInspector(props)
    try {
      await settle()
      const aside = second.container.querySelector('aside.superworker-inspector')
      assert.ok(!rowKeys(aside).includes('parallel'), 'the reopened panel keeps the same node\'s filter')
      await second.render({ node: nodeReading({ id: 'n2' }) })
      await settle()
      assert.ok(rowKeys(aside).includes('parallel'), 'another node starts at the full form')
      await React.act(async () => { aside.querySelector('.superworker-inspector-focus').click() })
      assert.ok(!rowKeys(aside).includes('parallel'), 'the new node\'s own filter stands')
      await second.render({ workspaceRoot: 'W2' })
      await settle()
      assert.ok(rowKeys(aside).includes('parallel'), 'another workspace resets the filter too')
      await React.act(async () => { aside.querySelector('.superworker-inspector-focus').click() })
      await React.act(async () => { aside.querySelector('.superworker-inspector-focus').click() })
      await settle()
    } finally {
      if (second !== null) await second.unmount()
    }
  } finally {
    if (firstMounted) await first.unmount()
  }
})

test('a delivered node keeps the filter a reading move, with no write road anywhere', async () => {
  const customHost = { value: 'antigravity', layer: 'node', layers: ['node', 'cycle', 'project'] }
  const port = fakePort(inheritedEntries({ host: customHost }))
  const view = await mountInspector({ ...baseProps(port), node: nodeReading({ id: 'f8', state: 'completed' }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    await React.act(async () => { aside.querySelector('.superworker-inspector-focus').click() })
    assert.ok(!rowKeys(aside).includes('parallel'), 'the filter folds the inherited rows on a delivered node too')
    assert.equal(aside.querySelectorAll('.superworker-cfgreset').length, 0, 'no restore press on a delivered node')
    assert.equal(port.calls.set.length + port.calls.unset.length, 0, 'filtering wrote nothing')
  } finally {
    await view.unmount()
  }
})

test('exiting the filter hands the fold and the scroll it borrowed back', async () => {
  const customHost = { value: 'antigravity', layer: 'node', layers: ['node', 'cycle', 'project'] }
  const view = await mountInspector({ ...baseProps(fakePort(inheritedEntries({ host: customHost }))), node: nodeReading({ id: 'f9', running: true }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    const foldhead = aside.querySelector('.superworker-inspector-foldhead')
    const body = aside.querySelector('.superworker-inspector-body')
    await React.act(async () => { foldhead.click() })
    assert.equal(foldhead.getAttribute('aria-expanded'), 'false', 'the reader folded the common group')
    body.scrollTop = 64
    await React.act(async () => { aside.querySelector('.superworker-inspector-focus').click() })
    assert.equal(foldhead.getAttribute('aria-expanded'), 'true', 'the group holding the custom row stands open under the filter')
    assert.equal(body.scrollTop, 0, 'the filter starts the borrowed view at its top')
    await React.act(async () => { aside.querySelector('.superworker-inspector-focus').click() })
    assert.equal(foldhead.getAttribute('aria-expanded'), 'false', 'the fold the reader left comes back')
    assert.equal(body.scrollTop, 64, 'the borrowed scroll comes back')
    await React.act(async () => { foldhead.click() })
    assert.ok(rowKeys(aside).includes('parallel'), 'the whole form is back behind the returned fold')
  } finally {
    await view.unmount()
  }
})

/* ---- The flat shape: groups, marks, words, and no counts ----------------- */

test('the form is flat named groups: no 「模块配置」 layer, no cards, and no count in any state', async () => {
  const customHost = { value: 'antigravity', layer: 'node', layers: ['node', 'cycle', 'project'] }
  const customDocSync = { value: 'off', layer: 'node', layers: ['node', 'cycle', 'project', 'global'] }
  const view = await mountInspector({
    ...baseProps(fakePort(inheritedEntries({ host: customHost, doc_sync: customDocSync }))),
    node: nodeReading({ id: 'flat', running: true }),
  })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    const noCounts = (stage) => {
      assert.equal(aside.querySelector('[data-block="modules"]'), null, `${stage}: no 「模块配置」 header`)
      assert.equal(aside.querySelector('.superworker-cfgmod'), null, `${stage}: no card shell anywhere`)
      assert.equal(aside.querySelector('.superworker-cfgmod-override-pill'), null, `${stage}: no count pill`)
      assert.doesNotMatch(aside.textContent, /已自定义 \d+ 项|\d+ overridden/, `${stage}: no custom count reads anywhere`)
    }
    noCounts('the full form')
    for (const head of aside.querySelectorAll('.superworker-inspector-foldhead')) {
      assert.equal(head.getAttribute('aria-expanded'), 'true', `${head.textContent}: every group starts open`)
    }
    assert.ok(rowKeys(aside).includes('doc_sync'), 'doc_sync is on the first screen without unfolding anything')
    await React.act(async () => { aside.querySelector('[data-block="kit"] .superworker-inspector-foldhead').click() })
    noCounts('the folded form')
    await React.act(async () => { aside.querySelector('.superworker-inspector-focus').click() })
    noCounts('the filtered form')
    await React.act(async () => { aside.querySelector('.superworker-inspector-focus').click() })
    await view.render({ node: nodeReading({ id: 'flat', state: 'completed' }) })
    await settle()
    noCounts('the read-only form')
  } finally {
    await view.unmount()
  }
})

test('a folded group that hides custom values wears the dot, named', async () => {
  const customHost = { value: 'antigravity', layer: 'node', layers: ['node', 'cycle', 'project'] }
  const view = await mountInspector({ ...baseProps(fakePort(inheritedEntries({ host: customHost }))), node: nodeReading({ id: 'pip', running: true }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    const foldhead = aside.querySelector('[data-block="common"] .superworker-inspector-foldhead')
    assert.equal(foldhead.querySelector('.superworker-cfgpip'), null, 'the open group carries no head dot')
    await React.act(async () => { foldhead.click() })
    const pip = foldhead.querySelector('.superworker-cfgpip')
    assert.notEqual(pip, null, 'the fold hides custom rows, so the head speaks for them')
    assert.equal(pip.getAttribute('role'), 'img')
    assert.equal(pip.getAttribute('aria-label'), t('config.node.custom.mark'))
    await React.act(async () => { foldhead.click() })
    assert.equal(foldhead.querySelector('.superworker-cfgpip'), null, 'the dot leaves with the fold')
  } finally {
    await view.unmount()
  }
})

test('the node rows speak the node: the line\u2019s \u201cthat pipeline\u201d copy never appears', async () => {
  const view = await mountInspector({ ...baseProps(fakePort(inheritedEntries())), node: nodeReading({ id: 'words', running: true }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    const hostCaption = aside.querySelector('[data-key="host"] .superworker-setcaption')
    assert.notEqual(hostCaption, null, 'the row keeps its sentence in the DOM, for the control\u2019s own description')
    assert.equal(hostCaption.textContent, t('config.node.row.host.caption'), 'the host row says this node')
    const input = aside.querySelector('[data-key="host"] input')
    assert.equal(input.getAttribute('aria-describedby'), hostCaption.id, 'the control still names its sentence')
    assert.equal(aside.textContent.includes(t('config.line.row.host.caption')), false, 'the line\u2019s sentence is nowhere on the panel')
    assert.equal(aside.textContent.includes('该管线'), false, 'no \u201c那管线\u201d wording anywhere on the panel')
  } finally {
    await view.unmount()
  }
})

test('the kit reading off stands its group closed, its knobs folded away, and its switch live', async () => {
  const entries = inheritedEntries({
    code: { value: 'off', layer: 'node', layers: ['node', 'cycle', 'project', 'global'] },
    issue_pool: { value: 'on', layer: 'project', layers: ['node', 'cycle', 'project', 'global'] },
    issue_pool_weight_limit: { value: 30, layer: 'node', layers: ['node', 'cycle', 'project', 'global'] },
  })
  const port = livePort(entries)
  const view = await mountInspector({ ...baseProps(port), node: nodeReading({ id: 'kitoff', running: true }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    const kitHead = aside.querySelector('[data-block="kit"] .superworker-inspector-foldhead')
    assert.equal(kitHead.disabled, true, 'the kit group has no fold while the kit reads off')
    assert.equal(kitHead.getAttribute('aria-expanded'), null, 'and no fold state to announce')
    assert.equal(rowKeys(aside).includes('test_tier'), false, 'the kit\u2019s knobs draw nowhere')
    const kitSwitch = aside.querySelector('.superworker-cfgmod-kitctrl .superworker-cfgswitch')
    assert.ok(kitSwitch, 'the switch stays in the head')
    assert.equal(kitSwitch.closest('fieldset[disabled]'), null, 'the switch is live')
    await React.act(async () => { kitSwitch.click() })
    await settle()
    assert.equal(port.entries.code.value, 'on', 'the press wrote the kit key on the node layer')
    const kitHeadAfter = aside.querySelector('[data-block="kit"] .superworker-inspector-foldhead')
    assert.equal(kitHeadAfter.disabled, false, 'the kit on, the group folds again')
    assert.equal(kitHeadAfter.getAttribute('aria-expanded'), 'true', 'and it stands open')
    assert.ok(rowKeys(aside).includes('test_tier'), 'the knobs are back')
    assert.ok(aside.querySelector('[data-key="issue_pool_weight_limit"]') !== null, 'the custom limit shows inside its pair')
  } finally {
    await view.unmount()
  }
})

/* ---- The field help: the name is the entry, one sentence on demand ------------------------ */

/** One row's help entry: the field name itself, as the press that shows its sentence. */
const helpOf = (aside, key) => aside.querySelector(`.superworker-cfgrow[data-key="${key}"] .superworker-cfghelp`)

/** A pointer press the way a finger or a mouse lands: down only, where the help close reads it. */
const pressOn = async (view, element) => {
  await React.act(async () => { element.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, cancelable: true })) })
}

test("a field's own name is the help entry: the press shows its sentence, one row at a time, and the entry's press takes it down", async () => {
  const customHost = { value: 'antigravity', layer: 'node', layers: ['node', 'cycle', 'project'] }
  const port = fakePort(inheritedEntries({ host: customHost }))
  const view = await mountInspector({ ...baseProps(port), node: nodeReading({ id: 'help1', running: true }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    const host = helpOf(aside, 'host')
    const hostCaption = aside.querySelector('[data-key="host"] .superworker-setcaption')
    assert.ok(host, 'the host row carries the entry on its name')
    assert.equal(host.tagName, 'BUTTON', 'the entry is a real button: Tab reaches it, Enter or space opens it')
    assert.equal(host.getAttribute('aria-expanded'), 'false', 'closed on arrival')
    assert.equal(host.getAttribute('aria-describedby'), hostCaption.id, 'the screen-reader sentence is the one the press reveals')
    assert.equal(host.textContent, t('config.node.row.host.next'), 'a running cell names the host its next dispatch uses')
    assert.equal(host.title, '', 'nothing rides on a native hover tooltip alone')
    await React.act(async () => { host.click() })
    assert.equal(host.getAttribute('aria-expanded'), 'true', 'the press opens the sentence')
    assert.ok(hostCaption.classList.contains('is-open'), 'the sentence steps into the flow')
    assert.equal(hostCaption.textContent, t('config.node.row.host.caption'), 'the revealed sentence is the row\'s own node copy')
    assert.ok(aside.querySelector('[data-key="host"] .superworker-cfgpip') !== null, 'the custom dot stays beside the entry')
    assert.ok(aside.querySelector('[data-key="host"] .superworker-cfgreset') !== null, 'the way back to the parent stays on the row')
    const docSync = helpOf(aside, 'doc_sync')
    assert.ok(docSync, 'a toggle-kind field carries the same entry')
    await React.act(async () => { docSync.click() })
    assert.equal(helpOf(aside, 'host').getAttribute('aria-expanded'), 'false', 'the previous sentence went down')
    assert.equal(helpOf(aside, 'doc_sync').getAttribute('aria-expanded'), 'true', 'the toggle field\'s sentence stands')
    assert.equal(aside.querySelectorAll('[data-help-open]').length, 1, 'one sentence open at a time')
    await React.act(async () => { helpOf(aside, 'doc_sync').click() })
    assert.equal(aside.querySelectorAll('[data-help-open]').length, 0, 'the entry\'s own press takes its sentence down')
    assert.deepEqual(port.calls.set, [], 'viewing sentences wrote nothing')
    assert.deepEqual(port.calls.unset, [], 'viewing sentences restored nothing')
  } finally {
    await view.unmount()
  }
})

test('Escape takes the open sentence down first and keeps the panel', async () => {
  let toggles = 0
  const view = await mountInspector({ ...baseProps(fakePort(nodeEntries())), node: nodeReading({ id: 'help2' }), onToggle: () => { toggles += 1 } })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    await React.act(async () => { helpOf(aside, 'host').click() })
    assert.equal(aside.querySelectorAll('[data-help-open]').length, 1, 'the sentence is open')
    await React.act(async () => { aside.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    assert.equal(aside.querySelectorAll('[data-help-open]').length, 0, 'the sentence went down')
    assert.equal(toggles, 0, 'the panel stays')
    await React.act(async () => { aside.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    assert.equal(toggles, 1, 'the next press, finding nothing open, is the panel\'s own way out')
  } finally {
    await view.unmount()
  }
})

test('a press outside the open row takes the sentence down; a press inside its row leaves it', async () => {
  const view = await mountInspector({ ...baseProps(fakePort(nodeEntries())), node: nodeReading({ id: 'help3', running: true }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    const body = aside.querySelector('.superworker-inspector-body')
    await React.act(async () => { helpOf(aside, 'host').click() })
    await pressOn(view, body)
    assert.equal(aside.querySelectorAll('[data-help-open]').length, 0, 'a press on the panel outside the row closes the sentence')
    await React.act(async () => { helpOf(aside, 'host').click() })
    await pressOn(view, aside.querySelector('[data-key="host"] .superworker-setcaption'))
    assert.equal(aside.querySelectorAll('[data-help-open]').length, 1, 'a press inside the open row — the sentence\'s own words — leaves it standing')
    /* A press on another row's entry is the whole road: the down closes the sentence it left, the
     * click on the same entry opens its own — one press, both halves, in order. */
    await React.act(async () => {
      const model = helpOf(aside, 'model')
      model.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
      model.click()
    })
    assert.equal(helpOf(aside, 'model').getAttribute('aria-expanded'), 'true', 'the press lands on the row it named')
    assert.equal(helpOf(aside, 'host').getAttribute('aria-expanded'), 'false', 'and the old sentence went down with it')
  } finally {
    await view.unmount()
  }
})

test('a delivered node keeps the help a reading move', async () => {
  const port = fakePort(nodeEntries())
  const view = await mountInspector({ ...baseProps(port), node: nodeReading({ id: 'help4', state: 'completed' }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    const host = helpOf(aside, 'host')
    assert.ok(host, 'the entry stands on a delivered node too')
    await React.act(async () => { host.click() })
    assert.equal(host.getAttribute('aria-expanded'), 'true', 'the sentence opens on the read-only panel')
    assert.deepEqual(port.calls.set, [], 'the reading wrote nothing')
    assert.deepEqual(port.calls.unset, [], 'and restored nothing')
  } finally {
    await view.unmount()
  }
})

test('the open sentence does not survive its row: the filter holds it out, the fold shuts it, the panel moves on', async () => {
  const customHost = { value: 'antigravity', layer: 'node', layers: ['node', 'cycle', 'project'] }
  const port = fakePort(inheritedEntries({ host: customHost }))
  const props = { ...baseProps(port), node: nodeReading({ id: 'help5', running: true }) }
  const view = await mountInspector(props)
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    await React.act(async () => { helpOf(aside, 'parallel').click() })
    assert.equal(aside.querySelectorAll('[data-help-open]').length, 1, 'the inherited runtime row\'s sentence is open')
    await React.act(async () => { aside.querySelector('.superworker-inspector-focus').click() })
    assert.ok(!rowKeys(aside).includes('parallel'), 'the filter holds the row out')
    assert.equal(aside.querySelectorAll('[data-help-open]').length, 0, 'the held-out row took its sentence down')
    await React.act(async () => { aside.querySelector('.superworker-inspector-focus').click() })
    assert.equal(helpOf(aside, 'parallel').getAttribute('aria-expanded'), 'false', 'the row is back with its sentence closed')
    await React.act(async () => { helpOf(aside, 'doc_sync').click() })
    assert.equal(aside.querySelectorAll('[data-help-open]').length, 1, 'the kit knob\'s sentence is open')
    await React.act(async () => { aside.querySelector('[data-block="kit"] .superworker-inspector-foldhead').click() })
    assert.equal(aside.querySelectorAll('[data-help-open]').length, 0, 'the folded group took the sentence down')
    await React.act(async () => { aside.querySelector('[data-block="kit"] .superworker-inspector-foldhead').click() })
    assert.equal(helpOf(aside, 'doc_sync').getAttribute('aria-expanded'), 'false', 'the unfolded knob\'s sentence stays closed')
    await React.act(async () => { helpOf(aside, 'host').click() })
    assert.equal(aside.querySelectorAll('[data-help-open]').length, 1, 'the host row\'s sentence is open again')
    await view.render({ node: nodeReading({ id: 'n2' }) })
    await settle()
    assert.equal(view.container.querySelectorAll('[data-help-open]').length, 0, 'another node starts with no sentence open')
    await view.render({ workspaceRoot: 'W2' })
    await settle()
    assert.equal(view.container.querySelectorAll('[data-help-open]').length, 0, 'another workspace starts clear too')
  } finally {
    await view.unmount()
  }
})

/* ---- The model + thinking-effort picker rides the inspector's model row ------------------- */

/** A node chain whose model is a concrete, level-serving route inherited from the project layer,
 * with the catalogue the host answered: the case the inherited-effort write reads. */
function levelPort(entries) {
  const port = livePort(entries)
  const routes = [
    { provider: 'zai', model: 'glm-5.4', name: 'GLM-5.4', providerName: 'Z.ai', efforts: ['minimal', 'high'], defaultEffort: 'minimal' },
  ]
  return {
    ...port,
    async readNodeConfig(_sessionId, _workspaceRoot, nodeId) {
      const answer = await port.readNodeConfig(_sessionId, _workspaceRoot, nodeId)
      return { ...answer, routes }
    },
  }
}

test('the node model row wears the two-row picker: an inherited concrete model opens its levels, and a level pick lands the bound entry on the node layer', async () => {
  const entries = inheritedEntries({ model: { value: { dsh: 'zai/glm-5.4' }, layer: 'project', sources: { dsh: 'project' }, layers: ['node', 'cycle', 'project'] } })
  const port = levelPort(entries)
  const view = await mountInspector({ ...baseProps(port), node: nodeReading({ id: 'mdl', running: true }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    const trigger = aside.querySelector('[data-key="model"] .superworker-mdlg-trigger')
    assert.notEqual(trigger, null, 'the model row draws the drilldown picker, not the native select')
    assert.equal(aside.querySelector('[data-key="model"] select'), null)
    assert.equal(trigger.textContent, 'GLM-5.4', 'the inherited model reads as the model at its default effort')
    await React.act(async () => { trigger.click() })
    const menu = document.getElementById(trigger.getAttribute('aria-controls'))
    assert.equal(menu.hidden, false)
    assert.ok(menu.querySelector('.superworker-mdlg-entry[data-kind="model"]') !== null, 'the model row stands')
    const effort = menu.querySelector('.superworker-mdlg-entry[data-kind="effort"]')
    assert.equal(effort.getAttribute('aria-disabled'), null, 'an inherited concrete model keeps its effort row open')
    await React.act(async () => { effort.click() })
    const rows = [...menu.querySelectorAll('.superworker-mdlg-row')]
    await React.act(async () => { rows[1].click() })
    assert.deepEqual(port.calls.set.at(-1),
      { nodeId: 'mdl', key: 'model', value: '{"dsh":{"model":"zai/glm-5.4","effort":"minimal"}}' },
      'model and level one landed entry on the node layer')
  } finally {
    await view.unmount()
  }
})

test('Escape inside the picker never closes the inspector panel', async () => {
  const entries = inheritedEntries({ model: { value: { dsh: 'zai/glm-5.4' }, layer: 'project', sources: { dsh: 'project' }, layers: ['node', 'cycle', 'project'] } })
  const port = levelPort(entries)
  let toggles = 0
  const view = await mountInspector({ ...baseProps(port), node: nodeReading({ id: 'mdl-esc', running: true }), onToggle: () => { toggles += 1 } })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    const trigger = aside.querySelector('[data-key="model"] .superworker-mdlg-trigger')
    await React.act(async () => { trigger.click() })
    await React.act(async () => {
      document.getElementById(trigger.getAttribute('aria-controls'))
        .dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    assert.equal(toggles, 0, 'the layer took the key, the panel stays')
    assert.equal(document.getElementById(trigger.getAttribute('aria-controls')).hidden, true, 'the layer folded')
  } finally {
    await view.unmount()
  }
})

test('the head tells the platform the latest round ran on and the lines that own the node', async () => {
  const port = fakePort(nodeEntries())
  const view = await mountInspector({
    ...baseProps(port),
    node: nodeReading({ id: 'facts', running: false }),
    runHost: 'antigravity',
    ownerNames: ['绘制线', '验收线'],
  })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    const run = aside.querySelector('.superworker-inspector-facts [data-fact="run"]')
    assert.notEqual(run, null, 'the head carries the run-platform fact')
    assert.ok(run.textContent.includes(t('config.node.inspector.lastRun')), 'an unstarted cell reads its last run, not a live one')
    assert.ok(run.textContent.includes('Antigravity'), 'the platform is named the way the host label table spells it')
    const owners = aside.querySelector('.superworker-inspector-facts [data-fact="owners"]')
    assert.notEqual(owners, null, 'the head carries the owning lines')
    assert.equal(owners.getAttribute('aria-label'), t('config.node.inspector.owners'))
    assert.ok(owners.textContent.includes('绘制线') && owners.textContent.includes('验收线'), 'every owning line is named')
    await view.render({ node: nodeReading({ id: 'facts', running: true }) })
    const live = aside.querySelector('.superworker-inspector-facts [data-fact="run"]')
    assert.ok(live.textContent.includes(t('config.node.inspector.running')), 'a running cell reads the live run platform')
    assert.equal(aside.querySelectorAll('.superworker-inspector-facts').length, 1, 'one facts block, never a second')
  } finally {
    await view.unmount()
  }
})

test('the panel with no run host and no owner lines draws no empty facts block', async () => {
  const port = fakePort(nodeEntries())
  const view = await mountInspector({ ...baseProps(port), node: nodeReading({ id: 'nofacts' }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    assert.equal(aside.querySelector('.superworker-inspector-facts'), null, 'no reading, no orphan block')
  } finally {
    await view.unmount()
  }
})

test('the dispatch row is named by when its host takes effect: planned, next run, or delivered', async () => {
  const port = fakePort(nodeEntries())
  const view = await mountInspector({ ...baseProps(port), node: nodeReading({ id: 'alias', running: false }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    const label = () => aside.querySelector('[data-key="host"] .superworker-cfghelp')?.textContent
    assert.equal(label(), t('config.node.row.host.todo'), 'an unstarted cell reads the dispatch plan')
    assert.equal(aside.querySelector('[data-key="host"] input')?.getAttribute('aria-label'), t('config.node.row.host.todo'),
      'the control answers to the same name the row shows')
    await view.render({ node: nodeReading({ id: 'alias', running: true }) })
    assert.equal(label(), t('config.node.row.host.next'), 'a live cell reads the next dispatch')
    await view.render({ node: nodeReading({ id: 'alias', state: 'completed' }) })
    assert.equal(label(), t('config.node.row.host.done'), 'a delivered cell reads the dispatch setting it ran with')
  } finally {
    await view.unmount()
  }
})

test('a late reading for the node the panel left never paints the node it moved to', async () => {
  const held = {}
  const first = new Promise((resolve) => { held.resolve = resolve })
  const port = fakePort(nodeEntries())
  port.readNodeConfig = async (_sessionId, _workspaceRoot, nodeId) => {
    if (nodeId === 'n1') return first
    return {
      workspaceRoot: 'W', ok: true, text: '', refusal: null, routes: [],
      entries: inheritedEntries({ host: { value: 'new-host', layer: 'node', layers: ['node', 'cycle', 'project'] } }),
    }
  }
  const view = await mountInspector({ ...baseProps(port), node: nodeReading({ id: 'n1', running: true }) })
  try {
    await view.render({ node: nodeReading({ id: 'n2', running: true }) })
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    const hostBox = () => aside.querySelector('.superworker-cfgrow[data-key="host"] input')
    assert.equal(hostBox()?.value, 'new-host', 'the panel draws the node it moved to')
    await React.act(async () => {
      held.resolve({
        workspaceRoot: 'W', ok: true, text: '', refusal: null, routes: [],
        entries: inheritedEntries({ host: { value: 'old-host', layer: 'node', layers: ['node', 'cycle', 'project'] } }),
      })
      await first
    })
    await settle()
    assert.equal(hostBox()?.value, 'new-host', 'the old node\u2019s reading never lands on the new node\u2019s row')
    assert.equal(port.calls.set.length, 0, 'a late landing writes nothing')
  } finally {
    await view.unmount()
  }
})

test('a refused write releases the row, and pressing again lands on the same node and its next read', async () => {
  const live = livePort(inheritedEntries())
  let refuse = true
  const attempts = []
  const port = {
    ...live,
    async setNodeConfig(sessionId, workspaceRoot, nodeId, key, value) {
      attempts.push({ nodeId, key, value, refused: refuse })
      if (refuse) {
        refuse = false
        return { ok: false, code: 'settings-refused' }
      }
      return live.setNodeConfig(sessionId, workspaceRoot, nodeId, key, value)
    },
  }
  const view = await mountInspector({ ...baseProps(port), node: nodeReading({ id: 'retry', running: true }) })
  try {
    await settle()
    const aside = view.container.querySelector('aside.superworker-inspector')
    const switchOf = () => aside.querySelector('.superworker-cfgmod-kitctrl .superworker-cfgswitch')
    assert.equal(switchOf().getAttribute('aria-checked'), 'true', 'the kit starts on')
    await React.act(async () => { switchOf().click(); await Promise.resolve() })
    await settle(); await settle()
    assert.equal(attempts.length, 1, 'the first press went out once')
    assert.deepEqual(
      { nodeId: attempts[0].nodeId, key: attempts[0].key, value: attempts[0].value, refused: attempts[0].refused },
      { nodeId: 'retry', key: 'code', value: 'off', refused: true },
      'the refusal was for this node and its own key',
    )
    assert.equal(switchOf().getAttribute('aria-checked'), 'true', 'the refused value never shows as landed')
    assert.equal(switchOf().getAttribute('aria-busy'), null, 'the row does not stay busy after the refusal')
    assert.equal(switchOf().getAttribute('aria-disabled'), null, 'the row stays pressable')
    await React.act(async () => { switchOf().click(); await Promise.resolve() })
    await settle(); await settle()
    assert.equal(attempts.length, 2, 'the retry sends another write')
    assert.deepEqual(attempts[1], { nodeId: 'retry', key: 'code', value: 'off', refused: false }, 'the retry names the same node and value')
    assert.equal(live.entries.code.value, 'off', 'the retry landed on the node layer')
    assert.equal(switchOf().getAttribute('aria-checked'), 'false', 'the read-back draws the landed setting')
    assert.equal(attempts.every((one) => one.nodeId === 'retry'), true, 'no attempt named another node')
  } finally {
    await view.unmount()
  }
})
