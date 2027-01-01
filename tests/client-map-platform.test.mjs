/* The map card's platform reading: which record a card speaks from (a planned dispatch target for
 * work not started, an actual run platform for everything that has run), what it draws for the
 * viewer's own machine, and when an outside platform takes the external accent.
 *
 *   node --test tests/client-map-platform.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { platformOf } from '../src/client/views/map-platform.ts'

/** The few readings the bucket judgment and the platform choice consume. */
const node = (id, fields = {}) => ({ id, state: 'todo', running: false, ready: true, gate: null, ownedBy: [], heldBy: [], ...fields })

const inputs = (over = {}) => ({
  runHosts: {},
  dispatchTargets: {},
  viewer: 'dsh',
  ...over,
})

test('work not started reads its planned dispatch target; an actual host from an old round never stands in', () => {
  const planned = node('n1', { ownedBy: ['c1'] })
  assert.deepEqual(
    platformOf(planned, inputs({
      dispatchTargets: { n1: { host: 'antigravity', from: 'cycle' } },
      runHosts: { n1: 'codex' },
    })),
    { host: 'antigravity', label: 'Antigravity', kind: 'plan', away: true },
  )
  assert.equal(platformOf(planned, inputs({ runHosts: { n1: 'codex' } })), null,
    'a plan the chain cannot judge stays absent, even when an old round ran somewhere')
})

test('running, gated, shelved and delivered work reads the actual run host; a plan never stands in', () => {
  const running = node('n1', { running: true, ready: false, heldBy: ['c1'] })
  assert.deepEqual(
    platformOf(running, inputs({ runHosts: { n1: 'codex' }, dispatchTargets: { n1: { host: 'antigravity', from: 'cycle' } } })),
    { host: 'codex', label: 'Codex', kind: 'run', away: true },
  )
  assert.equal(platformOf(running, inputs({ dispatchTargets: { n1: { host: 'antigravity', from: 'cycle' } } })), null,
    'a running round whose note names no host guesses neither the plan nor the driving host')

  const gated = node('n1', { gate: { kind: 'manual' }, ready: false, heldBy: ['c1'] })
  assert.deepEqual(
    platformOf(gated, inputs({ runHosts: { n1: 'Antigravity' }, dispatchTargets: { n1: { host: 'codex', from: 'cycle' } } })),
    { host: 'Antigravity', label: 'Antigravity', kind: 'run', away: false },
    'a gate is a wait on a person, not a planned dispatch: its own past run is the fact',
  )
  assert.equal(platformOf(gated, inputs({ dispatchTargets: { n1: { host: 'codex', from: 'cycle' } } })), null)

  const shelved = node('n1', { state: 'shelved', ready: false, gate: { kind: 'shelved' } })
  assert.deepEqual(
    platformOf(shelved, inputs({ runHosts: { n1: 'codex' } })),
    { host: 'codex', label: 'Codex', kind: 'run', away: false },
  )

  const done = node('n1', { state: 'completed', ready: false })
  assert.deepEqual(
    platformOf(done, inputs({ runHosts: { n1: 'antigravity' } })),
    { host: 'antigravity', label: 'Antigravity', kind: 'run', away: false },
    'delivered history keeps the quiet ink even when it ran elsewhere',
  )
})

test('the node layer overrides only a planned target; the viewer\'s own platform is never named', () => {
  const planned = node('n1')
  assert.deepEqual(
    platformOf(planned, inputs({
      nodeHosts: { n1: 'codex' },
      dispatchTargets: { n1: { host: 'antigravity', from: 'cycle' } },
    })),
    { host: 'codex', label: 'Codex', kind: 'plan', away: true },
  )
  const running = node('n1', { running: true, ready: false })
  assert.deepEqual(
    platformOf(running, inputs({ nodeHosts: { n1: 'codex' }, runHosts: { n1: 'antigravity' } })),
    { host: 'antigravity', label: 'Antigravity', kind: 'run', away: true },
    'a node-layer destination cannot rewrite where the current round actually runs',
  )

  for (const host of ['dsh', 'DSH', '  Dsh  ']) {
    assert.equal(platformOf(planned, inputs({ dispatchTargets: { n1: { host, from: 'driving' } } })), null)
    assert.equal(platformOf(running, inputs({ runHosts: { n1: host } })), null)
  }
  assert.deepEqual(
    platformOf(planned, inputs({ viewer: 'antigravity', dispatchTargets: { n1: { host: 'antigravity', from: 'driving' } } })),
    null,
    'the same record names the platform when another host looks at it',
  )
})

test('a node-layer override that was not read yet, or could not be read, keeps the plan unjudged', () => {
  const planned = node('n1')
  const unknown = new Set(['n1'])
  const line = { dispatchTargets: { n1: { host: 'antigravity', from: 'cycle' } } }
  assert.equal(platformOf(planned, inputs({ ...line, nodeHostUnknown: unknown })), null,
    'the line or driving destination is not borrowed while the node layer is unconfirmed')
  assert.deepEqual(
    platformOf(planned, inputs({ ...line, nodeHosts: { n1: 'codex' }, nodeHostUnknown: unknown })),
    { host: 'codex', label: 'Codex', kind: 'plan', away: true },
    'a node-layer override that did answer still stands, even if an older round was unconfirmed',
  )
  assert.deepEqual(platformOf(planned, inputs(line)),
    { host: 'antigravity', label: 'Antigravity', kind: 'plan', away: true },
    'once the node layer is confirmed to state no host, the line destination stands again')
  const running = node('n1', { running: true, ready: false })
  assert.deepEqual(
    platformOf(running, inputs({ runHosts: { n1: 'antigravity' }, nodeHostUnknown: unknown })),
    { host: 'antigravity', label: 'Antigravity', kind: 'run', away: true },
    'history reads the actual run host, never the node-layer plan state',
  )
})

test('an unknown platform keeps its own word and mark; a blank or missing host draws nothing', () => {
  assert.deepEqual(
    platformOf(node('n1'), inputs({ dispatchTargets: { n1: { host: '  Somewhere-Else ', from: 'cycle' } } })),
    { host: 'Somewhere-Else', label: 'Somewhere-Else', kind: 'plan', away: true },
  )
  for (const target of [null, undefined]) {
    assert.equal(platformOf(node('n1'), inputs({ dispatchTargets: { n1: target } })), null)
  }
  assert.equal(platformOf(node('n1'), inputs({ dispatchTargets: { n1: { host: '   ', from: 'cycle' } } })), null)
  assert.equal(platformOf(node('n1', { running: true, ready: false }), inputs({ runHosts: { n1: '  ' } })), null)
})
