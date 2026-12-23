/* The workspace selector at the top of the panel: locks in "where the list comes from", "which
 * bucket this session falls into", and — over the real picker view — how the trigger and its
 * search list behave: the rows' order and identities, the filter over name and path, the keyboard
 * walk and its IME guard, the focus hand-back, and the pick write.
 *
 * The list comes from the read-only face on DSH's `workspaces` service; malformed shapes count as
 * absent. With no list, the empty list is the same object every time — a freshly built one would
 * make React think it keeps changing.
 *
 * The picker is a `.tsx`, so the file compiles it once with the repo's own bundler into the
 * workspace `.tmp/` and imports that — react stays external, and the jsdom page is in place
 * before the module loads. The assertions read words off the bundled tables and states off roles
 * and classes, never off a fixed sentence: behaviour and identity are pinned, wording is not.
 *
 *   node --test tests/client-workspaces.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import { NO_WORKSPACES, workspaceOf, workspacesAt } from '../src/client/seams/workspaces.ts'
import { createLocalePort } from '../src/client/seams/locale.ts'

function choice(workspaceId, sessionIds = []) {
  return { workspaceId, path: `C:\\${workspaceId}`, title: workspaceId, sessionIds }
}

function source(items) {
  const snapshot = { items }
  const listeners = []
  return {
    listeners,
    face: {
      getSnapshot: () => snapshot,
      subscribe: (listener) => {
        listeners.push(listener)
        return () => { listeners.splice(listeners.indexOf(listener), 1) }
      },
    },
  }
}

test('the list comes off the context: only with both getSnapshot and subscribe does it count', () => {
  const { face } = source([choice('w-1')])
  const owner = { get: (name) => (name === 'workspaces' ? { list: face } : undefined) }

  assert.equal(workspacesAt(owner), face)
})

test('a list hanging off a property (a context with no get) is recognized too', () => {
  const { face } = source([choice('w-1')])

  assert.equal(workspacesAt({ workspaces: { list: face } }), face)
})

test('a malformed shape: one hand missing, or not a list at all, counts as absent', () => {
  assert.equal(workspacesAt({ get: () => ({ list: { getSnapshot: () => ({ items: [] }) } }) }), undefined)
  assert.equal(workspacesAt({ get: () => ({ list: { subscribe: () => () => undefined } }) }), undefined)
  assert.equal(workspacesAt({ get: () => ({ list: null }) }), undefined)
  assert.equal(workspacesAt({ get: () => undefined }), undefined)
  assert.equal(workspacesAt(undefined), undefined)
})

test('the empty list when there is none: always the same object, subscribing to it does nothing', () => {
  assert.equal(NO_WORKSPACES.getSnapshot(), NO_WORKSPACES.getSnapshot())
  assert.deepEqual(NO_WORKSPACES.getSnapshot().items, [])
  assert.equal(typeof NO_WORKSPACES.subscribe(() => undefined), 'function')
})

test('which workspace this session falls in: it belongs to whichever workspace lists its identity', () => {
  const items = [choice('w-1', ['s-9']), choice('w-2', ['s-7', 's-8'])]

  assert.equal(workspaceOf(items, 's-7')?.workspaceId, 'w-2')
  assert.equal(workspaceOf(items, 's-9')?.workspaceId, 'w-1')
})

test('listed nowhere, or no session at all: ungrouped', () => {
  const items = [choice('w-1', ['s-9'])]

  assert.equal(workspaceOf(items, 's-404'), undefined)
  assert.equal(workspaceOf(items, ''), undefined)
  assert.equal(workspaceOf(items, undefined), undefined)
  assert.equal(workspaceOf([], 's-9'), undefined)
})

/* ---- The picker view, mounted: the trigger, the list, the search, the keys ---- */

const REPO = join(import.meta.dirname, '..')
const OUT = join(REPO, '.tmp', 'test-workspace-picker')
process.once('exit', () => rmSync(OUT, { recursive: true, force: true }))

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>')
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.Node = dom.window.Node
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const React = await import('react')
const { createRoot } = await import('react-dom/client')
const t = createLocalePort().getSnapshot().t

/* The view, compiled once: react left external, the relative graph bundled in. */
const { rolldown } = await import('rolldown')
await rm(OUT, { recursive: true, force: true })
await mkdir(OUT, { recursive: true })
{
  const bundle = await rolldown({
    input: join(REPO, 'src', 'client', 'views', 'workspace-picker.tsx'),
    external: [/^react($|\/)/u],
    platform: 'neutral',
  })
  const { output } = await bundle.generate({ format: 'esm', entryFileNames: 'picker.mjs' })
  await bundle.close()
  await writeFile(join(OUT, 'picker.mjs'), output[0].code, 'utf8')
}
const { WorkspacePicker, workspaceMatches } = await import(pathToFileURL(join(OUT, 'picker.mjs')).href)

const space = (id, over = {}) => ({ workspaceId: id, path: over.path ?? `C:\\${id}`, title: over.title ?? id })

/** A controlled input's value has to go through the native setter, so React's own value tracking
 * reads the change instead of suppressing the event as a no-op. */
const setValue = (field, text) => {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set
  setter.call(field, text)
}

async function withPicker(props, run) {
  const holder = document.createElement('div')
  document.body.appendChild(holder)
  const root = createRoot(holder)
  const picks = []
  await React.act(async () => {
    root.render(React.createElement(WorkspacePicker, {
      items: [],
      chosenId: '',
      ...props,
      onPick: props.onPick ?? ((id) => picks.push(id)),
    }))
  })
  try {
    await run({
      holder,
      picks,
      click: async (el) => {
        await React.act(async () => { el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
      },
      key: async (el, key) => {
        await React.act(async () => { el.dispatchEvent(new dom.window.KeyboardEvent('keydown', { bubbles: true, key })) })
      },
      compose: async (el, type) => {
        await React.act(async () => { el.dispatchEvent(new dom.window.CompositionEvent(type, { bubbles: true })) })
      },
      signal: async (el, type) => {
        await React.act(async () => { el.dispatchEvent(new dom.window.Event(type, { bubbles: true })) })
      },
      type: async (text) => {
        const field = query(holder)
        setValue(field, text)
        await React.act(async () => { field.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
      },
    })
  } finally {
    await React.act(async () => { root.unmount() })
    holder.remove()
  }
}

const trigger = (holder) => holder.querySelector('.superworker-space-trigger')
const rows = (holder) => [...holder.querySelectorAll('.superworker-space-row')]
const query = (holder) => holder.querySelector('.superworker-space-query')
const menu = (holder) => holder.querySelector('.superworker-space-menu')
const openList = async (env) => {
  await env.click(trigger(env.holder))
  return query(env.holder)
}

test('the filter keeps a row whose name or path carries the term, slash spelling matching backslash', () => {
  const list = [space('alpha', { path: 'C:\\repos\\alpha' }), space('beta', { path: 'D:\\work\\beta' }), space('gamma')]
  assert.deepEqual(workspaceMatches(list, 'BET'), [1], 'the name match is case-insensitive and keeps its order')
  assert.deepEqual(workspaceMatches(list, 'repos'), [0], 'a path fragment finds its workspace')
  assert.deepEqual(workspaceMatches(list, 'd:/work'), [1], 'a slash spelling matches a backslash path')
  assert.deepEqual(workspaceMatches(list, '  \\work\\beta  '), [1], 'the term is trimmed before the fold')
  assert.deepEqual(workspaceMatches(list, ''), [0, 1, 2], 'an empty term keeps every row')
  assert.deepEqual(workspaceMatches(list, 'no-such-box'), [], 'a term nothing carries keeps nothing')
})

test('collapsed, the trigger reads the picked workspace, keeps the whole path reachable, and the list stays folded', async () => {
  await withPicker({ items: [space('alpha'), space('beta')], chosenId: 'beta' }, async (env) => {
    const door = trigger(env.holder)
    assert.equal(door.getAttribute('aria-expanded'), 'false', 'the list starts folded')
    assert.equal(door.textContent.includes('beta'), true, 'the trigger says the picked workspace')
    assert.equal(door.getAttribute('title'), 'C:\\beta', 'the whole path rides the title')
    assert.equal(menu(env.holder).hidden, true, 'the menu is folded in place, not absent')
    assert.equal(query(env.holder).getAttribute('aria-controls'), 'superworker-space-list', 'the field names its list')
  })
})

test('opened, the list reads every row in order with the ungrouped bucket last and the picked row checked', async () => {
  const word = t('workspace.ungrouped')
  await withPicker({ items: [space('alpha'), space('beta')], chosenId: 'beta' }, async (env) => {
    await openList(env)
    const door = trigger(env.holder)
    assert.equal(door.getAttribute('aria-expanded'), 'true', 'the trigger says the list stands open')
    assert.equal(document.activeElement, query(env.holder), 'the search field holds the focus')
    assert.deepEqual(rows(env.holder).map((row) => row.querySelector('.superworker-space-title').textContent),
      ['alpha', 'beta', word], 'the host order stands, the ungrouped bucket last')
    const paths = rows(env.holder).map((row) => row.querySelector('.superworker-space-path')?.textContent ?? null)
    assert.deepEqual(paths, ['C:\\alpha', 'C:\\beta', null], 'every workspace tells its path, the bucket has none')
    const picked = rows(env.holder).filter((row) => row.getAttribute('aria-selected') === 'true')
    assert.equal(picked.length, 1, 'one row carries the check')
    assert.equal(picked[0].textContent.includes('beta'), true, 'it is the row the panel reads')
    assert.equal(rows(env.holder)[2].className.includes('is-ungrouped'), true, 'the bucket is set off as its own row')
  })
})

test('two same-named workspaces are told apart by their paths, and the pick names the right identity', async () => {
  const twins = [space('one', { title: 'proj', path: 'C:\\one\\proj' }), space('two', { title: 'proj', path: 'C:\\two\\proj' })]
  await withPicker({ items: twins, chosenId: 'one' }, async (env) => {
    await openList(env)
    const list = rows(env.holder)
    assert.equal(list[0].querySelector('.superworker-space-title').textContent, 'proj', 'the shared name is said')
    assert.equal(list[0].getAttribute('aria-selected'), 'true', 'the standing one carries the check')
    assert.equal(list[1].getAttribute('title'), 'C:\\two\\proj', 'the other twin keeps its own path on the row')
    await env.click(list[1])
    assert.deepEqual(env.picks, ['two'], 'the pick hands the id — the identity, not the name')
  })
})

test('the term filters over name and path; no match draws the status line and the way back, and clearing restores the list', async () => {
  await withPicker({ items: [space('alpha', { path: 'C:\\repos\\alpha' }), space('beta')], chosenId: 'alpha' }, async (env) => {
    await openList(env)
    await env.type('repos')
    assert.equal(rows(env.holder).length, 1, 'the path fragment narrows the list to its workspace')
    await env.type('C:\\beta')
    assert.equal(rows(env.holder).length, 1, 'a backslash term still finds the workspace')
    assert.equal(rows(env.holder)[0].textContent.includes('beta'), true, 'and it is the right one')
    await env.type('no-such-box')
    assert.equal(rows(env.holder).length, 0, 'no match leaves no row')
    const said = env.holder.querySelector('.superworker-space-empty')
    assert.equal(said?.getAttribute('role'), 'status', 'the no-match reading is a status line')
    assert.equal(said?.textContent, t('workspace.empty'), 'it is the list\u2019s own word for nothing')
    const clear = env.holder.querySelector('.superworker-space-clear')
    assert.equal(clear.getAttribute('aria-label'), t('workspace.search.clear'), 'the way back is labelled')
    await env.click(clear)
    assert.equal(rows(env.holder).length, 3, 'clearing restores every row, the bucket with them')
    assert.equal(env.holder.querySelector('.superworker-space-clear'), null, 'the hand goes away with an empty term')
    assert.equal(document.activeElement, query(env.holder), 'the field keeps the focus for the next term')
  })
})

test('the keyboard walks the rows and wraps; Enter picks, closes, and hands the focus back', async () => {
  await withPicker({ items: [space('alpha'), space('beta'), space('gamma')], chosenId: 'alpha' }, async (env) => {
    await openList(env)
    const hot = () => env.holder.querySelector('.superworker-space-row.is-hot')
    assert.equal(hot().textContent.includes('alpha'), true, 'an unfiltered list stands on the picked row')
    const field = query(env.holder)
    await env.key(field, 'ArrowDown')
    assert.equal(hot().textContent.includes('beta'), true, 'down moves one row')
    await env.key(field, 'ArrowDown')
    assert.equal(hot().textContent.includes('gamma'), true, 'the walk reaches the last workspace')
    await env.key(field, 'ArrowDown')
    assert.equal(hot().className.includes('is-ungrouped'), true, 'the walk reaches the ungrouped bucket too')
    await env.key(field, 'ArrowDown')
    assert.equal(hot().textContent.includes('alpha'), true, 'down past the last row wraps to the first')
    await env.key(field, 'ArrowUp')
    assert.equal(hot().className.includes('is-ungrouped'), true, 'up from the first row wraps to the bucket')
    await env.key(field, 'ArrowUp')
    assert.equal(hot().textContent.includes('gamma'), true, 'up past the bucket returns to the last workspace')
    assert.equal(hot().getAttribute('aria-selected'), 'false', 'the walk\u2019s highlight is not the picked mark')
    await env.key(field, 'Enter')
    assert.deepEqual(env.picks, ['gamma'], 'Enter picks the row the walk stands on')
    assert.equal(menu(env.holder).hidden, true, 'the pick folds the list')
    assert.equal(document.activeElement, trigger(env.holder), 'and the focus is handed back to the trigger')
  })
})

test('Escape folds the list with the focus handed back, without picking anything', async () => {
  await withPicker({ items: [space('alpha')], chosenId: 'alpha' }, async (env) => {
    await openList(env)
    await env.key(trigger(env.holder), 'Escape')
    assert.equal(menu(env.holder).hidden, true, 'Escape folds the list')
    assert.equal(document.activeElement, trigger(env.holder), 'the focus lands on the trigger')
    assert.deepEqual(env.picks, [], 'folding picks nothing')
  })
})

test('an IME candidate confirm does not pick: the keys stand down while the composition stands, and work again after it', async () => {
  await withPicker({ items: [space('alpha'), space('beta')], chosenId: 'alpha' }, async (env) => {
    await openList(env)
    const field = query(env.holder)
    await env.compose(field, 'compositionstart')
    await env.key(field, 'Enter')
    assert.deepEqual(env.picks, [], 'the confirm-the-candidate Enter is not a pick')
    assert.equal(menu(env.holder).hidden, false, 'and the list stays open')
    await env.key(field, 'ArrowDown')
    const hot = env.holder.querySelector('.superworker-space-row.is-hot')
    assert.equal(hot?.textContent.includes('alpha'), true, 'the walk did not move either')
    await env.compose(field, 'compositionend')
    await env.key(field, 'ArrowDown')
    assert.equal(env.holder.querySelector('.superworker-space-row.is-hot').textContent.includes('beta'), true,
      'after the composition ends, the keys work again')
  })
})

test('picking the row the panel already reads changes nothing; picking the ungrouped bucket hands the empty id over', async () => {
  await withPicker({ items: [space('alpha')], chosenId: 'alpha' }, async (env) => {
    await openList(env)
    await env.click(rows(env.holder)[0])
    assert.deepEqual(env.picks, [], 'the standing row is not re-picked')
    assert.equal(menu(env.holder).hidden, true, 'the list still folds')
    await openList(env)
    await env.click(rows(env.holder)[1])
    assert.deepEqual(env.picks, [''], 'the ungrouped bucket is a pick of its own')
  })
})

test('a press or a focus outside folds the list without stealing the focus back; a second press on the trigger folds it too', async () => {
  const away = document.createElement('button')
  document.body.appendChild(away)
  await withPicker({ items: [space('alpha')], chosenId: 'alpha' }, async (env) => {
    await env.key(trigger(env.holder), 'ArrowDown')
    assert.equal(menu(env.holder).hidden, false, 'the trigger\u2019s arrow keys open the list')
    await env.signal(away, 'pointerdown')
    assert.equal(menu(env.holder).hidden, true, 'an outside press folds the list')
    assert.equal(document.activeElement, query(env.holder), 'and the focus stays where the reader had it')
    await openList(env)
    await React.act(async () => { away.focus() })
    assert.equal(menu(env.holder).hidden, true, 'the focus leaving folds the list as well')
    assert.equal(document.activeElement, away, 'with the focus left where the reader took it')
    await openList(env)
    await env.click(trigger(env.holder))
    assert.equal(menu(env.holder).hidden, true, 'a second press on the trigger folds it too')
    assert.equal(document.activeElement, trigger(env.holder), 'with the focus kept on the trigger')
  })
  away.remove()
})
