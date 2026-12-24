/* The host half's acceptance-review dispatch: the fork chain, the compact step, the fallbacks.
 *
 * The opener runs against the stand-ins the other host tests share (the workspace files port, the
 * host's session controller asked by name, an agents registry, the compaction seam), so the cases
 * here judge the flow, not a deployment: round 1 forks from the route-session anchor, a later round
 * forks from the previous round's session and compacts before the task goes in, the note lands on
 * the node, and every missing piece — the anchor, the controller, the launch prompt, the identity —
 * answers as its own refusal or warning instead of wedging the dispatch.
 *
 * The one refusal that cannot fall back to the ordinary open is the one that leaves the forked
 * child behind: the child is named in the answer and in a warning line, and no second session is
 * opened on the cell.
 *
 * The stand-ins carry the real host's contract, not a convenient fiction: the services are reached
 * only through `get` (a property read of an un-injected name is refused, the way a real Cordis
 * context refuses it), `prompt` names its AbortSignal a required argument, and the compact entry
 * runs as the child agent's own maintenance task — so a caller that wraps it in a second one meets
 * the same `busy` the real engine answers.
 *
 * The note lands on real disk (a temporary directory per case), because the write is the engine's
 * own fs action; the records and the prompt are read through the port stand-in the other host tests
 * share.
 *
 *   node --test tests/host-review.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openReviewSession, ensureHostCapability, reviewForkPlan, REVIEW_INSERTED_BY } from '../src/host/review.ts'
import { executorOf } from '../src/host/executor.ts'
import { PLAN_PROMPT, noteOnDisk } from './helpers/record-layout.mjs'
import { pinHome } from './helpers/env.mjs'
import { fakeContext } from './helpers/host-context.mjs'
import { tempRoot } from './helpers/stage.mjs'

/* The note write reads the engine, whose machine layer is pinned away from the real home. */
const pinned = pinHome(['SUPERWORKER_HOME_DIR'], 'superworker-review-home-')
test.after(pinned.restore)

const PROMPT = PLAN_PROMPT

/** One review node on the ideas.json table. */
const reviewNode = (at) => ({ title: `Review round ${at}`, status: 'completed', mode: 'auto', inserted_by: REVIEW_INSERTED_BY, completed_at: `2026-01-0${at}T00:00:00.000000Z` })

/**
 * A scene: a temp root, the records saying one line (`c1`) with its rounds, the launch prompt, and
 * the host seams as spies. `anchor: null` leaves the route anchor out; `rounds` seeds that many
 * completed rounds, each with its noted session; the flags say which seams the host carries, and
 * `model` says whether the forked child answers the model-selection face.
 */
function rig({ rounds = 0, anchor = 'session-route', prompt = PROMPT, fork = true, compact = true, model = true, promptRefuses = false } = {}) {
  const root = tempRoot('superworker-review-ws-')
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
  const calls = { fork: [], prompt: [], signals: [], compact: [], selection: [] }
  const childAgent = {
    /* The real agent's maintenance phase is exclusive: a second maintenance ask while one owns the
     * agent is the `busy` refusal the real engine spells. The compact entry below runs inside this
     * phase, the way the real `compactNow` does — so an opener that wraps the entry in one more
     * maintenance task meets this refusal, and the round would fork uncompacted. */
    inMaintenance: false,
    async runMaintenance(task) {
      if (this.inMaintenance) throw new Error('manual compaction requires an idle agent with no waking queued work')
      this.inMaintenance = true
      try {
        return await task(new AbortController().signal)
      } finally {
        this.inMaintenance = false
      }
    },
    /* The durable model-selection face a live agent answers, when the host carries one. */
    ...(model ? { model: { select(selection) { calls.selection.push(selection) } } } : {}),
  }
  const sessionController = {
    async fork(request) {
      calls.fork.push(request)
      return { sessionId: 'session-child' }
    },
    /* The real contract names the AbortSignal a required argument: a caller without one is a
     * caller the real host refuses, and the fixture refuses the same way instead of papering over
     * the missing argument. */
    async prompt(request, signal) {
      if (!(signal instanceof AbortSignal)) throw new TypeError('prompt: the required AbortSignal is missing')
      calls.prompt.push(request)
      calls.signals.push(signal)
      if (promptRefuses) throw new Error('the round task was refused (the queue is closed)')
      return { accepted: true }
    },
  }
  const compaction = {
    /* The real compact entry claims the agent's own maintenance phase itself — no caller wraps it. */
    async compactNow(agent, signal, id) {
      return agent.runMaintenance(async () => {
        calls.compact.push(id)
        return { shadowedSeqs: [] }
      })
    },
  }
  const { ctx, warnings } = fakeContext({
    root,
    files: dict,
    sessions: false,
    logger: true,
    // The services are fetched through `get`, the way the opener's own seams ask them.
    services: {
      agents: { list: () => [], get: (id) => (id === 'session-child' ? childAgent : undefined) },
      ...(fork ? { sessionController } : {}),
      ...(compact ? { compaction } : {}),
    },
  })
  /* A real Cordis context refuses a property read for a name no service declares on it (`cannot get
   * property … without inject`). The stand-in refuses the same names the same way, so a caller that
   * reads a property instead of asking `get` fails here loudly, the way the real host fails. */
  for (const name of ['remote', 'sessionController', 'compaction']) {
    Object.defineProperty(ctx, name, {
      get() {
        throw new Error(`cannot get property "${name}" without inject`)
      },
    })
  }
  return { root, dict, ctx, warnings, calls }
}

test('plan: a node without the identity is not a review round', async () => {
  const plan = await reviewForkPlan({ nodes: ['n1'] }, { n1: { title: 'plain work' } }, 'n1', REVIEW_INSERTED_BY)
  assert.equal(plan, null)
})

test('plan: round 1 forks from the route anchor and carries no compact', async () => {
  const plan = await reviewForkPlan({ nodes: ['n-work', 'n1'] }, { 'n-work': {}, n1: reviewNode(1) }, 'n1', REVIEW_INSERTED_BY)
  assert.deepEqual(plan, { round: 1, previous: null, compact: false })
})

test('plan: a later round follows the latest completed review and compacts first', async () => {
  const cycle = { nodes: ['n-work', 'n-review-1', 'n-review-2', 'n1'] }
  const nodes = { 'n-work': {}, n1: reviewNode(9), 'n-review-1': reviewNode(1), 'n-review-2': reviewNode(2) }
  const plan = await reviewForkPlan(cycle, nodes, 'n1', REVIEW_INSERTED_BY)
  assert.deepEqual(plan, { round: 3, previous: 'n-review-2', compact: true })
})

test('plan: a later completion wins the previous slot over subgraph order', async () => {
  const cycle = { nodes: ['n-review-2', 'n-review-1', 'n1'] }
  const nodes = { n1: reviewNode(9), 'n-review-1': reviewNode(5), 'n-review-2': reviewNode(2) }
  const plan = await reviewForkPlan(cycle, nodes, 'n1', REVIEW_INSERTED_BY)
  assert.equal(plan.previous, 'n-review-1')
})

test('round 1 forks from the route anchor, prompts the task with the signal, notes the session', async () => {
  const scene = rig({})
  const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
  assert.equal(outcome.ok, true)
  assert.equal(outcome.session, 'session-child')
  assert.deepEqual(scene.calls.fork, [{ sessionId: 'session-route' }])
  assert.equal(scene.calls.compact.length, 0)
  assert.equal(scene.calls.prompt.length, 1)
  assert.equal(scene.calls.prompt[0].sessionId, 'session-child')
  /* The contract's required argument went in: the prompt was admitted against a real signal. */
  assert.ok(scene.calls.signals[0] instanceof AbortSignal)
  // The port moves lines, not bytes: the line arrives without its terminator.
  assert.equal(scene.calls.prompt[0].content[0].text, PROMPT.trim())
  assert.equal(noteOnDisk(scene.root, 'n1').run[0].session, 'session-child')
  assert.deepEqual(scene.warnings, [])
})

test('a later round forks from the previous round and compacts before the task goes in', async () => {
  const scene = rig({ rounds: 2 })
  const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
  assert.equal(outcome.ok, true)
  assert.deepEqual(scene.calls.fork, [{ sessionId: 'session-round-2' }])
  /* The compact entry ran for real — inside the child's own maintenance phase, unwrapped: a
   * second wrap would have met the busy refusal and left `calls.compact` empty with a warning. */
  assert.deepEqual(scene.calls.compact, ['superworker-review'])
  assert.equal(scene.calls.prompt.length, 1)
  assert.deepEqual(scene.warnings, [])
})

test('the fork anchor is the note\'s newest run entry: a reopened round\'s stopped first session does not win', async () => {
  const scene = rig({ rounds: 2 })
  /* The previous round's node was reopened since its first session stopped: its note now carries
   * that stopped session ahead of the live one — the engine's note is appended in dispatch order,
   * oldest first, and carries the earlier entries forward. The first entry is exactly the anchor a
   * first-wins reading would take, and the fork would inherit from a session that is long gone. */
  scene.dict['.superworker/meta/sessions/n-review-2.json'] = JSON.stringify({
    v: 1,
    discussion: [],
    run: [
      { session: 'session-stale', host: 'dsh', at: '2026-01-01T00:00:00Z' },
      { session: 'session-round-2', host: 'dsh', at: '2026-01-02T00:00:00Z' },
    ],
  })
  const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
  assert.equal(outcome.ok, true)
  assert.deepEqual(
    scene.calls.fork,
    [{ sessionId: 'session-round-2' }],
    'the fork followed the note\'s last run entry — the session this node runs in now',
  )
})

test('the pipeline model route lands on the forked child before the task goes in', async () => {
  const scene = rig({ rounds: 1 })
  const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1', { model: 'deepseek/deepseek-chat' })
  assert.equal(outcome.ok, true)
  assert.deepEqual(scene.calls.selection, [{ provider: 'deepseek', model: 'deepseek-chat' }])
  assert.deepEqual(scene.calls.compact, ['superworker-review'])
  assert.equal(scene.calls.prompt.length, 1)
  assert.deepEqual(scene.warnings, [])
})

test('the dispatch\'s effort rides the durable selection beside its route', async () => {
  const scene = rig({ rounds: 1 })
  const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1', { model: 'deepseek/deepseek-chat', effort: 'high' })
  assert.equal(outcome.ok, true)
  assert.deepEqual(
    scene.calls.selection,
    [{ provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' }],
    'the effort is bound to the route it came with, on the child\'s durable selection',
  )
  assert.deepEqual(scene.warnings, [])
})

test('a route named without an effort selects atomically: the selection states none, so the new model\'s default speaks', async () => {
  const scene = rig({ rounds: 1 })
  const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1', { model: 'deepseek/deepseek-chat', effort: '   ' })
  assert.equal(outcome.ok, true)
  assert.deepEqual(
    scene.calls.selection,
    [{ provider: 'deepseek', model: 'deepseek-chat' }],
    'no effort stated on the selection: the child resets to the model\'s own default instead of inheriting any old effort',
  )
  assert.deepEqual(scene.warnings, [])
})

test('a bare model word names no complete selection: the child keeps the inherited route, one line says so', async () => {
  const scene = rig({})
  const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1', { model: 'big-model' })
  assert.equal(outcome.ok, true)
  assert.deepEqual(scene.calls.selection, [])
  assert.equal(scene.calls.prompt.length, 1)
  assert.equal(scene.warnings.length, 1)
  assert.match(scene.warnings[0], /keeps the route it inherited/)
})

test('a host without a compaction seam forks uncompacted and says so', async () => {
  const scene = rig({ rounds: 1, compact: false })
  const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
  assert.equal(outcome.ok, true)
  assert.equal(scene.calls.compact.length, 0)
  assert.equal(scene.calls.prompt.length, 1)
  assert.equal(scene.warnings.length, 1)
  assert.match(scene.warnings[0], /compaction seam/)
})

test('no route anchor: the open refuses naming the missing anchor', async () => {
  const scene = rig({ anchor: null })
  const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
  assert.equal(outcome.ok, false)
  assert.match(outcome.detail, /anchor/)
  assert.equal(scene.calls.fork.length, 0)
})

test('a host with no session controller refuses, before anything is minted', async () => {
  const scene = rig({ fork: false })
  const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
  assert.equal(outcome.ok, false)
  assert.match(outcome.detail, /no session fork/)
  assert.equal(scene.calls.prompt.length, 0)
})

test('a node without the review identity is not this opener\'s cell', async () => {
  const scene = rig({})
  scene.dict['.superworker/ideas.json'] = JSON.stringify({ nodes: { n1: { title: 'plain', status: 'todo', mode: 'auto' } } })
  const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
  assert.equal(outcome.ok, false)
  assert.match(outcome.detail, /identity/)
  assert.equal(scene.calls.fork.length, 0)
})

test('a cycles table with one ill-shaped row is a refusal naming the file, not a silent round 1', async () => {
  const scene = rig({ rounds: 1 })
  /* The table is judged whole: one row that is not an object sinks it. Planning from the blank table
   * would answer round 1 (fork from the routing anchor, no compact) and lose the chain that exists. */
  scene.dict['.superworker/state.json'] = JSON.stringify({ cycles: [{ id: 'c1', nodes: ['n-work', 'n-review-1', 'n1'] }, 'not-a-row'] })
  const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'open-failed')
  assert.match(outcome.detail, /state\.json/)
  assert.equal(scene.calls.fork.length, 0)
  assert.equal(scene.calls.prompt.length, 0)
})

test('a readable cycles table that does not name this line is a refusal naming the cycle, not a silent round 1', async () => {
  const scene = rig({ rounds: 1 })
  /* The table is readable and holds another line: this line was deleted elsewhere, or the node was
   * reached through a record this tree no longer keeps. Planning from its absence answered round 1 —
   * fork from a routing anchor that went with the line, no compact — which is the same silent
   * degradation a lost fork chain gives, so the refusal names the cycle instead. */
  scene.dict['.superworker/state.json'] = JSON.stringify({ cycles: [{ id: 'c-other', nodes: ['n-work', 'n1'] }] })
  const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'open-failed')
  assert.match(outcome.detail, /c1/)
  assert.equal(scene.calls.fork.length, 0)
  assert.equal(scene.calls.prompt.length, 0)
})

test('a cell with no launch prompt refuses as prompt-missing, and forks nothing', async () => {
  const scene = rig({ prompt: null })
  const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'prompt-missing')
  assert.equal(scene.calls.fork.length, 0)
  assert.equal(scene.calls.prompt.length, 0)
})

test('a refused round task names the forked child in the refusal — the fork cannot be taken back', async () => {
  const scene = rig({ promptRefuses: true })
  const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
  /* The fork succeeded, the task did not go in: the refusal carries the child, because the
   * session it names stays on this cell — the host answers no dispose that could un-fork it. */
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'open-failed')
  assert.equal(outcome.child, 'session-child')
  assert.match(outcome.detail, /refused by session-child/)
  assert.equal(scene.calls.fork.length, 1)
  assert.equal(scene.calls.prompt.length, 1)
  /* The child holds no task and the note is never written: the session of record stays open. */
  assert.throws(() => noteOnDisk(scene.root, 'n1'))
})

test('a note that cannot be written does not unsend the round: one warning, and the open still answers ok', async () => {
  const scene = rig({})
  /* The note's own file taken by a directory: the engine's write refuses. The round was really
   * dispatched — forked, prompted — so the open answers ok and one warn line says the breadcrumb
   * is missing, instead of the failure escaping as a rejection past the outcome contract (which
   * would skip the caller's warning and the fallback open, and leave the cell re-forkable). */
  mkdirSync(join(scene.root, '.superworker', 'meta', 'sessions', 'n1.json'), { recursive: true })
  const outcome = await openReviewSession(scene.ctx, 'session-self', scene.root, 'c1', 'n1')
  assert.equal(outcome.ok, true)
  assert.equal(outcome.session, 'session-child')
  assert.equal(scene.calls.fork.length, 1)
  assert.equal(scene.calls.prompt.length, 1)
  assert.equal(scene.warnings.length, 1)
  assert.match(scene.warnings[0], /session note/)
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
})

test('a refused round task does not fall back to the ordinary open: the orphaned child stands alone', async () => {
  const scene = rig({ promptRefuses: true })
  const created = []
  /* The agents registry gains a create spy on top of the rig's own (the child-agent lookup stays),
   * so the case can prove the ordinary open never ran. */
  const baseGet = scene.ctx.get
  scene.ctx.get = (name) => {
    if (name === 'agents') {
      return {
        ...baseGet('agents'),
        async create(options) {
          created.push(options)
          return { agent: { id: options.sessionId, followup() {} }, dispose: async () => {} }
        },
      }
    }
    return baseGet(name)
  }
  const executor = executorOf(scene.ctx, 'session-self', scene.root)
  await assert.rejects(
    () => executor.dispatch({ cycle: 'c1', node: 'n1', role: 'execute', inserted_by: REVIEW_INSERTED_BY, prompt: PROMPT }),
    /session-child/,
    'the dispatch refuses naming the forked child, instead of opening a second session',
  )
  /* The fork ran once; the ordinary open never did: one orphaned child on the cell, not two. */
  assert.deepEqual(scene.calls.fork, [{ sessionId: 'session-route' }])
  assert.equal(created.length, 0)
  assert.ok(scene.warnings.some((line) => line.includes('orphaned') && line.includes('session-child')), 'a warning names the orphaned child')
})

test('the capability file states what this host can do, and a second pass rewrites nothing', async () => {
  const root = tempRoot('superworker-review-cap-')
  const { ctx } = fakeContext({
    root,
    files: {},
    sessions: false,
    services: {
      sessionController: { async fork() {}, async prompt() {} },
      compaction: { async compactNow() {} },
    },
  })
  await ensureHostCapability(ctx, root)
  const path = join(root, '.superworker', 'meta', 'host.json')
  const first = readFileSync(path, 'utf8')
  assert.deepEqual(JSON.parse(first), { v: 1, host: 'dsh', fork: true, compact: true })
  await ensureHostCapability(ctx, root)
  assert.equal(readFileSync(path, 'utf8'), first)
})

test('a host without fork or compaction writes the honest capability file', async () => {
  const root = tempRoot('superworker-review-cap-')
  const { ctx } = fakeContext({ root, files: {}, sessions: false })
  await ensureHostCapability(ctx, root)
  const held = JSON.parse(readFileSync(join(root, '.superworker', 'meta', 'host.json'), 'utf8'))
  assert.equal(held.fork, false)
  assert.equal(held.compact, false)
})
