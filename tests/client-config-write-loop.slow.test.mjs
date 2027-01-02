/* Regression tests for `useConfigWriteLoop`'s read-back generation clock:
 * - A fast write's read-back landing before a slower write commits must not release the slower write's lock.
 * - A read started before a write succeeded cannot satisfy it even when resolving later.
 * - `plan.landed()` running synchronously on write success observes the incremented clock.
 *
 *   SW_SLOW=1 node --test tests/client-config-write-loop.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>')
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { useConfigWriteLoop } = await import('../src/client/shared/config-write-loop.ts')

function deferred() {
  let resolve
  const promise = new Promise((res) => { resolve = res })
  return { promise, resolve }
}

const OK_READING = {
  workspaceRoot: '',
  ok: true,
  text: '',
  refusal: null,
  entries: {},
}

async function mountLoop() {
  let latest = null
  const notes = {
    write: () => {},
    readRefused: () => {},
    readLanded: () => {},
  }
  function Harness() {
    latest = useConfigWriteLoop(notes)
    return null
  }
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await React.act(async () => {
    root.render(React.createElement(Harness))
  })
  return {
    get loop() { return latest },
    async unmount() {
      await React.act(async () => { root.unmount() })
      container.remove()
    },
  }
}

test('a faster write read-back landing before a slower write commits cannot unlock the slower write', async () => {
  const mounted = await mountLoop()
  try {
    const prefix = 'project:'
    const writeA = deferred()
    const writeB = deferred()
    const readB = deferred()
    const readA = deferred()

    await React.act(async () => {
      mounted.loop.send(() => writeA.promise, ['project:a'], { prefix })
      mounted.loop.send(() => writeB.promise, ['project:b'], { prefix })
    })
    assert.ok(mounted.loop.pending.has('project:a'))
    assert.ok(mounted.loop.pending.has('project:b'))

    // Write B finishes first and its read-back starts and lands before A commits.
    await React.act(async () => {
      writeB.resolve({ ok: true, text: '' })
      await Promise.resolve()
    })
    await React.act(async () => {
      mounted.loop.read(() => readB.promise, () => {}, prefix)
      readB.resolve(OK_READING)
      await Promise.resolve()
    })
    assert.equal(mounted.loop.pending.has('project:b'), false, 'read B satisfies write B')
    assert.equal(mounted.loop.pending.has('project:a'), true, 'write A is still in flight')

    // Write A now succeeds. B's earlier read-back must not satisfy A's wait, even if another read triggers settle().
    await React.act(async () => {
      writeA.resolve({ ok: true, text: '' })
      await Promise.resolve()
    })
    const otherScopeRead = deferred()
    await React.act(async () => {
      mounted.loop.read(() => otherScopeRead.promise, () => {}, 'line:other')
      otherScopeRead.resolve(OK_READING)
      await Promise.resolve()
    })
    assert.equal(mounted.loop.pending.has('project:a'), true,
      'a read started before write A succeeded must not release write A when settle() runs')

    // Only a read started after A succeeded releases A.
    await React.act(async () => {
      mounted.loop.read(() => readA.promise, () => {}, prefix)
      readA.resolve(OK_READING)
      await Promise.resolve()
    })
    assert.equal(mounted.loop.pending.has('project:a'), false, 'read A releases write A')
  } finally {
    await mounted.unmount()
  }
})

test('a read started before a write succeeded cannot satisfy it even when settling later', async () => {
  const mounted = await mountLoop()
  try {
    const prefix = 'project:'
    const write = deferred()
    const staleRead = deferred()
    const otherScopeRead = deferred()

    await React.act(async () => {
      mounted.loop.send(() => write.promise, ['project:k'], { prefix })
      mounted.loop.read(() => staleRead.promise, () => {}, prefix)
      write.resolve({ ok: true, text: '' })
      await Promise.resolve()
    })
    assert.equal(mounted.loop.pending.has('project:k'), true)

    await React.act(async () => {
      staleRead.resolve(OK_READING)
      await Promise.resolve()
    })
    assert.equal(mounted.loop.pending.has('project:k'), true,
      'stale read started before write succeeded must not release the lock')

    await React.act(async () => {
      mounted.loop.read(() => otherScopeRead.promise, () => {}, 'line:other')
      otherScopeRead.resolve(OK_READING)
      await Promise.resolve()
    })
    assert.equal(mounted.loop.pending.has('project:k'), true)
  } finally {
    await mounted.unmount()
  }
})

test('plan.landed runs after the clock ticks so a synchronous read satisfies the write', async () => {
  const mounted = await mountLoop()
  try {
    const prefix = 'node:n1:'
    const write = deferred()
    const syncRead = deferred()

    await React.act(async () => {
      mounted.loop.send(() => write.promise, ['node:n1:model'], {
        prefix,
        landed: () => {
          mounted.loop.read(() => syncRead.promise, () => {}, prefix)
        },
      })
    })

    await React.act(async () => {
      write.resolve({ ok: true, text: '' })
      await Promise.resolve()
    })
    assert.equal(mounted.loop.pending.has('node:n1:model'), true)

    await React.act(async () => {
      syncRead.resolve(OK_READING)
      await Promise.resolve()
    })
    assert.equal(mounted.loop.pending.has('node:n1:model'), false,
      'read started synchronously inside plan.landed() must satisfy the write')
  } finally {
    await mounted.unmount()
  }
})
