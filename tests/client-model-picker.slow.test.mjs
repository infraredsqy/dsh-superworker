/* The model + thinking-effort picker as a component: the trigger reads the model in force with
 * its level beside it (and the scope's follow/inherit word when the chain states nothing), the
 * open layer always stands on the two rows — the model, and the thinking effort beside it — and
 * the effort row keeps its place and its word when the model serves no levels or no model is in
 * force at all. A drill opens in place under a back header, the model list keeps the follow
 * choice, a dropped route of its own, and the catalogue grouped by provider with the split level
 * ids folded, a plain pick lands this host's entry alone (the bare route — the new model at its
 * own default effort — or the bound entry when a level is named), and the follow choice takes
 * this host's entry off only when this layer stated it. Escape belongs to the layer first and
 * never reaches the panel under it, an IME composition holds the list's keys, and the walk and
 * the measure answer the same invariants the workspace picker keeps.
 *
 * The view is a `.tsx`, so the file compiles it once with the repo's own bundler into the
 * workspace `.tmp/` and imports that — react stays external, and the jsdom page is in place
 * before the module loads.
 *
 *   SW_SLOW=1 node --test tests/client-model-picker.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'

const REPO = join(import.meta.dirname, '..')
const OUT = join(REPO, '.tmp', 'test-model-picker')
process.once('exit', () => rmSync(OUT, { recursive: true, force: true }))

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>')
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { createLocalePort } = await import('../src/client/seams/locale.ts')
const t = createLocalePort().getSnapshot().t

/* The view, compiled once: react left external, the relative graph bundled in. */
const { rolldown } = await import('rolldown')
await rm(OUT, { recursive: true, force: true })
await mkdir(OUT, { recursive: true })
{
  const bundle = await rolldown({
    input: join(REPO, 'src', 'client', 'shared', 'model-picker.tsx'),
    external: [/^react(-dom)?($|\/)/u],
    platform: 'neutral',
  })
  const { output } = await bundle.generate({ format: 'esm', entryFileNames: 'picker.mjs' })
  await bundle.close()
  await writeFile(join(OUT, 'picker.mjs'), output[0].code, 'utf8')
}
const { ModelPicker, emptyWordOf } = await import(pathToFileURL(join(OUT, 'picker.mjs')).href)

/** Two plain models, one with registry levels and one without; the folded host's split ids. */
const routes = [
  { provider: 'zai', model: 'glm-5.4', name: 'GLM-5.4', providerName: 'Z.ai', efforts: ['minimal', 'high'], defaultEffort: 'minimal' },
  { provider: 'zai', model: 'glm-4', name: 'GLM-4', providerName: 'Z.ai' },
  { provider: 'ni', model: 'hydrogen-high', name: 'Hydrogen High', providerName: 'Nexus' },
  { provider: 'ni', model: 'hydrogen-low', name: 'Hydrogen Low', providerName: 'Nexus' },
  { provider: 'ni', model: 'hydrogen', name: 'Hydrogen', providerName: 'Nexus' },
]

/** One model cell as the engine prints it: a host-keyed table, with the layer that stated it. */
const modelEntry = (value, layer = 'project') => ({ value, layer, sources: value === null ? {} : { dsh: layer }, layers: ['cycle', 'project'] })

/** The base props: this host is dsh, the project scope, a write that journals. */
function baseProps(over = {}) {
  const writes = []
  return {
    props: {
      label: t('config.row.model.name'),
      describedBy: 'note-model',
      rowKey: 'model',
      idBase: 'note-model',
      entry: modelEntry(null, 'builtin'),
      routes,
      host: 'dsh',
      localHost: 'dsh',
      scope: 'project',
      pending: false,
      overridden: false,
      write: (key, value, host) => { writes.push({ key, value, ...(host === undefined ? {} : { host }) }) },
      ...over,
    },
    writes,
  }
}

/** Mount one picker and answer with the handles the cases judge. */
async function mountPicker(props) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  let held = props
  const render = async (next) => {
    held = { ...held, ...next }
    await React.act(async () => {
      root.render(React.createElement(ModelPicker, held))
    })
  }
  await render({})
  const q = (selector) => container.querySelector(selector)
  const menu = () => {
    const id = q('.superworker-mdlg-trigger')?.getAttribute('aria-controls')
    return id ? document.getElementById(id) : null
  }
  return {
    container,
    q,
    writes: props.write === undefined ? [] : null,
    setProps: render,
    trigger: () => q('.superworker-mdlg-trigger'),
    menu,
    open: async () => {
      await React.act(async () => { q('.superworker-mdlg-trigger').click() })
    },
    close: async () => {
      await React.act(async () => {
        document.body.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }))
      })
    },
    unmount: async () => {
      await React.act(async () => { root.unmount() })
      container.remove()
    },
  }
}

const entryButton = (view, kind) => view.querySelector(`.superworker-mdlg-entry[data-kind="${kind}"]`)

/* ── The trigger's reading ─────────────────────────────────────────────────────────────────── */

test('the trigger reads the model in force, with its level beside it, and the follow word when the chain states nothing', async () => {
  const view = await mountPicker(baseProps().props)
  try {
    assert.equal(view.trigger().textContent, t('config.model.host-default'))
    assert.equal(view.trigger().title, t('config.model.host-default'))
    await view.setProps({ entry: modelEntry('zai/glm-5.4') })
    assert.equal(view.trigger().textContent, 'GLM-5.4', 'a bare route is the model at its default effort, and reads as the model alone')
    await view.setProps({ entry: modelEntry({ dsh: { model: 'zai/glm-5.4', effort: 'high' } }) })
    assert.equal(view.trigger().textContent, `GLM-5.4 · ${t('config.effort.word.high')}`)
    await view.setProps({ entry: modelEntry('retired/one'), routes: [] })
    assert.equal(view.trigger().textContent, 'retired/one', 'a route the catalogue dropped reads as it is stored')
    await view.setProps({ scope: 'line', entry: modelEntry(null, 'builtin') })
    assert.equal(view.trigger().textContent, t(emptyWordOf('line')))
    await view.setProps({ scope: 'node', entry: modelEntry(null, 'builtin') })
    assert.equal(view.trigger().textContent, t(emptyWordOf('node')))
  } finally {
    await view.unmount()
  }
})

/* ── The two standing rows, and the effort row's three states ──────────────────────────────── */

test('the open layer stands on two rows, and the effort row keeps its place with its word when it cannot open', async () => {
  const view = await mountPicker(baseProps().props)
  try {
    await view.open()
    const menu = view.menu()
    assert.equal(menu.hidden, false)
    assert.notEqual(entryButton(menu, 'model'), null, 'the model row stands')
    const effort = entryButton(menu, 'effort')
    assert.notEqual(effort, null, 'the effort row stands too — nothing hides a row')
    assert.equal(effort.getAttribute('aria-disabled'), 'true', 'no model in force: the row stands down')
    assert.equal(effort.textContent, `${t('config.model.menu.effort')}${t('config.effort.follow-default')}`)
    assert.equal(menu.textContent.includes(t('config.model.menu.model')), true)

    await view.setProps({ entry: modelEntry('zai/glm-4') })
    const plain = entryButton(view.menu(), 'effort')
    assert.equal(plain.getAttribute('aria-disabled'), 'true')
    assert.ok(view.menu().textContent.includes(t('config.effort.unsupported')), 'a model without levels says so in place')

    await view.setProps({ entry: modelEntry('zai/glm-5.4') })
    const active = entryButton(view.menu(), 'effort')
    assert.equal(active.getAttribute('aria-disabled'), null, 'levels exist: the row opens')
    assert.ok(view.menu().textContent.includes(t('config.effort.word.minimal')), 'the row says the level in force, the registry\'s default')
  } finally {
    await view.unmount()
  }
})

test('an effort the catalogue never listed reads as itself on the row, the same word the trigger spells', async () => {
  const view = await mountPicker(baseProps({ entry: modelEntry({ dsh: { model: 'zai/glm-5.4', effort: 'turbo' } }) }).props)
  try {
    assert.equal(view.trigger().textContent, 'GLM-5.4 · turbo', 'the trigger reads the bound word as stored')
    await view.open()
    const effort = entryButton(view.menu(), 'effort')
    assert.equal(effort.getAttribute('aria-disabled'), null, 'the row still opens: the held model is concrete with levels')
    assert.ok(effort.textContent.includes('turbo'), 'the row reads the bound word too, not the registry\'s default in its place')
    assert.equal(effort.textContent.includes(t('config.effort.word.minimal')), false,
      'the registry\'s default never stands in for a word the reader bound')
    await React.act(async () => { effort.click() })
    const rows = [...view.menu().querySelectorAll('.superworker-mdlg-row')]
    assert.ok(rows.every((row) => row.getAttribute('aria-selected') !== 'true'), 'no listed option wears the check for an unlisted word')
  } finally {
    await view.unmount()
  }
})

/* ── The model list: groups, the follow choice, the dropped route, the fold ────────────────── */

test('the model drill keeps the follow choice on top, a dropped route of its own, the catalogue grouped, and the fold as one entry', async () => {
  const view = await mountPicker(baseProps({ entry: modelEntry('retired/one') }).props)
  try {
    await view.open()
    await React.act(async () => { entryButton(view.menu(), 'model').click() })
    const menu = view.menu()
    const rows = [...menu.querySelectorAll('.superworker-mdlg-row')]
    assert.equal(rows[0].textContent, t('config.model.host-default'), 'the follow choice leads')
    assert.deepEqual(rows.slice(1, 2).map((row) => row.textContent), ['retired/one'], 'a dropped route keeps its own row, spelled as stored')
    const groups = [...menu.querySelectorAll('.superworker-mdlg-group')].map((group) => group.textContent)
    assert.deepEqual(groups, ['Z.ai', 'Nexus'], 'one label per provider, in the host\'s order')
    const names = rows.map((row) => row.textContent)
    assert.deepEqual(names.slice(2), ['GLM-5.4', 'GLM-4', 'Hydrogen'],
      'the split ids folded into one entry; no variant ids remain in the list')
    const hydrogen = rows.find((row) => row.textContent === 'Hydrogen')
    assert.notEqual(hydrogen, undefined)
    assert.equal(hydrogen.classList.contains('is-drill'), false, 'folded entries select directly instead of opening a third drill')
    assert.equal(hydrogen.querySelector('.superworker-mdlg-chev'), null, 'no chevron is drawn on folded model rows')
  } finally {
    await view.unmount()
  }
})

test('the search narrows the list over name and route, and clearing it hands the whole list back', async () => {
  const view = await mountPicker(baseProps().props)
  try {
    await view.open()
    await React.act(async () => { entryButton(view.menu(), 'model').click() })
    const query = view.menu().querySelector('.superworker-mdlg-query')
    const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set
    await React.act(async () => {
      setValue.call(query, 'glm')
      query.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
    let rows = [...view.menu().querySelectorAll('.superworker-mdlg-row')]
    assert.deepEqual(rows.map((row) => row.textContent), ['GLM-5.4', 'GLM-4'], 'a model id finds its matches, and only them')
    await React.act(async () => {
      setValue.call(query, 'nexus')
      query.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
    rows = [...view.menu().querySelectorAll('.superworker-mdlg-row')]
    assert.deepEqual(rows.map((row) => row.textContent), ['Hydrogen'], 'a provider group finds its own')
    await React.act(async () => { view.menu().querySelector('.superworker-mdlg-clear').click() })
    rows = [...view.menu().querySelectorAll('.superworker-mdlg-row')]
    assert.equal(rows.length, 4, 'the cleared term hands the whole list back')
  } finally {
    await view.unmount()
  }
})

/* ── The writes ────────────────────────────────────────────────────────────────────────────── */

test('a plain pick lands this host\'s entry alone — the bare route, the new model at its own default effort', async () => {
  const { props, writes } = baseProps({ entry: modelEntry('zai/glm-4'), overridden: true })
  const view = await mountPicker(props)
  try {
    await view.open()
    await React.act(async () => { entryButton(view.menu(), 'model').click() })
    const target = [...view.menu().querySelectorAll('.superworker-mdlg-row')]
      .find((row) => row.textContent === 'GLM-5.4')
    await React.act(async () => { target.click() })
    assert.deepEqual(writes, [{ key: 'model', value: '{"dsh":"zai/glm-5.4"}' }],
      'model and default effort one landed entry: the effort never rides across a model change')
    assert.equal(view.menu().hidden, true, 'the pick closes the layer')
    assert.equal(document.activeElement, view.trigger(), 'the focus lands back on the trigger')
  } finally {
    await view.unmount()
  }
})

test('the effort list opens on the level row, the model default wears the check, and a pick lands the bound entry atomically', async () => {
  const { props, writes } = baseProps({ entry: modelEntry('zai/glm-5.4') })
  const view = await mountPicker(props)
  try {
    await view.open()
    await React.act(async () => { entryButton(view.menu(), 'effort').click() })
    const menu = view.menu()
    assert.notEqual(menu.querySelector('.superworker-mdlg-back'), null, 'the drill carries its back header')
    const rows = [...menu.querySelectorAll('.superworker-mdlg-row')]
    assert.deepEqual(rows.map((row) => row.textContent),
      [t('config.effort.model-default'), t('config.effort.word.minimal'), t('config.effort.word.high')],
      'the default option leads, then the registry\'s levels in its own order')
    assert.equal(rows[0].getAttribute('aria-selected'), 'true', 'no level bound: the model default wears the check')
    assert.equal(rows[1].getAttribute('aria-selected'), 'false')

    await React.act(async () => { rows[2].click() })
    assert.deepEqual(writes, [{ key: 'model', value: '{"dsh":{"model":"zai/glm-5.4","effort":"high"}}' }],
      'model and level one landed entry')
    assert.equal(view.menu().hidden, true)
  } finally {
    await view.unmount()
  }
})

test('picking the model default lands the bare route, which is the engine\'s own reset-to-default spelling', async () => {
  const { props, writes } = baseProps({ entry: modelEntry({ dsh: { model: 'zai/glm-5.4', effort: 'high' } }) })
  const view = await mountPicker(props)
  try {
    assert.ok(view.trigger().textContent.includes(t('config.effort.word.high')), 'the trigger reads the bound level')
    await view.open()
    await React.act(async () => { entryButton(view.menu(), 'effort').click() })
    const rows = [...view.menu().querySelectorAll('.superworker-mdlg-row')]
    assert.equal(rows[2].getAttribute('aria-selected'), 'true', 'the bound level wears the check')
    await React.act(async () => { rows[0].click() })
    assert.deepEqual(writes, [{ key: 'model', value: '{"dsh":"zai/glm-5.4"}' }])
  } finally {
    await view.unmount()
  }
})

test('picking a folded model writes its default route and closes; re-picking the active folded model keeps its effort', async () => {
  const { props, writes } = baseProps()
  const view = await mountPicker(props)
  try {
    await view.open()
    await React.act(async () => { entryButton(view.menu(), 'model').click() })
    const hydrogen = [...view.menu().querySelectorAll('.superworker-mdlg-row')].find((row) => row.textContent === 'Hydrogen')
    await React.act(async () => { hydrogen.click() })
    assert.deepEqual(writes, [{ key: 'model', value: '{"dsh":"ni/hydrogen"}' }],
      'selecting a folded model writes its default route immediately')
    assert.equal(view.menu().hidden, true, 'selecting a folded model closes the popover')
    assert.equal(document.activeElement, view.trigger(), 'focus returns to trigger')
  } finally {
    await view.unmount()
  }

  const held = baseProps({ entry: modelEntry('ni/hydrogen-low', 'project'), overridden: false })
  const view2 = await mountPicker(held.props)
  try {
    await view2.open()
    await React.act(async () => { entryButton(view2.menu(), 'model').click() })
    const hydrogen = [...view2.menu().querySelectorAll('.superworker-mdlg-row')].find((row) => row.textContent === 'Hydrogen')
    assert.equal(hydrogen.getAttribute('aria-selected'), 'true', 'active folded model wears the selected state')
    assert.notEqual(hydrogen.querySelector('.superworker-mdlg-tick'), null, 'active folded model wears the checkmark')
    assert.equal(hydrogen.querySelector('.superworker-mdlg-chev'), null)
    await React.act(async () => { hydrogen.click() })
    assert.deepEqual(held.writes, [], 're-picking the already-held folded model does not reset its effort')
    assert.equal(view2.menu().hidden, true)
  } finally {
    await view2.unmount()
  }
})

test('an inherited concrete model opens its levels, and a level pick lands the bound entry on this layer', async () => {
  const { props, writes } = baseProps({ scope: 'node', entry: modelEntry('zai/glm-5.4', 'project'), overridden: false })
  const view = await mountPicker(props)
  try {
    await view.open()
    const effort = entryButton(view.menu(), 'effort')
    assert.equal(effort.getAttribute('aria-disabled'), null, 'an inherited concrete model is still a concrete model')
    await React.act(async () => { effort.click() })
    const rows = [...view.menu().querySelectorAll('.superworker-mdlg-row')]
    assert.equal(rows[0].classList.contains('is-quiet'), true, 'default option wears quiet styling')
    await React.act(async () => { rows[1].click() })
    assert.deepEqual(writes, [{ key: 'model', value: '{"dsh":{"model":"zai/glm-5.4","effort":"minimal"}}' }],
      'model and level one landed entry on the narrow layer — no orphan effort left behind')
  } finally {
    await view.unmount()
  }
})

test('effort row lists the held folded model\'s variants without dimming Low as default', async () => {
  const agyRoutes = [
    { provider: 'agy', model: 'claude-opus-5-5-low', name: 'Claude Opus 5.5 (Low)', providerName: 'Anthropic' },
    { provider: 'agy', model: 'claude-opus-5-5-high', name: 'Claude Opus 5.5 (High)', providerName: 'Anthropic' },
  ]
  const { props, writes } = baseProps({ routes: agyRoutes, entry: modelEntry('agy/claude-opus-5-5-low', 'project'), overridden: false })
  const view = await mountPicker(props)
  try {
    assert.equal(view.trigger().textContent, `Claude Opus 5.5 · ${t('config.effort.word.low')}`)
    await view.open()
    await React.act(async () => { entryButton(view.menu(), 'effort').click() })
    const menu = view.menu()
    assert.equal(menu.querySelector('.superworker-mdlg-where').textContent, t('config.model.menu.effort'))
    const rows = [...menu.querySelectorAll('.superworker-mdlg-row')]
    assert.deepEqual(rows.map((row) => row.textContent),
      [t('config.effort.word.low'), t('config.effort.word.high')])
    assert.equal(rows[0].classList.contains('is-quiet'), false, 'Low at index 0 is a concrete level, not the default row')
    assert.equal(rows[0].getAttribute('aria-selected'), 'true', 'the held variant wears the check')
    await React.act(async () => { rows[1].dispatchEvent(new dom.window.MouseEvent('mousemove', { bubbles: true })) })
    assert.equal(rows[1].classList.contains('is-hot'), true, 'mousemove syncs keyboard highlight on effort rows')
    await React.act(async () => { rows[1].click() })
    assert.deepEqual(writes, [{ key: 'model', value: '{"dsh":"agy/claude-opus-5-5-high"}' }])
  } finally {
    await view.unmount()
  }
})

test('the follow choice takes this host\'s entry off only when this layer stated it, and names the host', async () => {
  const { props, writes } = baseProps({ entry: modelEntry('zai/glm-5.4'), overridden: true })
  const view = await mountPicker(props)
  try {
    await view.open()
    await React.act(async () => { entryButton(view.menu(), 'model').click() })
    const follow = view.menu().querySelector('.superworker-mdlg-row')
    await React.act(async () => { follow.click() })
    assert.deepEqual(writes, [{ key: 'model', value: null, host: 'dsh' }], 'the entry alone, never the cell')
  } finally {
    await view.unmount()
  }
  const inherited = baseProps({ scope: 'node', entry: modelEntry('zai/glm-5.4', 'project'), overridden: false })
  const view2 = await mountPicker(inherited.props)
  try {
    await view2.open()
    await React.act(async () => { entryButton(view2.menu(), 'model').click() })
    await React.act(async () => { view2.menu().querySelector('.superworker-mdlg-row').click() })
    assert.deepEqual(inherited.writes, [], 'an inherited reading follows already: the choice closes without writing')
  } finally {
    await view2.unmount()
  }
})

test('a write the row waits on never goes out, and the trigger says it is busy', async () => {
  const { props, writes } = baseProps({ entry: modelEntry('zai/glm-5.4'), pending: true })
  const view = await mountPicker(props)
  try {
    assert.equal(view.trigger().getAttribute('aria-disabled'), 'true')
    await view.open()
    await React.act(async () => { entryButton(view.menu(), 'model').click() })
    const target = [...view.menu().querySelectorAll('.superworker-mdlg-row')].find((row) => row.textContent === 'GLM-4')
    await React.act(async () => { target.click() })
    assert.deepEqual(writes, [], 'a pending write bars the press')
  } finally {
    await view.unmount()
  }
})

/* ── The exits: Escape first, the outside press, the IME ───────────────────────────────────── */

test('Escape belongs to the layer first: a drill steps back, the top row folds, and the key never reaches the panel under it', async () => {
  const reached = []
  const spy = (event) => { reached.push(event.key) }
  document.addEventListener('keydown', spy)
  const view = await mountPicker(baseProps().props)
  try {
    await view.open()
    await React.act(async () => { entryButton(view.menu(), 'model').click() })
    await React.act(async () => {
      view.menu().querySelector('.superworker-mdlg-query').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    assert.equal(view.menu().hidden, false, 'a drill steps back before it folds')
    assert.ok(entryButton(view.menu(), 'model') !== null, 'the two standing rows are back')
    await React.act(async () => {
      view.menu().dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    assert.equal(view.menu().hidden, true, 'the open top row folds')
    assert.equal(document.activeElement, view.trigger(), 'the fold hands the focus back')
    assert.deepEqual(reached, [], 'the panel under the layer never heard the key')
  } finally {
    document.removeEventListener('keydown', spy)
    await view.unmount()
  }
})

test('Escape stands down during IME composition (isComposing or keyCode 229)', async () => {
  const view = await mountPicker(baseProps().props)
  try {
    await view.open()
    await React.act(async () => { entryButton(view.menu(), 'model').click() })
    const query = view.menu().querySelector('.superworker-mdlg-query')
    await React.act(async () => {
      query.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true }))
    })
    assert.notEqual(view.menu().querySelector('.superworker-mdlg-query'), null, 'isComposing Escape keeps the drill open')
    await React.act(async () => {
      const event = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      Object.defineProperty(event, 'keyCode', { value: 229 })
      query.dispatchEvent(event)
    })
    assert.notEqual(view.menu().querySelector('.superworker-mdlg-query'), null, 'keyCode 229 Escape keeps the drill open')
    await React.act(async () => {
      query.dispatchEvent(new dom.window.Event('compositionstart', { bubbles: true }))
      query.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      query.dispatchEvent(new dom.window.Event('compositionend', { bubbles: true }))
    })
    assert.notEqual(view.menu().querySelector('.superworker-mdlg-query'), null, 'compositionstart Escape keeps the drill open')
  } finally {
    await view.unmount()
  }
})

test('a press outside the layer folds it without stealing the focus back, while a press inside the portaled menu stays open', async () => {
  const stage = document.createElement('div')
  stage.className = 'superworker-page'
  document.body.appendChild(stage)
  const view = await mountPicker(baseProps().props)
  try {
    stage.appendChild(view.container)
    await view.open()
    const menu = view.menu()
    assert.equal(menu.parentElement, stage, 'menu portals into .superworker-page')
    assert.equal(view.container.contains(menu), false, 'menu is no longer a descendant of trigger wrapper')
    await React.act(async () => {
      menu.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }))
    })
    assert.equal(menu.hidden, false, 'pointerdown inside portaled menu stays open')
    await view.close()
    assert.equal(menu.hidden, true)
  } finally {
    await view.unmount()
    stage.remove()
  }
})

test('while an IME composition stands, the list\'s keys stand down: confirming a candidate picks nothing', async () => {
  const { props, writes } = baseProps({ entry: modelEntry(null, 'builtin') })
  const view = await mountPicker(props)
  try {
    await view.open()
    await React.act(async () => { entryButton(view.menu(), 'model').click() })
    const query = view.menu().querySelector('.superworker-mdlg-query')
    await React.act(async () => {
      query.dispatchEvent(new dom.window.Event('compositionstart', { bubbles: true }))
      query.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      query.dispatchEvent(new dom.window.Event('compositionend', { bubbles: true }))
    })
    assert.deepEqual(writes, [], 'the composition\'s own Enter is the IME\'s, not the list\'s')
  } finally {
    await view.unmount()
  }
})

test('ArrowDown/ArrowUp navigate between Row 1 and Row 2 and state spans expose titles', async () => {
  const view = await mountPicker(baseProps({ entry: modelEntry('zai/glm-5.4') }).props)
  try {
    await view.open()
    const modelRow = entryButton(view.menu(), 'model')
    const effortRow = entryButton(view.menu(), 'effort')
    assert.equal(modelRow.querySelector('.superworker-mdlg-state').title, 'GLM-5.4')
    assert.equal(effortRow.querySelector('.superworker-mdlg-state').title, t('config.effort.word.minimal'))
    assert.equal(document.activeElement, modelRow)
    await React.act(async () => {
      modelRow.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    })
    assert.equal(document.activeElement, effortRow)
    await React.act(async () => {
      effortRow.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    })
    assert.equal(document.activeElement, modelRow)
    await React.act(async () => {
      modelRow.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    })
    assert.equal(document.activeElement, effortRow, 'ArrowUp wraps from Row 1 to Row 2')
  } finally {
    await view.unmount()
  }
})

test('ArrowUp from -1 lands on the last row in the model search list', async () => {
  const view = await mountPicker(baseProps().props)
  try {
    await view.open()
    await React.act(async () => { entryButton(view.menu(), 'model').click() })
    const query = view.menu().querySelector('.superworker-mdlg-query')
    const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set
    await React.act(async () => {
      setValue.call(query, 'zzz-no-match')
      query.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
    assert.equal(query.getAttribute('aria-activedescendant'), null)
    await React.act(async () => {
      setValue.call(query, '')
      query.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
    assert.equal(query.getAttribute('aria-activedescendant'), 'note-model-mdl-opt-0')
    await React.act(async () => {
      query.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    })
    assert.equal(query.getAttribute('aria-activedescendant'), 'note-model-mdl-opt-3', 'ArrowUp wraps to the last item')
  } finally {
    await view.unmount()
  }
})

test('the walk stands on the held model, moves with the arrows, and Enter writes the folded default and closes', async () => {
  const { props, writes } = baseProps({ entry: modelEntry('zai/glm-4') })
  const view = await mountPicker(props)
  try {
    await view.open()
    await React.act(async () => { entryButton(view.menu(), 'model').click() })
    const query = view.menu().querySelector('.superworker-mdlg-query')
    const key = (keyName) => query.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true }))
    const openedAt = query.getAttribute('aria-activedescendant')
    const heldRow = [...view.menu().querySelectorAll('.superworker-mdlg-row')].findIndex((row) => row.textContent === 'GLM-4')
    assert.ok(heldRow >= 0)
    assert.equal(openedAt, `note-model-mdl-opt-${String(heldRow)}`, 'the walk stands on the held model before it moves')
    await React.act(async () => { key('ArrowDown') })
    const activeId = view.menu().querySelector('[aria-activedescendant]').getAttribute('aria-activedescendant')
    assert.notEqual(activeId, openedAt, 'one arrow, one step')
    await React.act(async () => { key('Enter') })
    assert.deepEqual(writes, [{ key: 'model', value: '{"dsh":"ni/hydrogen"}' }], 'Enter writes the folded model default route')
    assert.equal(view.menu().hidden, true, 'Enter closes the picker')
  } finally {
    await view.unmount()
  }
})

test('the empty word speaks the panel\'s own host: an Antigravity panel never reads the DSH name', async () => {
  assert.equal(t(emptyWordOf('project')), t('config.model.host-default'))
  assert.equal(t(emptyWordOf('project', 'antigravity')), t('config.model.host-default.antigravity'))
  const view = await mountPicker(baseProps({ localHost: 'antigravity' }).props)
  try {
    assert.equal(view.trigger().textContent, t('config.model.host-default.antigravity'),
      'the trigger reads the empty word of the panel\'s own host')
  } finally {
    await view.unmount()
  }
})

test('a held folded variant stands the walk on its folded entry, not on the follow choice', async () => {
  const view = await mountPicker(baseProps({ entry: modelEntry('ni/hydrogen-low', 'project') }).props)
  try {
    await view.open()
    await React.act(async () => { entryButton(view.menu(), 'model').click() })
    const query = view.menu().querySelector('.superworker-mdlg-query')
    const rows = [...view.menu().querySelectorAll('.superworker-mdlg-row')]
    const hydrogenAt = rows.findIndex((row) => row.textContent === 'Hydrogen')
    assert.ok(hydrogenAt > 0, 'the folded entry stands in the list')
    assert.equal(query.getAttribute('aria-activedescendant'), `note-model-mdl-opt-${String(hydrogenAt)}`,
      'the walk stands on the folded entry the held variant names')
  } finally {
    await view.unmount()
  }
})

/* ── The level list's own keys ─────────────────────────────────────────────────────────────── */

test('the effort list takes the keyboard: the arrows move the walk, and Enter and Space land the write a click lands', async () => {
  const { props, writes } = baseProps({ entry: modelEntry('zai/glm-5.4') })
  const view = await mountPicker(props)
  try {
    await view.open()
    await React.act(async () => { entryButton(view.menu(), 'effort').click() })
    const list = view.menu().querySelector('.superworker-mdlg-list')
    assert.equal(list.getAttribute('tabindex'), '0', 'the list itself is the walk\'s focus stop')
    assert.equal(list.getAttribute('aria-activedescendant'), 'note-model-mdl-eopt-0', 'the walk stands on the option in force')
    const key = (name) => list.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
    await React.act(async () => { key('ArrowDown') })
    await React.act(async () => { key('ArrowDown') })
    assert.equal(list.getAttribute('aria-activedescendant'), 'note-model-mdl-eopt-2', 'one arrow, one step')
    assert.equal(list.querySelectorAll('.superworker-mdlg-row')[2].classList.contains('is-hot'), true, 'the walk\'s step is seen')
    await React.act(async () => { key('Enter') })
    assert.deepEqual(writes, [{ key: 'model', value: '{"dsh":{"model":"zai/glm-5.4","effort":"high"}}' }],
      'Enter lands the same bound entry a press on the walked row lands')
    assert.equal(view.menu().hidden, true, 'the pick closes the layer')

    await view.open()
    await React.act(async () => { entryButton(view.menu(), 'effort').click() })
    const list2 = view.menu().querySelector('.superworker-mdlg-list')
    const key2 = (name) => list2.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
    await React.act(async () => { key2('ArrowDown') })
    await React.act(async () => { key2('ArrowDown') })
    await React.act(async () => { key2(' ') })
    assert.deepEqual(writes[1], { key: 'model', value: '{"dsh":{"model":"zai/glm-5.4","effort":"high"}}' },
      'Space picks where the walk stands, exactly as the row\'s own press does')
  } finally {
    await view.unmount()
  }
})

test('the effort list for a held folded model walks by keyboard: the arrows stand, Enter lands the full id', async () => {
  const { props, writes } = baseProps({ entry: modelEntry('ni/hydrogen-low', 'project') })
  const view = await mountPicker(props)
  try {
    await view.open()
    await React.act(async () => { entryButton(view.menu(), 'effort').click() })
    const list = view.menu().querySelector('.superworker-mdlg-list')
    assert.equal(list.getAttribute('tabindex'), '0', 'the effort list is the keyboard stop')
    assert.equal(list.getAttribute('aria-activedescendant'), 'note-model-mdl-eopt-1', 'the walk stands on the held variant')
    const key = (name) => list.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
    await React.act(async () => { key('ArrowDown') })
    await React.act(async () => { key('Enter') })
    assert.deepEqual(writes, [{ key: 'model', value: '{"dsh":"ni/hydrogen-high"}' }],
      'the effort list\'s keyboard pick lands the full id, the click\'s own write')
  } finally {
    await view.unmount()
  }
})

test('the menu carries its own id: the trigger names the dialog, and the row sentence keeps its id to itself', async () => {
  const sentence = document.createElement('span')
  sentence.id = 'note-model'
  document.body.appendChild(sentence)
  const view = await mountPicker(baseProps().props)
  try {
    const menu = view.menu()
    assert.equal(menu.id, 'note-model-mdl-menu', 'the menu\'s id is the picker\'s own, not the sentence\'s')
    assert.equal(document.querySelectorAll('#note-model').length, 1, 'the sentence\'s id is not taken twice on the page')
    assert.equal(document.getElementById(view.trigger().getAttribute('aria-controls')), menu, 'the trigger\'s dialog reference resolves to the menu')
    assert.equal(view.trigger().getAttribute('aria-describedby'), 'note-model', 'the description still names the row sentence')
  } finally {
    await view.unmount()
    sentence.remove()
  }
})

/* ── The measure ───────────────────────────────────────────────────────────────────────────── */

test('the open layer is measured into the visible box intersection, flips upward when tight, and tracks scroll', async () => {
  const stage = document.createElement('div')
  stage.className = 'superworker-page'
  document.body.appendChild(stage)
  const savedHeight = window.innerHeight
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 })
  const view = await mountPicker(baseProps().props)
  try {
    stage.appendChild(view.container)
    const page = stage
    const root = view.q('.superworker-mdlg')
    page.getBoundingClientRect = () => ({ left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844, x: 0, y: 0, toJSON: () => {} })
    root.getBoundingClientRect = () => ({ left: 300, top: 500, right: 380, bottom: 528, width: 80, height: 28, x: 300, y: 500, toJSON: () => {} })
    await view.open()
    const menu = view.menu()
    assert.equal(menu.parentElement, stage)
    const left = Number.parseFloat(menu.style.left)
    const top = Number.parseFloat(menu.style.top)
    const room = Number.parseFloat(menu.style.maxHeight)
    assert.ok(left >= 12, 'the layer clears the box\'s own inset on the left')
    assert.ok(left + 264 <= 390, `the layer fits a 390 box: left ${String(left)} plus its width stays inside`)
    assert.equal(top, 534, 'the layer hangs under the trigger, one gap below')
    assert.equal(room, 844 - 528 - 6 - 12, 'the room is the box\'s own remainder under the trigger, minus gap and inset')
    assert.ok(528 + 6 + room <= 844, 'a tall box keeps the layer above its own bottom edge')
    /* When window.innerHeight is shorter than the page box, viewport clamping binds room below. */
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 700 })
    await React.act(async () => { window.dispatchEvent(new dom.window.Event('resize')) })
    assert.equal(Number.parseFloat(menu.style.maxHeight), 700 - 528 - 6 - 12)
    /* Scroll repositions the open menu against the trigger's new rect. */
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 })
    root.getBoundingClientRect = () => ({ left: 300, top: 420, right: 380, bottom: 448, width: 80, height: 28, x: 300, y: 420, toJSON: () => {} })
    await React.act(async () => { document.dispatchEvent(new dom.window.Event('scroll')) })
    assert.equal(Number.parseFloat(menu.style.top), 454, 'scroll re-anchors the fixed menu below the trigger')
    /* The measure corrects for whatever element between here and the box is positioned. */
    const holder = document.createElement('div')
    holder.style.position = 'relative'
    holder.getBoundingClientRect = () => ({ left: 40, top: 30, right: 440, bottom: 900, width: 400, height: 870, x: 40, y: 30, toJSON: () => {} })
    Object.defineProperty(menu, 'offsetParent', { configurable: true, get: () => holder })
    await React.act(async () => {
      window.dispatchEvent(new dom.window.Event('resize'))
    })
    const correctedLeft = Number.parseFloat(menu.style.left)
    const correctedTop = Number.parseFloat(menu.style.top)
    assert.ok(Math.abs(correctedLeft - left + 40) < 0.5 && Math.abs(correctedTop - 454 + 30) < 0.5,
      'the style coordinates answer to the positioned ancestor, the measure to the box')
    Object.defineProperty(menu, 'offsetParent', { configurable: true, get: () => null })
    /* A landscape page (844×390) with the trigger low in the form flips upward above the trigger. */
    page.getBoundingClientRect = () => ({ left: 0, top: 0, right: 844, bottom: 390, width: 844, height: 390, x: 0, y: 0, toJSON: () => {} })
    root.getBoundingClientRect = () => ({ left: 20, top: 300, right: 220, bottom: 328, width: 200, height: 28, x: 20, y: 300, toJSON: () => {} })
    await view.close()
    await view.open()
    const upTop = Number.parseFloat(menu.style.top)
    const upRoom = Number.parseFloat(menu.style.maxHeight)
    assert.equal(upRoom, 300 - 6 - 12, 'flipped menu uses the larger room above the trigger')
    assert.ok(upTop + 104 <= 300 - 6, `flipped menu sits above the trigger without overlap: top ${String(upTop)}`)
  } finally {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: savedHeight })
    await view.unmount()
    stage.remove()
  }
})

test('inside the node inspector the layer measures the panel\'s own form body: a short panel keeps every row reachable', async () => {
  const pageEl = document.createElement('div')
  pageEl.className = 'superworker-page'
  const panel = document.createElement('div')
  panel.className = 'superworker-inspector'
  const body = document.createElement('div')
  body.className = 'superworker-inspector-body'
  document.body.appendChild(pageEl)
  pageEl.appendChild(panel)
  panel.appendChild(body)
  const savedHeight = window.innerHeight
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 })
  const view = await mountPicker(baseProps().props)
  try {
    body.appendChild(view.container)
    const root = view.q('.superworker-mdlg')
    const rect = (left, top, width, height) => ({
      left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => {},
    })
    /* The panel's height is its content's: a short form ends the body well above the page's bottom edge. */
    pageEl.getBoundingClientRect = () => rect(0, 0, 1200, 900)
    body.getBoundingClientRect = () => rect(780, 36, 408, 412)
    root.getBoundingClientRect = () => rect(940, 122, 200, 28)
    await view.open()
    const menu = view.menu()
    assert.equal(menu.parentElement, pageEl, 'inspector menu portals out to .superworker-page to escape clipping')
    const top = Number.parseFloat(menu.style.top)
    const room = Number.parseFloat(menu.style.maxHeight)
    const left = Number.parseFloat(menu.style.left)
    const bodyBottom = 36 + 412
    assert.equal(room, bodyBottom - 150 - 6 - 12, 'the room is the form body\'s own remainder under the trigger')
    assert.ok(top + room <= bodyBottom, `the layer stays inside the panel: bottom ${String(top + room)} <= body bottom ${String(bodyBottom)}`)
    assert.ok(left >= 780 && left + 264 <= 780 + 408, 'the layer clears the panel\'s own edges sideways too')
    /* The capped panel: the body reaches the max-height edge, and the cap still binds the room. */
    body.getBoundingClientRect = () => rect(780, 36, 408, 852)
    root.getBoundingClientRect = () => rect(940, 300, 200, 28)
    await view.close()
    await view.open()
    const cappedRoom = Number.parseFloat(menu.style.maxHeight)
    const cappedTop = Number.parseFloat(menu.style.top)
    assert.equal(cappedRoom, 465, 'the cap still binds when the body is tall')
    assert.ok(cappedTop + cappedRoom <= 36 + 852, 'a tall body keeps the layer inside its own edge too')
  } finally {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: savedHeight })
    await view.unmount()
    pageEl.remove()
  }
})

test('a trigger near the bottom flips upward when space above is larger, and keeps the floor when neither side has room', async () => {
  const stage = document.createElement('div')
  stage.className = 'superworker-page'
  document.body.appendChild(stage)
  const savedHeight = window.innerHeight
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 })
  const view = await mountPicker(baseProps().props)
  try {
    stage.appendChild(view.container)
    const root = view.q('.superworker-mdlg')
    const rect = (left, top, width, height) => ({
      left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => {},
    })
    stage.getBoundingClientRect = () => rect(0, 0, 390, 400)
    root.getBoundingClientRect = () => rect(20, 368, 200, 28)
    await view.open()
    const menu = view.menu()
    assert.equal(menu.hidden, false)
    assert.equal(Number.parseFloat(menu.style.maxHeight), 368 - 6 - 12, 'flips upward using full room above')
    assert.ok(Number.parseFloat(menu.style.top) + 104 <= 368 - 6, 'flipped layer stays above trigger')
    assert.notEqual(entryButton(menu, 'model'), null, 'the standing row is in the layer')
    assert.equal(document.activeElement, menu.querySelector('button'),
      'the focus the layer took stands on a row the reader can see')
    /* Tiny box where neither side has space: floor still keeps one row reachable. */
    stage.getBoundingClientRect = () => rect(0, 0, 390, 60)
    root.getBoundingClientRect = () => rect(20, 16, 200, 28)
    await view.close()
    await view.open()
    assert.equal(Number.parseFloat(menu.style.maxHeight), 38, 'the floor keeps about one standing row visible when neither side has room')
    await React.act(async () => { entryButton(menu, 'model').click() })
    assert.notEqual(view.menu().querySelector('.superworker-mdlg-back'), null,
      'the visible row still drills: the layer is operable, not just drawn')
  } finally {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: savedHeight })
    await view.unmount()
    stage.remove()
  }
})

test('switching rows to models re-measures unclipped list height to flip upward, ignores internal scroll, traps Tab, and renders inline outside a scoped root', async () => {
  const stage = document.createElement('div')
  stage.className = 'superworker-page'
  document.body.appendChild(stage)
  const savedHeight = window.innerHeight
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 })
  const view = await mountPicker(baseProps().props)
  try {
    stage.appendChild(view.container)
    const root = view.q('.superworker-mdlg')
    const rect = (left, top, width, height) => ({
      left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => {},
    })
    /* Compact rows view fits below (260px), while models view overflows its list past 260px with 550px available above. */
    stage.getBoundingClientRect = () => rect(0, 0, 400, 860)
    root.getBoundingClientRect = () => rect(20, 568, 200, 28)
    await view.open()
    const menu = view.menu()
    assert.equal(Number.parseFloat(menu.style.maxHeight), 246, 'rows view stays below when compact height fits')
    Object.defineProperty(menu, 'scrollHeight', { configurable: true, get: () => 180 })
    await React.act(async () => { entryButton(menu, 'model').click() })
    const list = menu.querySelector('.superworker-mdlg-list')
    Object.defineProperty(list, 'clientHeight', { configurable: true, get: () => 100 })
    Object.defineProperty(list, 'scrollHeight', { configurable: true, get: () => 400 })
    /* Trigger re-measurement via external scroll event. */
    await React.act(async () => { window.dispatchEvent(new window.Event('resize')) })
    assert.equal(Number.parseFloat(menu.style.maxHeight), 465, 'switching to a tall list flips upward using roomAbove')
    assert.ok(Number.parseFloat(menu.style.top) < 568, 'flipped models list sits above the trigger')

    /* Scrolling inside the menu's own list must not reposition or re-read layout. */
    let reads = 0
    const origRect = root.getBoundingClientRect
    root.getBoundingClientRect = () => { reads += 1; return origRect() }
    await React.act(async () => { list.dispatchEvent(new window.Event('scroll', { bubbles: false })) })
    assert.equal(reads, 0, 'internal list scroll is ignored by the capture-phase scroll listener')

    /* Tab wraps inside the open portaled menu instead of jumping to outer document chrome. */
    const focusables = [...menu.querySelectorAll('button:not([disabled]):not([aria-disabled="true"]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    assert.ok(focusables.length >= 2)
    focusables[focusables.length - 1].focus()
    await React.act(async () => {
      document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    })
    assert.equal(document.activeElement, focusables[0], 'Tab wraps from last to first inside open menu')
    await React.act(async () => {
      document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    })
    assert.equal(document.activeElement, focusables[focusables.length - 1], 'Shift+Tab wraps from first to last')
  } finally {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: savedHeight })
    await view.unmount()
    stage.remove()
  }

  /* Without a `.superworker-page` or `.superworker-settings-page` ancestor, render inline rather than unstyled on `document.body`. */
  const bare = await mountPicker(baseProps().props)
  try {
    await bare.open()
    assert.equal(bare.menu().parentElement, bare.q('.superworker-mdlg'), 'inline fallback stays inside .superworker-mdlg')
  } finally {
    await bare.unmount()
  }
})
