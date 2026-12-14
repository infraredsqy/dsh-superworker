/* The harness adapter contract and its DSH implementation: the five verbs and the one that
 * carries a real road today.
 *
 * The contract module is judged at its own source: it imports nothing of any harness — the only
 * import line it holds names the engine package — so a second harness can implement the same
 * interface without the contract learning its types. The DSH adapter is judged at its behavior:
 * its verb set is exactly the contract's five, `open` is the DSH session-open path (the plan
 * prompt verbatim as the first instruction, the note on disk, the drill receipt, the refusal
 * thrown in the engine seam's own `code: detail` shape), the four session verbs ride the host's
 * own in-process seams — a session the registry does not hold is refused or read as gone, never
 * fabricated — and the engine seams hand the adapter out — the opener's `executorOf` dispatches
 * through the same DSH road.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dshAdapterOf } from '../src/host/dsh-adapter.ts'
import { executorOf } from '../src/host/executor.ts'
import { fakeAgents } from './helpers/agents-registry.mjs'
import { pinHome } from './helpers/env.mjs'
import { fakeContext } from './helpers/host-context.mjs'

/* Opening a session also reads the workspace's skill catalog back (the opener's diagnostic), and
 * that read consults the machine's home layer: pinned to a temp home here, never the machine's own. */
const pinned = pinHome(undefined, 'superworker-harness-adapter-home-')
test.after(pinned.restore)

/** The contract module's own text, for the boundary cases that judge what it imports and names. */
const contractSource = readFileSync(
  fileURLToPath(new URL('../src/host/harness-adapter.ts', import.meta.url)),
  'utf8',
)

/** One cell's plan line, the way the dispatch preparation writes it. */
const PROMPT_LINE = '/sw-conduct n1 [pipeline]'
const PROMPT = `${PROMPT_LINE}\n`

/** The dict key the port reads the prompt from. */
const promptPath = (cycle, node) => `.superworker/meta/launch/${cycle}/${node}/prompt.txt`

/**
 * One workspace on a stand-in host: a real temp root for the note, the plan prompt in the port's
 * dict, and an agents registry that records every create — the same shape the opener's cases run on.
 */
function rig({ node = 'n1', cycle = 'c1', prompt = PROMPT } = {}) {
  mkdirSync(join(tmpdir(), 'superworker-harness-adapter-'), { recursive: true })
  const root = mkdtempSync(join(tmpdir(), 'superworker-harness-adapter-', 'ws-'))
  const dict = {}
  if (prompt !== null) dict[promptPath(cycle, node)] = prompt
  const agents = fakeAgents()
  const { ctx } = fakeContext({
    files: dict,
    sessions: false,
    bus: true,
    services: { sessions: {}, agents: agents.registry },
  })
  return { root, cycle, node, agents, ctx }
}

test('The contract imports nothing of any harness: its only import names the engine package', () => {
  const imports = contractSource.split('\n').filter((line) => line.startsWith('import'))
  assert.ok(imports.length > 0, 'the contract holds its boundary in its imports')
  for (const line of imports) {
    assert.ok(!line.includes('@deepseek-ai'), `no harness package in the contract's imports: ${line}`)
    assert.ok(!line.includes(`'.`), `no host module in the contract's imports: ${line}`)
    assert.ok(line.includes('superworker-core'), `the one import is the engine's: ${line}`)
  }
  assert.equal(contractSource.includes('SessionId'), false, 'the contract does not name a harness session type')
})

test('The contract names exactly the five verbs', () => {
  for (const verb of ['open', 'wake', 'status', 'stop', 'usage']) {
    assert.ok(contractSource.includes(` ${verb}(`), `the contract names the ${verb} verb`)
  }
})

test('The DSH adapter carries exactly the contract\'s five verbs', () => {
  const { ctx } = fakeContext({})
  const adapter = dshAdapterOf(ctx, 's1', 'C:\\ws')
  assert.deepEqual(Object.keys(adapter).sort(), ['open', 'status', 'stop', 'usage', 'wake'])
})

test('open is the DSH open: the plan prompt goes in verbatim, the note lands, the receipt names the session', async () => {
  const rigging = rig()
  try {
    const adapter = dshAdapterOf(rigging.ctx, 's1', rigging.root)
    const receipt = await adapter.open({ cycle: rigging.cycle, node: rigging.node, prompt: PROMPT })
    assert.equal(receipt.host, 'dsh')
    assert.equal(receipt.sessionId, rigging.agents.created[0].options.sessionId)
    const said = rigging.agents.created[0].followups[0]
    assert.equal(said.content[0].text, PROMPT_LINE, 'the first instruction is the plan line, not one character changed')
    assert.ok(
      existsSync(join(rigging.root, '.superworker', 'meta', 'sessions', `${rigging.node}.json`)),
      'the note is on disk before the answer',
    )
  } finally {
    rmSync(rigging.root, { recursive: true, force: true })
  }
})

test('The drill rides the same verb: a dryRun answers the drill receipt and opens nothing', async () => {
  const rigging = rig()
  try {
    const adapter = dshAdapterOf(rigging.ctx, 's1', rigging.root)
    const receipt = await adapter.open({ cycle: rigging.cycle, node: rigging.node, prompt: PROMPT, dryRun: true })
    assert.deepEqual(receipt, { host: 'drill' })
    assert.equal(rigging.agents.created.length, 0, 'the drill finds no session-opening call at all')
    assert.ok(
      !existsSync(join(rigging.root, '.superworker', 'meta', 'sessions', `${rigging.node}.json`)),
      'the drill writes no note either',
    )
  } finally {
    rmSync(rigging.root, { recursive: true, force: true })
  }
})

test('An open refusal travels thrown, in the engine seam\'s own code-first shape', async () => {
  const rigging = rig({ prompt: null })
  try {
    const adapter = dshAdapterOf(rigging.ctx, 's1', rigging.root)
    await assert.rejects(
      adapter.open({ cycle: rigging.cycle, node: rigging.node, prompt: PROMPT }),
      (error) => {
        assert.equal(error.message, 'prompt-missing: c1/n1')
        return true
      },
    )
    assert.equal(rigging.agents.created.length, 0, 'a refused open builds nothing')
  } finally {
    rmSync(rigging.root, { recursive: true, force: true })
  }
})

test('The four session verbs ride the host\'s own seams, and a session the host does not hold is never fabricated', async () => {
  const rigging = rig()
  try {
    const adapter = dshAdapterOf(rigging.ctx, 's1', rigging.root)
    /* No agents registry on this host: wake and stop refuse naming the piece, status cannot say
     * (unknown is never read as gone), and the unnamed usage is not carried at all. */
    const bare = dshAdapterOf(fakeContext({}).ctx, 's1', rigging.root)
    assert.deepEqual(await bare.wake({ sessionId: 'session-x' }, 'carry on'), {
      ok: false,
      code: 'verb-refused',
      detail: 'this host exposes no agent registry',
    })
    assert.deepEqual(await bare.status({ sessionId: 'session-x' }), {
      ok: true,
      reading: { session: 'session-x', state: 'unknown' },
    })
    assert.equal((await bare.stop({ sessionId: 'session-x' })).ok, false)
    assert.equal((await bare.usage()).ok, false, 'the unnamed usage is not carried — the journal is one session\'s')

    /* With a registry: a session it does not hold is refused by wake and stop, read gone by
     * status — the registry, not a guess, is the authority on what is live here. */
    assert.equal((await adapter.wake({ sessionId: 'session-x' }, 'carry on')).ok, false)
    assert.deepEqual(await adapter.status({ sessionId: 'session-x' }), {
      ok: true,
      reading: { session: 'session-x', state: 'gone' },
    })
    assert.equal((await adapter.stop({ sessionId: 'session-x' })).ok, false)
    assert.equal(rigging.agents.created.length, 0, 'none of these verbs opened anything either')
  } finally {
    rmSync(rigging.root, { recursive: true, force: true })
  }
})

test('The engine seams hang on the adapter: executorOf dispatches through the same DSH road', async () => {
  const rigging = rig()
  try {
    const executor = executorOf(rigging.ctx, 's1', rigging.root)
    const receipt = await executor.dispatch({ cycle: rigging.cycle, node: rigging.node, prompt: PROMPT })
    assert.equal(receipt.host, 'dsh')
    assert.equal(receipt.sessionId, rigging.agents.created[0].options.sessionId)
    assert.equal(rigging.agents.created[0].followups[0].content[0].text, PROMPT_LINE)
    assert.ok(
      existsSync(join(rigging.root, '.superworker', 'meta', 'sessions', `${rigging.node}.json`)),
      'the note lands through the seam the same way',
    )
  } finally {
    rmSync(rigging.root, { recursive: true, force: true })
  }
})
