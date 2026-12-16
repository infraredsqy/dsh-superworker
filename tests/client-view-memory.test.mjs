/* The browser tab's own view memory: sessionStorage, per-field defaults, write-through, and no
 * fallback when the tab has no storage at all. */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  VIEW_MEMORY_DEFAULTS,
  VIEW_MEMORY_KEY,
  readViewMemory,
  rememberView,
} from '../src/client/seams/view-memory.ts'

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  const writes = []
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      writes.push([key, value])
      map.set(key, value)
    },
    map,
    writes,
    document: () => (map.has(VIEW_MEMORY_KEY) ? JSON.parse(map.get(VIEW_MEMORY_KEY)) : undefined),
  }
}

test('a missing or unreadable tab memory reads as the factory view', () => {
  assert.deepEqual(readViewMemory(null), VIEW_MEMORY_DEFAULTS)

  const empty = memoryStorage()
  assert.deepEqual(readViewMemory(empty), VIEW_MEMORY_DEFAULTS)
  assert.equal(empty.writes.length, 0, 'reading never writes')

  const broken = memoryStorage({ [VIEW_MEMORY_KEY]: '{not json' })
  assert.deepEqual(readViewMemory(broken), VIEW_MEMORY_DEFAULTS)
})

test('every remembered field validates on its own and falls back per field', () => {
  const storage = memoryStorage({
    [VIEW_MEMORY_KEY]: JSON.stringify({
      lastTab: 'nope',
      nodeMode: 'grid',
      overviewMode: 'brief',
      mapLens: 'all',
      otherStates: 'yes',
      closedSparks: true,
      archived: 1,
      configWidth: 1500,
    }),
  })
  assert.deepEqual(readViewMemory(storage), {
    lastTab: VIEW_MEMORY_DEFAULTS.lastTab,
    nodeMode: VIEW_MEMORY_DEFAULTS.nodeMode,
    overviewMode: 'brief',
    mapLens: 'all',
    otherStates: VIEW_MEMORY_DEFAULTS.otherStates,
    closedSparks: true,
    archived: VIEW_MEMORY_DEFAULTS.archived,
    configWidth: 1200,
  })
})

test('a pick updates only its own field and leaves the rest of the tab memory alone', () => {
  const storage = memoryStorage({ [VIEW_MEMORY_KEY]: JSON.stringify({ lastTab: 'nodes', overviewMode: 'brief' }) })
  rememberView('lastTab', 'spark', storage)
  rememberView('archived', true, storage)
  assert.deepEqual(storage.document(), {
    lastTab: 'spark',
    overviewMode: 'brief',
    archived: true,
  })
  assert.equal(storage.writes.length, 2)
})

test('writing the value already in force does not touch storage', () => {
  const storage = memoryStorage({ [VIEW_MEMORY_KEY]: JSON.stringify({ mapLens: 'all' }) })
  rememberView('mapLens', 'all', storage)
  assert.equal(storage.writes.length, 0)
  rememberView('nodeMode', VIEW_MEMORY_DEFAULTS.nodeMode, storage)
  assert.equal(storage.writes.length, 0, 'a missing field landing on its default is no change either')
})

test('a second browser tab is another storage object, and neither sees the other', () => {
  const first = memoryStorage()
  const second = memoryStorage()
  rememberView('lastTab', 'issue', first)
  assert.equal(readViewMemory(first).lastTab, 'issue')
  assert.equal(readViewMemory(second).lastTab, VIEW_MEMORY_DEFAULTS.lastTab)
})

test('storage that throws is no memory at all, not a hidden in-memory fallback', () => {
  const denied = {
    getItem: () => { throw new Error('disabled') },
    setItem: () => { throw new Error('disabled') },
  }
  assert.deepEqual(readViewMemory(denied), VIEW_MEMORY_DEFAULTS)
  rememberView('lastTab', 'nodes', denied)

  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    get: () => { throw new Error('disabled') },
  })
  try {
    assert.deepEqual(readViewMemory(), VIEW_MEMORY_DEFAULTS)
  } finally {
    if (original === undefined) delete globalThis.sessionStorage
    else Object.defineProperty(globalThis, 'sessionStorage', original)
  }
})
