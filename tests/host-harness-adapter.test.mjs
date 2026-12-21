/* The harness adapter contract and its DSH implementation: the open verb and the road that
 * carries it.
 *
 * The contract module is judged at its parsed face: the tree the compiler sees, not the text — a
 * comment or a line wrap can neither trip nor carry the boundary assertions. It imports nothing of
 * any harness — the only import it holds names the engine package, and the named readings are the
 * engine's own — so a second harness can implement the same interface without the contract learning
 * its types. The DSH adapter is judged at its behavior: its verb set is exactly the contract's,
 * `open` is the DSH session-open path (the plan prompt verbatim as the first instruction, the note
 * on disk, the drill receipt, the refusal thrown in the engine seam's own `code: detail` shape),
 * and the engine seams hand the adapter out — the opener's `executorOf` dispatches through the
 * same DSH road.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { dshAdapterOf } from '../src/host/dsh-adapter.ts'
import { executorOf } from '../src/host/executor.ts'
import { fakeAgents } from './helpers/agents-registry.mjs'
import { PLAN_PROMPT, PLAN_PROMPT_LINE, promptPath } from './helpers/record-layout.mjs'
import { pinHome } from './helpers/env.mjs'
import { fakeContext } from './helpers/host-context.mjs'
import { tempRoot } from './helpers/stage.mjs'

/* Opening a session also reads the workspace's skill catalog back (the opener's diagnostic), and
 * that read consults the machine's home layer: pinned to a temp home here, never the machine's own. */
const pinned = pinHome(undefined, 'superworker-harness-adapter-home-')
test.after(pinned.restore)

/** The contract module's parsed face, for the boundary cases that judge what it imports and names. */
const contractAst = ts.createSourceFile(
  'harness-adapter.ts',
  readFileSync(fileURLToPath(new URL('../src/host/harness-adapter.ts', import.meta.url)), 'utf8'),
  ts.ScriptTarget.Latest,
  true,
)

/** One cell's plan line, the way the dispatch preparation writes it. */
const PROMPT_LINE = PLAN_PROMPT_LINE
const PROMPT = PLAN_PROMPT

/**
 * One workspace on a stand-in host: a real temp root for the note, the plan prompt in the port's
 * dict, and an agents registry that records every create — the same shape the opener's cases run on.
 */
function rig({ node = 'n1', cycle = 'c1', prompt = PROMPT } = {}) {
  const root = tempRoot('superworker-harness-adapter-ws-')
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

test('The contract imports nothing of any harness: its compiled face names the engine alone', () => {
  const imports = contractAst.statements.filter((statement) => ts.isImportDeclaration(statement))
  assert.ok(imports.length > 0, 'the contract holds its boundary in its imports')
  for (const statement of imports) {
    assert.equal(
      statement.moduleSpecifier.text,
      'superworker-core',
      `the one import is the engine's, not ${statement.moduleSpecifier.text}`,
    )
  }
  /* The named readings are the engine's own dispatch request and session receipt: a harness session
   * type cannot ride a name the contract never takes in. */
  const names = imports.flatMap((statement) => statement.importClause?.namedBindings?.elements.map((element) => element.name.text) ?? [])
  assert.deepEqual(
    [...new Set(names)].sort(),
    ['DispatchRequest', 'OpenedSession'],
    'the contract names the engine\'s two readings and nothing of any harness',
  )
})

test('The contract names the open verb: the adapter type\'s member face carries it', () => {
  const adapter = contractAst.statements.find((statement) => ts.isInterfaceDeclaration(statement) && statement.name.text === 'HarnessAdapter')
  assert.ok(adapter !== undefined, 'the contract\'s face is the HarnessAdapter type')
  assert.deepEqual(
    adapter.members
      .filter((member) => ts.isMethodSignature(member) || ts.isPropertySignature(member))
      .map((member) => member.name?.text),
    ['open'],
    'the contract names the one verb, on the type every harness implements',
  )
})

test('The DSH adapter carries the contract\'s open verb', () => {
  const { ctx } = fakeContext({})
  const adapter = dshAdapterOf(ctx, 's1', 'C:\\ws')
  assert.deepEqual(Object.keys(adapter).sort(), ['open'])
})

test('open is the DSH open: the plan prompt goes in verbatim, the note lands, the receipt names the session', async () => {
  const rigging = rig()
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
})

test('The drill rides the same verb: a dryRun answers the drill receipt and opens nothing', async () => {
  const rigging = rig()
  const adapter = dshAdapterOf(rigging.ctx, 's1', rigging.root)
  const receipt = await adapter.open({ cycle: rigging.cycle, node: rigging.node, prompt: PROMPT, dryRun: true })
  assert.deepEqual(receipt, { host: 'drill' })
  assert.equal(rigging.agents.created.length, 0, 'the drill finds no session-opening call at all')
  assert.ok(
    !existsSync(join(rigging.root, '.superworker', 'meta', 'sessions', `${rigging.node}.json`)),
    'the drill writes no note either',
  )
})

test('An open refusal travels thrown, in the engine seam\'s own code-first shape', async () => {
  const rigging = rig({ prompt: null })
  const adapter = dshAdapterOf(rigging.ctx, 's1', rigging.root)
  await assert.rejects(
    adapter.open({ cycle: rigging.cycle, node: rigging.node, prompt: PROMPT }),
    (error) => {
      assert.equal(error.message, 'prompt-missing: c1/n1')
      return true
    },
  )
  assert.equal(rigging.agents.created.length, 0, 'a refused open builds nothing')
})

test('The engine seams hang on the adapter: executorOf dispatches through the same DSH road', async () => {
  const rigging = rig()
  const executor = executorOf(rigging.ctx, 's1', rigging.root)
  const receipt = await executor.dispatch({ cycle: rigging.cycle, node: rigging.node, prompt: PROMPT })
  assert.equal(receipt.host, 'dsh')
  assert.equal(receipt.sessionId, rigging.agents.created[0].options.sessionId)
  assert.equal(rigging.agents.created[0].followups[0].content[0].text, PROMPT_LINE)
  assert.ok(
    existsSync(join(rigging.root, '.superworker', 'meta', 'sessions', `${rigging.node}.json`)),
    'the note lands through the seam the same way',
  )
})
