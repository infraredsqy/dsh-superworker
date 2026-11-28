/* The write plane: what each panel write lands in the record, and what comes back with it.
 *
 * This layer assembles no JSON of its own: every write is answered in this process by the engine's
 * words layer — the same `answer()` the agent-facing tool calls — so this file pins effects, not
 * command lines. Against a throwaway project, each of the six endpoints lands or changes its record
 * on disk and answers with the engine's own sentence; a refusal comes back as `tool-refused` with
 * that sentence in `detail`, and the two inputs this layer refuses by itself (an empty sentence, a
 * scope outside the three) never reach the records at all.
 *
 * The user's verbatim sentence is one argument, quotes and `&` included: there is no command line
 * between the panel and the engine for anything to be read off.
 *
 *   node --test tests/
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { answer, open } from 'superworker-core'
import { SuperworkerRecordsGateway } from '../src/host/gateway.ts'
import { declaredKnobs } from '../src/host/project-config.ts'
import { readReading } from '../src/host/records.ts'
import { shippedPluginsDir } from '../src/host/skill-paths.ts'
import { pinHome } from './helpers/env.mjs'
import { fakeContext } from './helpers/host-context.mjs'
import { configOnDisk, project as throwaway } from './helpers/superworker-project.mjs'
import { fakeWorkspaceFiles } from './helpers/workspace-files-port.mjs'

/* One machine layer for this file. The global settings layer lives in the home directory, and
 * `SUPERWORKER_HOME_DIR` is the engine's own switch for it: a test may not read the developer's own home. */
const pinned = pinHome(['SUPERWORKER_HOME_DIR'], 'superworker-host-write-home-')
after(pinned.restore)

/** A throwaway project: `.superworker` laid down by the engine itself, closed again when the case is done. */
const project = () => throwaway('superworker-host-write-')

/** The words layer's own seams for a project: the root it answers at, and the plugins this package ships. */
function ioOf(root) {
  return { root, pluginsDir: shippedPluginsDir() }
}

/**
 * The instruction record as it sits on disk. A project with no such file has no entries, which is a
 * reading rather than an error: "nothing was written" is exactly what the refusal cases assert.
 */
function instructionsOnDisk(root) {
  try {
    return JSON.parse(readFileSync(join(root, '.superworker', 'instructions.json'), 'utf8')).instructions ?? []
  } catch {
    return []
  }
}

/** The entry carrying exactly this sentence, or `undefined` when the write did not land. */
function instructionSaying(root, text) {
  return instructionsOnDisk(root).find((entry) => entry.text === text)
}

/** The state.json document as it sits on disk: the lines table plus whatever else it carries. */
function stateOnDisk(root) {
  try {
    return JSON.parse(readFileSync(join(root, '.superworker', 'state.json'), 'utf8'))
  } catch {
    return { cycles: [] }
  }
}

/** The ids on the graph, in record order. */
function nodeIdsOnDisk(root) {
  try {
    return Object.keys(JSON.parse(readFileSync(join(root, '.superworker', 'ideas.json'), 'utf8')).nodes ?? {})
  } catch {
    return []
  }
}

/**
 * A minimal host context: the session stands in the named project, and no process gateway exists at
 * all. Asking for one throws — a write that reached for a command would fail right here.
 */
const context = (workspaceRoot) => fakeContext({
  root: workspaceRoot,
  absent: { subprocess: 'this host exposes no process gateway, and the write path must not ask for one' },
}).ctx

test('Recording one: the whole sentence lands in the record, and the engine\'s own line comes back', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    const said = 'look at the record before acting & do not guess "quotes" in here'
    const outcome = await gateway.addInstruction('s1', '', said, 'global', '')

    assert.equal(outcome.ok, true, 'this one must succeed')
    assert.match(outcome.text, /^INSTRUCTION \S+: \[global\/stage\] look at the record before acting & do not guess "quotes" in here$/u, 'the engine\'s own line comes back')
    const landed = instructionSaying(stage.root, said)
    assert.ok(landed !== undefined, 'the whole sentence must land in the record as it was')
    assert.equal(landed.scope, 'global')
    assert.equal(landed.state, 'live', 'the newly recorded one is the live one')
  } finally {
    stage.done()
  }
})

test('Naming a workspace: the write lands on that root, wherever this session itself sits', async () => {
  const mine = await project()
  const other = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(context(mine.root))
    const outcome = await gateway.addInstruction('s1', other.root, 'this one is for somebody else', 'global', '')

    assert.equal(outcome.ok, true, outcome.detail)
    assert.ok(instructionSaying(other.root, 'this one is for somebody else') !== undefined, 'the named root must hold this entry')
    assert.deepEqual(instructionsOnDisk(mine.root), [], 'not one character more under this session\'s own root')
  } finally {
    mine.done()
    other.done()
  }
})

test('Binding a line: the named cycle lands in the record, and the sentence\'s scope points at it', async () => {
  const stage = await project()
  try {
    const io = ioOf(stage.root)
    const built = await answer(['dag', 'add', 'this line stops here'], io)
    assert.equal(built.code, 0, built.stderr)
    const started = await answer(['cycle', 'create', 'this-line', '--title', 'this line stops here'], io)
    assert.equal(started.code, 0, started.stderr)

    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    const outcome = await gateway.addInstruction('s1', '', 'this line stops here', 'cycle', 'this-line')

    assert.equal(outcome.ok, true, outcome.detail)
    const landed = instructionSaying(stage.root, 'this line stops here')
    assert.equal(landed.scope, 'cycle')
    assert.equal(landed.cycle, 'this-line', 'it binds the named line')
    assert.equal(
      outcome.text.startsWith(`INSTRUCTION ${landed.id}: [cycle/stage] this line stops here`),
      true,
      'the line back is the engine\'s own, with the bound line at its tail',
    )
  } finally {
    stage.done()
  }
})

test('Archiving one: the record stays on disk, the state becomes withdrawn', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    await gateway.addInstruction('s1', '', 'archive me', 'global', '')
    const id = instructionSaying(stage.root, 'archive me').id

    const outcome = await gateway.archiveInstruction('s1', '', id)

    assert.equal(outcome.ok, true, outcome.detail)
    assert.equal(outcome.text, `INSTRUCTION ${id} → withdrawn`)
    const archived = instructionSaying(stage.root, 'archive me')
    assert.equal(archived.state, 'withdrawn', 'archiving changes state only: record and sentence both stay')
    assert.equal(archived.id, id)
  } finally {
    stage.done()
  }
})

test('Reviving one: the archived entry goes back to live', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    await gateway.addInstruction('s1', '', 'put it back', 'global', '')
    const id = instructionSaying(stage.root, 'put it back').id
    await gateway.archiveInstruction('s1', '', id)

    const outcome = await gateway.reviveInstruction('s1', '', id)

    assert.equal(outcome.ok, true, outcome.detail)
    assert.equal(outcome.text, `INSTRUCTION ${id} → live`)
    assert.equal(instructionSaying(stage.root, 'put it back').state, 'live')
  } finally {
    stage.done()
  }
})

test('Removing one: the sentence goes with the record, and the tail back is REMOVED', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    await gateway.addInstruction('s1', '', 'delete this one', 'global', '')
    const id = instructionSaying(stage.root, 'delete this one').id

    const outcome = await gateway.removeInstruction('s1', '', id)

    assert.equal(outcome.ok, true, outcome.detail)
    assert.match(outcome.text, new RegExp(`REMOVED ${id}$`, 'u'))
    assert.equal(instructionSaying(stage.root, 'delete this one'), undefined, 'removing leaves no sentence')
    assert.deepEqual(instructionsOnDisk(stage.root), [], 'not one entry is left in the record')
  } finally {
    stage.done()
  }
})

test('The panel\'s instructions column follows the writes: add, archive, revive and delete each move what the read shows', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    /* The reading the panel draws takes the record through the workspace-file port; this case feeds
     * that same port from the files the writes just landed, so what it asserts is the panel's own
     * path from a write to the cells it shows — not a second reader of instructions.json. */
    const readingNow = async () => {
      const files = {}
      for (const rel of ['.superworker/ideas.json', '.superworker/state.json', '.superworker/instructions.json']) {
        try {
          files[rel] = readFileSync(join(stage.root, ...rel.split('/')), 'utf8')
        } catch {
          /* absent is a reading of its own; the source cell says so */
        }
      }
      const port = fakeWorkspaceFiles(files, { tier: 500 })
      return readReading(port, { sessionId: 's1', workspaceRoot: stage.root }, new AbortController().signal, null, null)
    }
    const entryIn = (reading) => reading.instructions.find((row) => row.text === 'the panel follows this one')

    const added = await gateway.addInstruction('s1', '', 'the panel follows this one', 'global', '')
    assert.equal(added.ok, true, added.detail)
    const shown = entryIn(await readingNow())
    assert.ok(shown, 'the added sentence is in the reading')
    assert.equal(shown.state, 'live')

    await gateway.archiveInstruction('s1', '', shown.id)
    assert.equal(entryIn(await readingNow()).state, 'withdrawn', 'archiving moves the reading with no second write')

    await gateway.reviveInstruction('s1', '', shown.id)
    assert.equal(entryIn(await readingNow()).state, 'live', 'reviving moves it back')

    await gateway.removeInstruction('s1', '', shown.id)
    assert.equal(entryIn(await readingNow()), undefined, 'the deleted sentence is gone from the reading, not shown as archived')
  } finally {
    stage.done()
  }
})

test('Writing a setting: it lands on the project layer, and the engine\'s two printed lines come back', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    const outcome = await gateway.setConfig('s1', '', 'worktree_mode', 'reuse')

    assert.equal(outcome.ok, true, outcome.detail)
    assert.match(outcome.text, /^CONFIG: worktree_mode = reuse \(written to project \.superworker\/config\.json\)$/mu, 'the line that was written')
    assert.match(outcome.text, /^CONFIG: effective worktree_mode = reuse \(from project \.superworker\/config\.json\)$/mu, 'the second line is the effective value')
    assert.equal(configOnDisk(stage.root).worktree_mode, 'reuse', 'it lands on the project layer')
  } finally {
    stage.done()
  }
})

test('Reading settings: every line the engine printed parses into the table, and the success branch carries no refusal', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    await gateway.setConfig('s1', '', 'worktree_mode', 'fork')

    const reading = await gateway.readConfig('s1', '')

    assert.equal(reading.ok, true, reading.refusal?.detail)
    assert.equal(reading.workspaceRoot, stage.root, 'reads this workspace root')
    assert.equal(reading.refusal, null)
    assert.ok(reading.text.length > 0, 'the success branch carries the lines the engine printed')
    assert.equal(reading.entries['worktree_mode']?.value, 'fork', 'the value written to the project layer is here')
    assert.equal(reading.entries['worktree_mode']?.layer, 'project', 'the layer it was written to is the layer the tag reads')
    assert.deepEqual(reading.entries['worktree_mode']?.options, (await declaredKnobs())['worktree_mode']?.options, 'the declaration\'s candidates ride along')
    assert.equal(reading.entries['max_agents']?.layer, 'default', 'an unwritten key reads as the factory default')
  } finally {
    stage.done()
  }
})

test('The global layer: a value written into the home copy reads as global, and this hand misreads no layer', async () => {
  const stage = await project()
  try {
    /* The machine layer, written the way a person would: the engine reads `<SUPERWORKER_HOME_DIR>/.superworker/config.json`,
     * and only the words layer's own `config list` can say this value came from there. */
    mkdirSync(join(pinned.home, '.superworker'), { recursive: true })
    writeFileSync(join(pinned.home, '.superworker', 'config.json'), `${JSON.stringify({ max_agents: 3 })}\n`)
    const gateway = new SuperworkerRecordsGateway(context(stage.root))

    const reading = await gateway.readConfig('s1', '')

    assert.equal(reading.ok, true, reading.refusal?.detail)
    assert.deepEqual(reading.entries['max_agents'], {
      value: '3', layer: 'global', layers: (await declaredKnobs())['max_agents'].layers,
    }, 'the home copy outranks the factory default, the layer tag reads global')
  } finally {
    rmSync(join(pinned.home, '.superworker'), { recursive: true, force: true })
    stage.done()
  }
})

test('An empty sentence and an unknown scope are settled on the spot, and the record moves not one character', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    const blank = await gateway.addInstruction('s1', '', '   ', 'global', '')
    const odd = await gateway.addInstruction('s1', '', 'one sentence', 'everywhere', '')

    assert.deepEqual(blank, { ok: false, code: 'empty-text' }, 'an empty sentence has nothing to record')
    assert.deepEqual(odd, { ok: false, code: 'scope-unknown', detail: 'everywhere' }, 'an unknown scope puts itself into detail')
    assert.deepEqual(instructionsOnDisk(stage.root), [], 'neither landed on disk')
  } finally {
    stage.done()
  }
})

test('A non-zero engine answer: ok is false, detail is its own sentence, the record unchanged', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    const outcome = await gateway.archiveInstruction('s1', '', 'i-nope')

    assert.equal(outcome.ok, false)
    assert.equal(outcome.code, 'tool-refused')
    assert.match(outcome.detail, /i-nope/u, 'the engine itself said which id: that sentence comes back as it was, no translation on its behalf')
  } finally {
    stage.done()
  }
})

test('Whether a value is legal is the engine\'s call: the sentence it refuses comes back as it was, nothing stays on disk', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    const outcome = await gateway.setConfig('s1', '', 'max_agents', '0')

    assert.equal(outcome.ok, false)
    assert.equal(outcome.code, 'tool-refused')
    assert.match(outcome.detail, /max_agents/u)
    assert.match(outcome.detail, /positive integer/u, 'the engine\'s own verdict stays in detail as it was')
    assert.equal(configOnDisk(stage.root).max_agents, undefined, 'not one character of the refused write went down')
  } finally {
    stage.done()
  }
})

test('An unregistered key is still handed over: this side keeps no allow-list, the engine refuses', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    const outcome = await gateway.setConfig('s1', '', 'spawner', 'dsh')

    assert.equal(outcome.ok, false)
    assert.equal(outcome.code, 'tool-refused')
    assert.match(outcome.detail, /spawner/u, 'the key name is in that sentence')
    assert.equal(configOnDisk(stage.root).spawner, undefined, 'an unknown key never lands on disk')
  } finally {
    stage.done()
  }
})

test('Adopting into a line already on the record: the batch is colored into its subgraph, with the engine\'s own line back', async () => {
  const stage = await project()
  try {
    const io = ioOf(stage.root)
    await answer(['dag', 'add', 'first'], io)
    await answer(['dag', 'add', 'second'], io)
    await answer(['cycle', 'create', 'main-line', '--title', 'the line already here'], io)
    const [first, second] = nodeIdsOnDisk(stage.root)

    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    const outcome = await gateway.adoptNodes('s1', '', [first, second], 'main-line', '')

    assert.equal(outcome.ok, true, outcome.detail)
    assert.match(outcome.text, /^COLORED: main-line ← /u, 'the engine\'s own coloring line comes back verbatim')
    const cycles = stateOnDisk(stage.root).cycles
    assert.equal(cycles.length, 1, 'no second line was opened')
    assert.deepEqual(cycles[0].nodes, [first, second], 'both cells are colored in, in the order handed over')
  } finally {
    stage.done()
  }
})

test('Adopting into a new line: the words are the title, the address is derived from them, and the batch is colored in after it', async () => {
  const stage = await project()
  try {
    const io = ioOf(stage.root)
    await answer(['dag', 'add', 'first'], io)
    await answer(['dag', 'add', 'second'], io)
    const ids = nodeIdsOnDisk(stage.root)
    const words = 'ship the panel / 面板 upgrades'

    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    const outcome = await gateway.adoptNodes('s1', '', ids, '', words)

    assert.equal(outcome.ok, true, outcome.detail)
    const cycles = stateOnDisk(stage.root).cycles
    assert.equal(cycles.length, 1, 'one new line, not one per cell')
    assert.equal(cycles[0].title, words, 'the reader\'s words are the title verbatim: this side invents no name')
    assert.equal(cycles[0].id, 'ship-the-panel-面板-upgrades', 'the address is the same words reduced to one path segment')
    assert.deepEqual(cycles[0].nodes, ids, 'and the batch is colored into it')
  } finally {
    stage.done()
  }
})

test('Adoption refuses a batch with no cell and a target it was not given, and an unknown line is the engine\'s own refusal', async () => {
  const stage = await project()
  try {
    const io = ioOf(stage.root)
    await answer(['dag', 'add', 'lonely'], io)
    const [only] = nodeIdsOnDisk(stage.root)

    const gateway = new SuperworkerRecordsGateway(context(stage.root))
    assert.deepEqual(await gateway.adoptNodes('s1', '', [], 'main-line', ''), { ok: false, code: 'arg-not-allowed', detail: 'nodes' })
    assert.deepEqual(await gateway.adoptNodes('s1', '', [only], '', '   '), { ok: false, code: 'arg-not-allowed', detail: 'title' })
    const missing = await gateway.adoptNodes('s1', '', [only], 'no-such-line', '')
    assert.equal(missing.ok, false)
    assert.equal(missing.code, 'tool-refused', 'an unknown line is the engine\'s judgement, never this side\'s')
    assert.match(missing.detail, /no-such-line/u, 'its own sentence comes back as it was')
    assert.deepEqual(stateOnDisk(stage.root).cycles, [], 'nothing was opened and nothing was colored')
  } finally {
    stage.done()
  }
})
