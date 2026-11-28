/* The host half's acceptance-review dispatch: the fork chain, the compact step, the fallbacks.
 *
 * The opener runs against the stand-ins the other host tests share (the workspace files port, a
 * session-controller namespace spy, an agents registry, a compaction seam), so the cases here judge
 * the flow, not a deployment: round 1 forks from the route-session anchor, a later round forks from
 * the previous round's session and compacts before the task goes in, the note lands on the node,
 * and every missing piece — the anchor, the fork seam, the launch prompt, the identity — answers as
 * its own refusal or warning instead of wedging the dispatch.
 *
 * The note lands on real disk (a temporary directory per case), because the write is the engine's
 * own fs action; the records and the prompt are read through the port stand-in the other host tests
 * share.
 *
 *   node --test tests/host-review.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openReviewSession, ensureHostCapability, REVIEW_INSERTED_BY } from '../src/host/review.ts'
import { executorOf } from '../src/host/executor.ts'
import { reviewForkPlan } from '../src/model/review.ts'
import { pinHome } from './helpers/env.mjs'
import { fakeContext } from './helpers/host-context.mjs'

/* The note write reads the engine, whose machine layer is pinned away from the real home. */
const pinned = pinHome(['SUPERWORKER_HOME_DIR'], 'superworker-review-home-')
test.after(pinned.restore)

const PROMPT = '/sw-conduct n1 [pipeline]\n'

/** One review node on the ideas.json table. */
const reviewNode = (at) => ({ title: `Review round ${at}`, status: 'completed', mode: 'auto', inserted_by: REVIEW_INSERTED_BY, completed_at: `2026-01-0${at}T00:00:00.000000Z` })

/**
 * A scene: a temp root, the records saying one line (`c1`) with its rounds, the launch prompt, and
 * the two DSH-specific seams as spies. `anchor: null` leaves the route anchor out; `rounds` seeds
 * that many completed rounds, each with its noted session; the flags say which seams the host carries.
 */
function rig({ rounds = 0, anchor = 'session-route', prompt = PROMPT, fork = true, compact = true } = {}) {
  mkdirSync(join(tmpdir(), 'superworker-review-'), { recursive: true })
  const root = mkdtempSync(join(tmpdir(), 'superworker-review-', 'ws-'))
  const subgraph = ['n-work']
  const nodes = { 'n-work': { title: 'the work', status: 'completed', mode: 'auto' } }
  const noted = {}
  for (let at = 1; at <= rounds; at += 1) {
    const id = `n-review-${at}`
    nodes[id] = reviewNode(at)
    subgraph.push(id)
    noted[id] = `session-round-${at}`
  }
  nodes.n1 = reviewNode(rounds + 1)
  nodes.n1.status = 'todo'
  delete nodes.n1.completed_at
  subgraph.push('n1')
  const dict = {
    '.superworker/state.json': JSON.stringify({ cycles: [{ id: 'c1', title: 'cycle c1', holding: [], path: [], nodes: subgraph }] }),
    '.superworker/ideas.json': JSON.stringify({ nodes }),
  }
  if (prompt !== null) dict['.superworker/meta/launch/c1/n1/prompt.txt'] = prompt
  if (anchor !== null) dict['.superworker/meta/routes/c1.json'] = JSON.stringify({ v: 1, session: anchor })
  for (const [id, session] of Object.entries(noted)) {
    dict[`.superworker/meta/sessions/${id}.json`] =
      JSON.stringify({ v: 1, discussion: [], run: [{ session, host: 'dsh', at: null }] })
  }
  const calls = { fork: [], prompt: [], compact: [], maintenance: [] }
  const childAgent = {
    async runMaintenance(task) {
      calls.maintenance.push('run')
      return task(new AbortController().signal)
    },
  }
  const { ctx, warnings } = fakeContext({
    root,
    files: dict,
    sessions: false,
    logger: true,
    // The agents registry is fetched through `get`, the way the opener's own seam asks it.
    services: { agents: { list: () => [], get: (id) => (id === 'session-child' ? childAgent : undefined) } },
  })
  if (fork) {
    ctx.remote = {
      session: {
        async fork(request) {
          calls.fork.push(request)
          return { sessionId: 'session-child' }
        },
        async prompt(request) {
          calls.prompt.push(request)
          return { accepted: true }
        },
      },
    }
  }
  if (compact) {
    ctx.compaction = {
      async compactNow(agent, signal, id) {
        calls.compact.push(id)
        return { shadowedSeqs: [] }
      },
    }
  }
  return { root, dict, ctx, warnings, calls, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

/** The note the opener writes for one node, as it is on disk. */
function noteOnDisk(root, node) {
  return JSON.parse(readFileSync(join(root, '.superworker', 'meta', 'sessions', `${node}.json`), 'utf8'))
}

test('plan: a node without the identity is not a review round', () => {
  const plan = reviewForkPlan({ nodes: ['n1'] }, { n1: { title: 'plain work' } }, 'n1', REVIEW_INSERTED_BY)
  assert.equal(plan, null)
})

test('plan: round 1 forks from the route anchor and carries no compact', () => {
  const plan = reviewForkPlan({ nodes: ['n-work', 'n1'] }, { 'n-work': {}, n1: reviewNode(1) }, 'n1', REVIEW_INSERTED_BY)
  assert.deepEqual(plan, { round: 1, previous: null, compact: false })
})

test('plan: a later round follows the latest completed review and compacts first', () => {
  const cycle = { nodes: ['n-work', 'n-review-1', 'n-review-2', 'n1'] }
  const nodes = { 'n-work': {}, n1: reviewNode(9), 'n-review-1': reviewNode(1), 'n-review-2': reviewNode(2) }
  const plan = reviewForkPlan(cycle, nodes, 'n1', REVIEW_INSERTED_BY)
  assert.deepEqual(plan, { round: 3, previous: 'n-review-2', compact: true })
})

test('plan: a later completion wins the previous slot over subgraph order', () => {
  const cycle = { nodes: ['n-review-2', 'n-review-1', 'n1'] }
  const nodes = { n1: reviewNode(9), 'n-review-1': reviewNode(5), 'n-review-2': reviewNode(2) }
  const plan = reviewForkPlan(cycle, nodes, 'n1', REVIEW_INSERTED_BY)
  assert.equal(plan.previous, 'n-review-1')
})

test('round 1 forks from the route anchor, prompts the task, notes the session', async () => {
  const scene = rig({})
  try {
    const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
    assert.equal(outcome.ok, true)
    assert.equal(outcome.session, 'session-child')
    assert.deepEqual(scene.calls.fork, [{ sessionId: 'session-route' }])
    assert.equal(scene.calls.compact.length, 0)
    assert.equal(scene.calls.prompt.length, 1)
    assert.equal(scene.calls.prompt[0].sessionId, 'session-child')
    // The port moves lines, not bytes: the line arrives without its terminator.
    assert.equal(scene.calls.prompt[0].content[0].text, PROMPT.trim())
    assert.equal(noteOnDisk(scene.root, 'n1').run[0].session, 'session-child')
    assert.deepEqual(scene.warnings, [])
  } finally {
    scene.cleanup()
  }
})

test('a later round forks from the previous round and compacts before the task goes in', async () => {
  const scene = rig({ rounds: 2 })
  try {
    const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
    assert.equal(outcome.ok, true)
    assert.deepEqual(scene.calls.fork, [{ sessionId: 'session-round-2' }])
    assert.deepEqual(scene.calls.compact, ['superworker-review'])
    assert.equal(scene.calls.prompt.length, 1)
    // The compact ran inside the child agent's own maintenance phase.
    assert.deepEqual(scene.calls.maintenance, ['run'])
    assert.deepEqual(scene.warnings, [])
  } finally {
    scene.cleanup()
  }
})

test('a host without a compaction seam forks uncompacted and says so', async () => {
  const scene = rig({ rounds: 1, compact: false })
  try {
    const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
    assert.equal(outcome.ok, true)
    assert.equal(scene.calls.compact.length, 0)
    assert.equal(scene.calls.prompt.length, 1)
    assert.equal(scene.warnings.length, 1)
    assert.match(scene.warnings[0], /compaction seam/)
  } finally {
    scene.cleanup()
  }
})

test('no route anchor: the open refuses naming the missing anchor', async () => {
  const scene = rig({ anchor: null })
  try {
    const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
    assert.equal(outcome.ok, false)
    assert.match(outcome.detail, /anchor/)
    assert.equal(scene.calls.fork.length, 0)
  } finally {
    scene.cleanup()
  }
})

test('a host with no fork seam refuses, before anything is minted', async () => {
  const scene = rig({ fork: false })
  try {
    const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
    assert.equal(outcome.ok, false)
    assert.match(outcome.detail, /no session fork/)
    assert.equal(scene.calls.prompt.length, 0)
  } finally {
    scene.cleanup()
  }
})

test('a node without the review identity is not this opener\'s cell', async () => {
  const scene = rig({})
  scene.dict['.superworker/ideas.json'] = JSON.stringify({ nodes: { n1: { title: 'plain', status: 'todo', mode: 'auto' } } })
  try {
    const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
    assert.equal(outcome.ok, false)
    assert.match(outcome.detail, /identity/)
    assert.equal(scene.calls.fork.length, 0)
  } finally {
    scene.cleanup()
  }
})

test('a cell with no launch prompt refuses as prompt-missing, with no task sent', async () => {
  const scene = rig({ prompt: null })
  try {
    const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
    assert.equal(outcome.ok, false)
    assert.equal(outcome.code, 'prompt-missing')
    assert.equal(scene.calls.prompt.length, 0)
  } finally {
    scene.cleanup()
  }
})

test('a note that cannot be written does not unsend the round: one warning, and the open still answers ok', async () => {
  const scene = rig({})
  /* The note's own file taken by a directory: the engine's write refuses. The round was really
   * dispatched — forked, prompted — so the open answers ok and one warn line says the breadcrumb
   * is missing, instead of the failure escaping as a rejection past the outcome contract (which
   * would skip the caller's warning and the fallback open, and leave the cell re-forkable). */
  mkdirSync(join(scene.root, '.superworker', 'meta', 'sessions', 'n1.json'), { recursive: true })
  try {
    const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
    assert.equal(outcome.ok, true)
    assert.equal(outcome.session, 'session-child')
    assert.equal(scene.calls.fork.length, 1)
    assert.equal(scene.calls.prompt.length, 1)
    assert.equal(scene.warnings.length, 1)
    assert.match(scene.warnings[0], /session note/)
  } finally {
    scene.cleanup()
  }
})

test('the dispatch seam falls back to the ordinary open when the fork refuses, and says why', async () => {
  const scene = rig({ fork: false })
  const created = []
  scene.ctx.get = (name) => (name === 'agents'
    ? { async create(options) { created.push(options); return { agent: { id: options.sessionId, followup() {} }, dispose: async () => {} } } }
    : undefined)
  const warned = []
  scene.ctx.logger = { warn: (line) => { warned.push(line) } }
  const executor = executorOf(scene.ctx, 'session-self', scene.root)
  const receipt = await executor.dispatch({ cycle: 'c1', node: 'n1', role: 'execute', inserted_by: REVIEW_INSERTED_BY, prompt: PROMPT })
  assert.ok(warned.some((line) => line.includes('review fork refused')), 'the fork refusal is logged as a warning')
  assert.equal(receipt.host, 'dsh')
  // The ordinary open took the cell: one fresh session, one create, not a fork.
  assert.equal(created.length, 1)
  assert.notEqual(created[0].sessionId, 'session-child')
  scene.cleanup()
})

test('the capability file states what this host can do, and a second pass rewrites nothing', async () => {
  mkdirSync(join(tmpdir(), 'superworker-review-'), { recursive: true })
  const root = mkdtempSync(join(tmpdir(), 'superworker-review-', 'cap-'))
  try {
    const { ctx } = fakeContext({ root, files: {}, sessions: false })
    ctx.remote = { session: { async fork() {}, async prompt() {} } }
    ctx.compaction = { async compactNow() {} }
    await ensureHostCapability(ctx, root)
    const path = join(root, '.superworker', 'meta', 'host.json')
    const first = readFileSync(path, 'utf8')
    assert.deepEqual(JSON.parse(first), { v: 1, host: 'dsh', fork: true, compact: true })
    await ensureHostCapability(ctx, root)
    assert.equal(readFileSync(path, 'utf8'), first)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a host without fork or compaction writes the honest capability file', async () => {
  mkdirSync(join(tmpdir(), 'superworker-review-'), { recursive: true })
  const root = mkdtempSync(join(tmpdir(), 'superworker-review-', 'cap-'))
  try {
    const { ctx } = fakeContext({ root, files: {}, sessions: false })
    await ensureHostCapability(ctx, root)
    const held = JSON.parse(readFileSync(join(root, '.superworker', 'meta', 'host.json'), 'utf8'))
    assert.equal(held.fork, false)
    assert.equal(held.compact, false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
