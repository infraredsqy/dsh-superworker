/* The spark pool's panel doors: what `addSpark`, `doneSpark` and `dropSpark` land in the record,
 * and what refuses before the pool is reached.
 *
 * This half assembles no JSON of its own: both doors compose a word line and the engine's words
 * layer answers it in this process — the spark plugin's own surface, whose read → change → write
 * runs under the pool's own lock (`<root>/.superworker/meta/sparks.lock`). Against a throwaway
 * project, each door lands or changes its record on disk and answers with the pool's own sentence;
 * a blank title is settled on this side and never reaches the pool; a held lock holds the write
 * (the pool's one-writer rule, met where it lives); a second drop and an unknown id are the pool's
 * own refusals, and the record keeps its first verdict.
 *
 *   node --test tests/host-spark-write.test.mjs
 */
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { SuperworkerRecordsGateway } from '../src/host/gateway.ts'
import { fakeContext } from './helpers/host-context.mjs'
import { project as throwaway } from './helpers/superworker-project.mjs'
import { drainFor } from './helpers/wait.mjs'
import { SLOW } from './helpers/slow.mjs'

/** A throwaway project: `.superworker` laid down by the engine itself, closed again when the case is done. */
const project = () => throwaway('superworker-host-spark-')

/**
 * One throwaway project for the refusal cases: a blank title never reaches the pool, and an unknown
 * id is refused on the pool's own read — neither writes one character (both say so in their own
 * assertions), so one stage laid down by the engine serves them both. The landing cases keep
 * projects of their own.
 */
let refusalStage = null
async function sharedRefusalStage() {
  if (refusalStage === null) refusalStage = await project()
  return refusalStage
}

after(() => {
  if (refusalStage !== null) refusalStage.done()
})

/** The pool as it sits on disk; `null` when nothing has been parked yet. */
function poolOnDisk(root) {
  try {
    return JSON.parse(readFileSync(join(root, '.superworker', 'sparks.json'), 'utf8'))
  } catch {
    return null
  }
}

/** The pool's own lock path, and a hand that holds it the way a mid-write holder does: the file exists. */
const LOCK = (root) => join(root, '.superworker', 'meta', 'sparks.lock')

function holdLock(root) {
  mkdirSync(join(root, '.superworker', 'meta'), { recursive: true })
  const handle = openSync(LOCK(root), 'wx')
  closeSync(handle)
}

/** The entry carrying exactly this title, or `undefined` when the write did not land. */
function sparkTitled(root, title) {
  const pool = poolOnDisk(root)
  if (pool === null) return undefined
  return Object.values(pool.sparks).find((entry) => entry.title === title)
}

/**
 * A minimal host context: the session stands in the named project, and no process gateway exists at
 * all. Asking for one throws — a write that reached for a command would fail right here.
 */
const context = (workspaceRoot) => fakeContext({
  root: workspaceRoot,
  absent: { subprocess: 'this host exposes no process gateway, and the write path must not ask for one' },
}).ctx

test('Parking one: the idea lands in the pool verbatim, with the pool\'s own line back', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    const said = 'park "-not a flag" & keep "quotes" in here'
    const outcome = await gateway.addSpark('s1', '', said, '')

    assert.equal(outcome.ok, true, outcome.detail)
    assert.match(outcome.text, /^Spark created: \S+$/u, 'the pool\'s own line comes back')
    const landed = sparkTitled(stage.root, said)
    assert.ok(landed !== undefined, 'the whole idea must land in the pool as it was')
    assert.equal(landed.status, 'open', 'a parked spark is an open one')
    assert.equal(landed.note, '', 'no note was written, so the pool holds none')
    assert.equal(poolOnDisk(stage.root).version, 1, 'the pool keeps its own shape: one version beside one table')
  } finally {
    stage.done()
  }
})

test('The note rides the same landing', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    const outcome = await gateway.addSpark('s1', '', 'an idea with a reason', 'why it was parked')

    assert.equal(outcome.ok, true, outcome.detail)
    assert.equal(sparkTitled(stage.root, 'an idea with a reason').note, 'why it was parked')
  } finally {
    stage.done()
  }
})

test('A blank title is settled on this side, and the pool is not reached at all', async () => {
  const stage = await sharedRefusalStage()
  const gateway = new SuperworkerRecordsGateway(context(stage.root))
  const outcome = await gateway.addSpark('s1', '', '   ', '')

  assert.deepEqual(outcome, { ok: false, code: 'arg-not-allowed', detail: 'title' }, 'an empty idea has nothing to park')
  assert.equal(poolOnDisk(stage.root), null, 'not one character reached the pool')
  assert.equal(existsSync(LOCK(stage.root)), false, 'a refused line brings no lock into being either')
})

test('Naming a workspace: the spark lands on that root, wherever this session itself sits', async () => {
  const mine = await project()
  const other = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(context(mine.root))
    const outcome = await gateway.addSpark('s1', other.root, 'this one is for somebody else', '')

    assert.equal(outcome.ok, true, outcome.detail)
    assert.ok(sparkTitled(other.root, 'this one is for somebody else') !== undefined, 'the named root must hold this spark')
    assert.equal(poolOnDisk(mine.root), null, 'not one character more under this session\'s own root')
  } finally {
    mine.done()
    other.done()
  }
})

test('A held pool lock holds the write; freed, it lands — and an idle lock leaves nothing behind', { skip: !SLOW }, async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    holdLock(stage.root)
    const landing = gateway.addSpark('s1', '', 'blocked while the lock is held', '')
    await drainFor(300)
    assert.equal(poolOnDisk(stage.root), null, 'the one-writer rule: nothing lands under another holder')

    unlinkSync(LOCK(stage.root))
    const outcome = await landing
    assert.equal(outcome.ok, true, outcome.detail)
    assert.ok(sparkTitled(stage.root, 'blocked while the lock is held') !== undefined, 'freed, the write lands')
    assert.equal(existsSync(LOCK(stage.root)), false, 'an idle lock leaves nothing behind')
  } finally {
    rmSync(LOCK(stage.root), { force: true })
    stage.done()
  }
})

test('Setting one aside: open becomes dropped, with the pool\'s own line back', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    await gateway.addSpark('s1', '', 'set me aside', '')
    const id = sparkTitled(stage.root, 'set me aside').id

    const outcome = await gateway.dropSpark('s1', '', id)

    assert.equal(outcome.ok, true, outcome.detail)
    assert.equal(outcome.text, `Spark dropped: ${id}`)
    const landed = sparkTitled(stage.root, 'set me aside')
    assert.equal(landed.status, 'dropped')
    assert.equal(landed.promoted_to, null, 'a set-aside spark claims no association')
  } finally {
    stage.done()
  }
})

test('A second drop is the pool\'s own refusal, and the record keeps the first verdict', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    await gateway.addSpark('s1', '', 'drop me twice', '')
    const id = sparkTitled(stage.root, 'drop me twice').id
    await gateway.dropSpark('s1', '', id)

    const again = await gateway.dropSpark('s1', '', id)

    assert.equal(again.ok, false)
    assert.equal(again.code, 'tool-refused')
    assert.match(again.detail, /already dropped/u, 'the pool\'s own sentence comes back as it was')
    assert.equal(sparkTitled(stage.root, 'drop me twice').status, 'dropped', 'the first verdict stands')
  } finally {
    stage.done()
  }
})

test('An unknown id is the pool\'s own refusal, and the pool is untouched', async () => {
  const stage = await sharedRefusalStage()
  const gateway = new SuperworkerRecordsGateway(context(stage.root))
  const outcome = await gateway.dropSpark('s1', '', 'no-such-spark')

  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'tool-refused')
  assert.match(outcome.detail, /not found/u)
  assert.equal(poolOnDisk(stage.root), null)
})

test('Marking one done: open becomes done, with the pool\'s own line back and no association', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    await gateway.addSpark('s1', '', 'finished outside the pipeline', '')
    const id = sparkTitled(stage.root, 'finished outside the pipeline').id

    const outcome = await gateway.doneSpark('s1', '', id)

    assert.equal(outcome.ok, true, outcome.detail)
    assert.equal(outcome.text, `Spark done: ${id}`)
    const landed = sparkTitled(stage.root, 'finished outside the pipeline')
    assert.equal(landed.status, 'done')
    assert.equal(landed.promoted_to, null, 'a spark finished outside the pipeline claims no association')
    const again = await gateway.doneSpark('s1', '', id)
    assert.equal(again.ok, false)
    assert.equal(again.code, 'tool-refused')
    assert.match(again.detail, /already done/u, 'the pool keeps its own refusal sentence')
  } finally {
    stage.done()
  }
})
