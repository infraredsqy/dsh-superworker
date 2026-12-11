/* The injection point (L2): the standing constraints in force in a session's workspace, carried
 * into that session's runtime context — the instruction listing, and beside it the workspace's
 * preset standing as one pure-notice sentence.
 *
 * What this file pins is the contract, not the drawing:
 *   - the words are the plugin's own — the carried text is byte for byte the reader view
 *     `instruction list` answers at that root, so the two cannot drift apart by a re-spelling;
 *   - four silences carry nothing at all: no record, a record with no reachable entry, a record
 *     whose entries are all archived, and a word that is not installed here;
 *   - the contributions go through the host's prompt service under their own names and an order
 *     among the workspace facts, and a host without that service simply has no contribution;
 *   - a session whose working directory is a linked worktree carries the main tree's reading: the
 *     record-presence gate and the word resolve the same project root, so the worktree sessions —
 *     the ones a standing constraint exists for — do not get an empty snapshot;
 *   - the switch is read per assembly: off means not one byte — whether it arrives as a plain
 *     boolean or as the volatile reference the real host hands over — and the provider a request
 *     admission re-reads holds exactly what the step's assembly was given;
 *   - the preset notice is the engine's own structured judgment, carried as one fixed sentence:
 *     a differing project carries that sentence byte for byte, a matching one carries nothing,
 *     and the instruction plugin being disabled silences only the listing, never the notice.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { answer, open, starterPresetStanding } from 'superworker-core'
import {
  ASSEMBLE_EVENT,
  INSTRUCTION_CONTEXT_NAME,
  INSTRUCTION_CONTEXT_ORDER,
  PRESET_CONTEXT_NAME,
  PRESET_CONTEXT_ORDER,
  PRESET_DIFFERENCE_NOTICE,
  installInstructionContext,
  instructionContextTextOf,
  instructionListArgv,
  instructionListMarkArgv,
  instructionTextViewOf,
  markSuperworkerVerbRun,
  presetNoticeOf,
  presetNoticeTextOf,
  withInstructionText,
  withPresetNotice,
} from '../src/host/instruction-context.ts'
import { PANEL_PREF_FIELDS } from '../src/host/settings-fields.ts'
import { shippedPluginsDir } from '../src/host/skill-paths.ts'
import { fakeContext } from './helpers/host-context.mjs'
import { gitIn } from './helpers/git.mjs'
import { pinHome } from './helpers/env.mjs'
import { project as throwaway } from './helpers/superworker-project.mjs'
import { SLOW } from './helpers/slow.mjs'

/** The seams one word line answers through, as the production path builds them. */
const ioAt = (root) => ({ root, pluginsDir: shippedPluginsDir() })

/** What the plugin itself prints for its default read at one root: no flag at all. */
async function readerView(root) {
  const said = await answer(['instruction', 'list'], ioAt(root))
  assert.equal(said.code, 0, said.stderr)
  return said.stdout
}

/** One entry added through the plugin's own verb, so the record is written the way a person writes it. */
async function say(stage, text) {
  const said = await answer(['instruction', 'add', '--scope', 'global', '--text', text], ioAt(stage.root))
  assert.equal(said.code, 0, said.stderr)
}

/**
 * The machine mark for one root, read twice: the structured exit the listing decision judges, read
 * before and after the view. This helper is for the judgment cases below, where the account cannot
 * move between the reads — the bracket around a live assembly is spelled in the source.
 */
async function markTwice(root, io = ioAt(root)) {
  return [await answer(instructionListMarkArgv(root), io), await answer(instructionListMarkArgv(root), io)]
}

/** The ids on the account, through the word's machine read. */
async function idsOn(stage) {
  const said = await answer(['instruction', 'list', '--json', '--project', stage.root], ioAt(stage.root))
  assert.equal(said.code, 0, said.stderr)
  return JSON.parse(said.stdout).map((row) => row.id)
}

/**
 * A host carrying a prompt service whose registrations are collected, plus the waterfall runner a
 * case drives: one listener, whose `next` hands the same assembly back.
 *
 * The context is the shared stand-in with an `on` of this file's own, so the waterfall's return
 * value is visible — the stand-in's bus answers listeners but discards what they return.
 */
function contextWithPrompt(root) {
  const registered = []
  const listeners = []
  const fake = fakeContext({ root, services: { systemPrompt: { context: (contribution) => (registered.push(contribution), () => undefined) } } })
  const ctx = { ...fake.ctx, on: (name, listener) => (listeners.push({ name, listener }), () => undefined) }
  const assemble = async (assembly, agent = { id: 's1' }) => {
    const listener = listeners.find((entry) => entry.name === ASSEMBLE_EVENT)?.listener
    assert.ok(listener !== undefined, 'no assembly listener was installed')
    return listener(assembly, { agent }, () => Promise.resolve(assembly))
  }
  return { ctx, registered, listeners, assemble }
}

/** The assembly a step is given: this module's two contributions in place, empty until they are filled. */
const freshAssembly = () => ({
  sections: [],
  contexts: [
    { name: INSTRUCTION_CONTEXT_NAME, text: '' },
    { name: PRESET_CONTEXT_NAME, text: '' },
  ],
  tools: [],
  variables: {},
})

test('the carried text is the word\'s own reader view, byte for byte', async () => {
  const stage = await throwaway('superworker-instruction-context-')
  try {
    await say(stage, 'keep one entry per sentence')
    await say(stage, 'read the record before writing a conclusion')
    markSuperworkerVerbRun('s1')

    const printed = await readerView(stage.root)
    const carried = await instructionContextTextOf(stage.root, 's1')

    assert.equal(carried, printed.replace(/\n+$/u, ''), 'the context carries the listing verbatim (the joiner supplies its own line ends)')
    assert.match(carried, /^This project has 2 instruction\(s\) visible from this step:$/mu)
    assert.ok(carried.includes('keep one entry per sentence'), 'the sentence rides as it was written')
    assert.ok(carried.includes('read the record before writing a conclusion'))
    assert.match(carried, /visibility: global \(counts anywhere\)$/mu, 'the scope word is the plugin\'s own')
  } finally {
    stage.done()
  }
})

test('one entry changed: the next read is the new text, not the old one', async () => {
  const stage = await throwaway('superworker-instruction-context-')
  try {
    await say(stage, 'first constraint')
    markSuperworkerVerbRun('s1')
    const before = await instructionContextTextOf(stage.root, 's1')
    assert.ok(before.includes('first constraint'))

    const [first] = await idsOn(stage)
    await answer(['instruction', 'resolve', first, '--state', 'withdrawn'], ioAt(stage.root))
    await say(stage, 'second constraint')
    const after = await instructionContextTextOf(stage.root, 's1')

    assert.notEqual(after, before, 'a change on the account is a change in the text')
    assert.ok(after.includes('second constraint'))
    assert.ok(!after.includes('first constraint'), 'the archived sentence is gone from the listing')
    /* The archived-only case lives in the next case; here the point is that a change lands. */
  } finally {
    stage.done()
  }
})

test('no record at all: nothing is carried — not the reader view\'s own empty-state sentences', async () => {
  const bare = mkdtempSync(join(tmpdir(), 'superworker-instruction-bare-'))
  try {
    assert.equal(await instructionContextTextOf(bare), '')
    /* The word does answer, with a sentence about the absence: that sentence is not a constraint.
     * The mark that admits the view is the structured exit, and for an empty record it answers `[]`. */
    const said = await answer(instructionListArgv(bare), ioAt(bare))
    assert.equal(said.code, 0, said.stderr)
    assert.match(said.stdout, /no instruction record at all/u)
    const [mark, recheck] = await markTwice(bare)
    assert.equal(instructionTextViewOf(said, mark, recheck), '', 'the empty-state answer is not carried')
  } finally {
    rmSync(bare, { recursive: true, force: true })
  }
})

test('a record whose entries are all archived, or none of which reach this step: nothing is carried either', async () => {
  const stage = await throwaway('superworker-instruction-context-')
  try {
    await say(stage, 'a sentence that will be archived')
    const [only] = await idsOn(stage)
    await answer(['instruction', 'resolve', only, '--state', 'withdrawn'], ioAt(stage.root))

    assert.equal(await instructionContextTextOf(stage.root), '')
    const said = await answer(instructionListArgv(stage.root), ioAt(stage.root))
    assert.equal(said.code, 0, said.stderr)
    assert.match(said.stdout, /No instruction is visible from this step/u)
    const [mark, recheck] = await markTwice(stage.root)
    assert.equal(instructionTextViewOf(said, mark, recheck), '', 'the empty-state answer is not carried')
  } finally {
    stage.done()
  }
})

test('the plugin moved away: the word refuses and not one byte is carried, with no throw', async () => {
  const stage = await throwaway('superworker-instruction-context-')
  const emptyPlugins = mkdtempSync(join(tmpdir(), 'superworker-no-plugins-'))
  try {
    await say(stage, 'a constraint that nobody can read once the plugin is gone')
    const io = { root: stage.root, pluginsDir: emptyPlugins }
    const said = await answer(instructionListArgv(stage.root), io)
    assert.notEqual(said.code, 0, 'with no plugin installed the word is not answered')
    const [mark, recheck] = await markTwice(stage.root, io)
    assert.notEqual(mark.code, 0, 'the mark refuses with the word')
    assert.equal(instructionTextViewOf(said, mark, recheck), '', 'a refusal carries nothing')
  } finally {
    stage.done()
    rmSync(emptyPlugins, { recursive: true, force: true })
  }
})

test('the contributions: their own names, orders among the workspace facts, and the providers a request admission re-reads', async () => {
  const stage = await throwaway('superworker-instruction-context-')
  try {
    await say(stage, 'carried into the step')
    markSuperworkerVerbRun('s1')
    const { ctx, registered, assemble } = contextWithPrompt(stage.root)
    const off = installInstructionContext(ctx, {})
    try {
      assert.equal(registered.length, 2, 'the listing and the preset notice are two contributions')
      const listing = registered.find((one) => one.name === INSTRUCTION_CONTEXT_NAME)
      const notice = registered.find((one) => one.name === PRESET_CONTEXT_NAME)
      assert.ok(listing !== undefined && notice !== undefined, 'each carries its own name')
      assert.equal(listing.order, INSTRUCTION_CONTEXT_ORDER)
      assert.equal(notice.order, PRESET_CONTEXT_ORDER)
      for (const one of [listing, notice]) {
        assert.ok(
          one.order > 100 && one.order < 200,
          'the contributions sit with the workspace facts: after the working directory, before the deployment surfaces',
        )
      }

      /* The first step of a session has nothing cached: the assembly listener is what fills them. */
      assert.equal(listing.text({ agent: { id: 's1' } }), '')
      assert.equal(notice.text({ agent: { id: 's1' } }), '')

      const patched = await assemble(freshAssembly())
      const expected = (await readerView(stage.root)).replace(/\n+$/u, '')
      assert.equal(patched.contexts[0].text, expected, 'the step carries the text computed for it')
      assert.equal(patched.contexts[0].name, INSTRUCTION_CONTEXT_NAME)
      assert.equal(patched.contexts[1].text, '', 'a matching project carries no preset notice at all')

      /* Request admission re-reads the providers (DSH's `refreshContext`): each must hand back exactly
       * what the assembly was given, or the request would carry a different snapshot. */
      assert.equal(listing.text({ agent: { id: 's1' } }), expected)
      assert.equal(notice.text({ agent: { id: 's1' } }), '')
    } finally {
      off()
    }
  } finally {
    stage.done()
  }
})

test('the switch: off means not one byte, on the assembly and on the provider alike', async () => {
  const stage = await throwaway('superworker-instruction-context-')
  try {
    await say(stage, 'a constraint the switch can silence')
    markSuperworkerVerbRun('s1')
    const { ctx, registered, assemble } = contextWithPrompt(stage.root)
    const off = installInstructionContext(ctx, { [PANEL_PREF_FIELDS.injectInstructions]: false })
    try {
      const patched = await assemble(freshAssembly())
      assert.equal(patched.contexts[0].text, '', 'the switch off contributes nothing')
      assert.equal(registered[0].text({ agent: { id: 's1' } }), '', 'and the provider says the same, so admission carries nothing either')
    } finally {
      off()
    }
  } finally {
    stage.done()
  }
})

test('the switch in the shape the real host hands it: a volatile reference, read at the assembly', async () => {
  const stage = await throwaway('superworker-instruction-context-')
  try {
    await say(stage, 'a constraint a reference-shaped switch can silence')
    markSuperworkerVerbRun('s1')
    /* A volatile settings field is not a plain value: the resolved config carries it as a stable
     * reference whose `get()` answers the current snapshot — the shape pinned for the relay switch in
     * `tests/host-relay.test.mjs`. Only a plain boolean was fed here before, so a reference read as
     * "not false" stayed on for every session whose switch the user had turned off. */
    for (const snapshot of [false, true]) {
      const { ctx, registered, assemble } = contextWithPrompt(stage.root)
      const off = installInstructionContext(ctx, {
        [PANEL_PREF_FIELDS.injectInstructions]: { get: () => snapshot },
      })
      try {
        const patched = await assemble(freshAssembly())
        if (snapshot) {
          const expected = (await readerView(stage.root)).replace(/\n+$/u, '')
          assert.equal(patched.contexts[0].text, expected, 'a reference answering true carries the listing as before')
          assert.equal(registered[0].text({ agent: { id: 's1' } }), expected, 'and admission re-reads the same text')
        } else {
          assert.equal(patched.contexts[0].text, '', 'a reference answering false contributes nothing')
          assert.equal(registered[0].text({ agent: { id: 's1' } }), '', 'and admission carries nothing either')
        }
      } finally {
        off()
      }
    }
  } finally {
    stage.done()
  }
})

test('a workspace with no record directory carries nothing through a whole assembly either', async () => {
  const bare = mkdtempSync(join(tmpdir(), 'superworker-instruction-bare-'))
  try {
    const { ctx, registered, assemble } = contextWithPrompt(bare)
    const off = installInstructionContext(ctx, {})
    try {
      const patched = await assemble(freshAssembly())
      assert.equal(patched.contexts[0].text, '', 'no record directory, no byte in the step')
      assert.equal(patched.contexts[1].text, '', 'the notice stands on the same record gate, so it is emptied with the listing')
      assert.equal(registered[0].text({ agent: { id: 's1' } }), '')
      assert.equal(registered[1].text({ agent: { id: 's1' } }), '')
    } finally {
      off()
    }
  } finally {
    rmSync(bare, { recursive: true, force: true })
  }
})

test('a session working in a linked worktree carries its main tree\'s listing, not nothing', { skip: !SLOW }, async () => {
  /* `fork` mode runs a node's work sessions in their own worktrees, and such a checkout carries the
   * record only as of the fork — the account stays in the main tree. The worktree here is made by git
   * itself, so the `.git` pointer the resolution reads is the one git really writes. */
  const main = mkdtempSync(join(tmpdir(), 'superworker-instruction-main-'))
  const holder = mkdtempSync(join(tmpdir(), 'superworker-instruction-wt-'))
  const worktree = join(holder, 'tree')
  try {
    await gitIn(main, 'init', '-b', 'main')
    await gitIn(main, 'config', 'core.autocrlf', 'false')
    writeFileSync(join(main, 'seed.md'), '# seed\n', 'utf8')
    await gitIn(main, 'add', '-A')
    await gitIn(main, 'commit', '-m', 'seed', '--no-gpg-sign')
    await gitIn(main, 'worktree', 'add', worktree, '-b', 'side')

    await open(main).ledger.init()
    await say({ root: main }, 'a constraint that has to reach the worktree session')
    markSuperworkerVerbRun('s1')

    /* The two facts the old gate read at the raw session root: no record under it, and a checkout
     * this is. Looked for there, the gate emptied every worktree session. */
    assert.equal(existsSync(join(worktree, '.superworker')), false, 'the checkout carries no record of its own')
    assert.equal(statSync(join(worktree, '.git')).isFile(), true, 'git made this a linked worktree')

    const { ctx, registered, assemble } = contextWithPrompt(worktree)
    const off = installInstructionContext(ctx, {})
    try {
      const patched = await assemble(freshAssembly())
      const expected = (await readerView(main)).replace(/\n+$/u, '')
      assert.ok(expected.includes('has to reach the worktree session'), 'the main tree really answers this sentence')
      assert.equal(patched.contexts[0].text, expected, 'the worktree session carries the main tree\'s default read, byte for byte')
      assert.equal(registered[0].text({ agent: { id: 's1' } }), expected, 'and admission re-reads the same text')
    } finally {
      off()
    }
  } finally {
    rmSync(holder, { recursive: true, force: true })
    rmSync(main, { recursive: true, force: true })
  }
})

test('a host with no prompt service: no registration, no listener, no throw', () => {
  const stage = mkdtempSync(join(tmpdir(), 'superworker-instruction-noprompt-'))
  try {
    const fake = fakeContext({ root: stage, bus: true })
    const off = installInstructionContext(fake.ctx, {})
    assert.equal(typeof off, 'function', 'the installer always answers a disposer')
    assert.deepEqual(fake.events.listenersOf(ASSEMBLE_EVENT), [], 'nothing is listened to when there is nothing to contribute to')
    off()
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
})

test('patching an assembly leaves an absent contribution absent: the host\'s own suppression is respected', () => {
  const foreign = { sections: [], contexts: [{ name: 'working-directory:current', text: 'here' }], tools: [], variables: {} }
  assert.equal(withInstructionText(foreign, 'anything'), foreign, 'an assembly without this contribution is handed back untouched')

  const ours = { sections: [], contexts: [{ name: INSTRUCTION_CONTEXT_NAME, text: 'old' }, { name: 'other', text: 'x' }], tools: [], variables: {} }
  const patched = withInstructionText(ours, 'new')
  assert.equal(patched.contexts[0].text, 'new')
  assert.equal(patched.contexts[1].text, 'x', 'neighbours are untouched')
  assert.equal(ours.contexts[0].text, 'old', 'the assembly is not mutated in place')
  assert.equal(withInstructionText(ours, '').contexts.length, 2, 'an empty text stays in place and renders to nothing')
})

test('the injected line is the plugin\'s default read at that root — one word, one position rule', () => {
  assert.deepEqual(instructionListArgv('C:\\ws'), ['instruction', 'list', '--project', 'C:\\ws'])
})

test('the machine mark is the same read through the structured exit, at the same position', () => {
  assert.deepEqual(instructionListMarkArgv('C:\\ws'), ['instruction', 'list', '--json', '--project', 'C:\\ws'])
  assert.deepEqual(instructionListArgv('C:\\ws', 'n-1'), ['instruction', 'list', '--project', 'C:\\ws', '--node', 'n-1'])
  assert.deepEqual(instructionListMarkArgv('C:\\ws', 'n-1'), ['instruction', 'list', '--json', '--project', 'C:\\ws', '--node', 'n-1'])
})

test('two lines in parallel: each session carries its own line\'s listing, not the other line\'s', async () => {
  const stage = await throwaway('superworker-instruction-context-')
  try {
    /* Two active lines side by side, each holding one node — the shape a person running two lines at
     * once really produces. The sentence that tells them apart is bound to the line, the only level
     * below the project the account still has. */
    writeFileSync(join(stage.root, '.superworker', 'ideas.json'), JSON.stringify({
      nodes: {
        'n-a': { status: 'todo', title: 'first', mode: 'auto', dependencies: [] },
        'n-b': { status: 'todo', title: 'second', mode: 'auto', dependencies: [] },
      },
    }))
    writeFileSync(join(stage.root, '.superworker', 'state.json'), JSON.stringify({
      cycles: [
        { id: 'line-a', holding: [{ id: 'n-a', since: '2026-10-18T00:00:00Z' }], path: [] },
        { id: 'line-b', holding: [{ id: 'n-b', since: '2026-10-18T00:00:00Z' }], path: [] },
      ],
    }))

    /* A line-scoped sentence per line, written the way a person writes it. */
    for (const [line, text] of [['line-a', 'only the first line hears this'], ['line-b', 'only the second line hears this']]) {
      const said = await answer(['instruction', 'add', '--scope', 'cycle', '--cycle', line, '--text', text], ioAt(stage.root))
      assert.equal(said.code, 0, said.stderr)
    }
    /* One standing constraint of the whole project, beside the two line-scoped ones. */
    await say(stage, 'a rule the whole project counts by')

    /* The record's own attribution: the opener notes each session under its node. */
    await open(stage.root).sessions.note('n-a', 'run', 's1')
    await open(stage.root).sessions.note('n-b', 'run', 's2')

    const { ctx, registered, assemble } = contextWithPrompt(stage.root)
    const off = installInstructionContext(ctx, {})
    try {
      const first = await assemble(freshAssembly(), { id: 's1' })
      assert.ok(first.contexts[0].text.includes('only the first line hears this'), 'the first line\'s session carries its own sentence')
      assert.ok(!first.contexts[0].text.includes('only the second line hears this'), 'and not the neighbouring line\'s')

      const second = await assemble(freshAssembly(), { id: 's2' })
      assert.ok(second.contexts[0].text.includes('only the second line hears this'), 'the second line\'s session carries its own sentence')
      assert.ok(!second.contexts[0].text.includes('only the first line hears this'), 'the neighbour\'s constraint is not what it guards')

      /* Admission re-reads the provider per session: the carried table is keyed by session and root,
       * so each admission still reads its own text back, not the other session's. */
      assert.ok(registered[0].text({ agent: { id: 's1' } }).includes('only the first line hears this'))
      assert.ok(registered[0].text({ agent: { id: 's2' } }).includes('only the second line hears this'))

      /* A session no `run` note claims stands on no line, and has not walked in yet: not one byte —
       * neither line's working rule, and not even the project's standing rule. What this pins is
       * that the host invented no position and carried no constraint for a session the record
       * cannot place. */
      const unnamed = await assemble(freshAssembly(), { id: 's3' })
      assert.equal(unnamed.contexts[0].text, '', 'the unattributed, unentered session carries nothing at all')

      /* The same session, after it has actually run a verb of its own: the globals reach it now —
       * the project's standing rule — but the two lines' working rules still do not. A line's
       * sentence is for the sessions working that line, and s3 works nothing. */
      markSuperworkerVerbRun('s3')
      const entered = await assemble(freshAssembly(), { id: 's3' })
      assert.ok(entered.contexts[0].text.includes('a rule the whole project counts by'), 'the globals reach the session that walked in')
      assert.ok(!entered.contexts[0].text.includes('only the first line hears this'), 'the first line\'s rule is still not its business')
      assert.ok(!entered.contexts[0].text.includes('only the second line hears this'), 'and neither is the second line\'s')
    } finally {
      off()
    }
  } finally {
    stage.done()
  }
})

test('the dispatch claim pins; a birth note claims nothing', async () => {
  const stage = await throwaway('superworker-instruction-context-')
  try {
    /* One line holding one node, with a line-scoped sentence and a global one. */
    writeFileSync(join(stage.root, '.superworker', 'ideas.json'), JSON.stringify({
      nodes: {
        'n-a': { status: 'todo', title: 'first', mode: 'auto', dependencies: [] },
        'n-b': { status: 'todo', title: 'second', mode: 'auto', dependencies: [] },
      },
    }))
    writeFileSync(join(stage.root, '.superworker', 'state.json'), JSON.stringify({
      cycles: [
        { id: 'line-a', holding: [{ id: 'n-a', since: '2026-10-18T00:00:00Z' }], path: [] },
      ],
    }))
    await answer(['instruction', 'add', '--scope', 'cycle', '--cycle', 'line-a', '--text', 'the working rule of line-a'], ioAt(stage.root))
    await say(stage, 'a rule the whole project counts by')

    /* s-run is the node's worker (the opener's dispatch claim); s-born is only the conversation the
     * node was created in (`dag add`'s birth note); s-both is a session the engine once noted as
     * another node's birth conversation that later became this node's worker. */
    await open(stage.root).sessions.note('n-a', 'run', 's-run')
    await open(stage.root).sessions.note('n-a', 'discussion', 's-born')
    await open(stage.root).sessions.note('n-b', 'discussion', 's-both')
    await open(stage.root).sessions.note('n-a', 'run', 's-both')

    const { ctx, registered, assemble } = contextWithPrompt(stage.root)
    const off = installInstructionContext(ctx, {})
    try {
      /* The worker reads its line's working rule, pinned by its own dispatch claim — mark or no
       * mark, the position alone decides. */
      const worker = await assemble(freshAssembly(), { id: 's-run' })
      assert.ok(worker.contexts[0].text.includes('the working rule of line-a'), 'the dispatch claim pins the line')
      assert.ok(worker.contexts[0].text.includes('a rule the whole project counts by'), 'and the globals ride with it')

      /* The birth conversation claims nothing: without a mark it carries nothing at all. */
      const born = await assemble(freshAssembly(), { id: 's-born' })
      assert.equal(born.contexts[0].text, '', 'a session that only created the node stands on no line and has not walked in')
      markSuperworkerVerbRun('s-born')
      const bornEntered = await assemble(freshAssembly(), { id: 's-born' })
      assert.ok(bornEntered.contexts[0].text.includes('a rule the whole project counts by'), 'after walking in it reads the globals')
      assert.ok(!bornEntered.contexts[0].text.includes('the working rule of line-a'), 'but the line\'s working rule is still not its business')

      /* The two-claimant fix: a birth note beside the dispatch claim does not unpin the worker —
       * only `run` notes attribute, so one `run` claim is exactly one position. */
      const both = await assemble(freshAssembly(), { id: 's-both' })
      assert.ok(both.contexts[0].text.includes('the working rule of line-a'), 'the birth note beside the claim does not unpin the worker')
    } finally {
      off()
    }
  } finally {
    stage.done()
  }
})

test('the plugin rewords its listing: the injection still carries — judged by the structured exit, never by the prose', async () => {
  const stage = await throwaway('superworker-instruction-context-')
  const reworded = mkdtempSync(join(tmpdir(), 'superworker-reworded-plugins-'))
  try {
    await say(stage, 'a constraint whose listing head was reworded underneath it')
    /* A copy of the shipped plugin with its listing head reworded — what a copy-edit or a
     * localization does. The old judgment matched that English sentence verbatim, so this change
     * zeroed the injection silently; the mark is the plugin's own `--json` view of the same read,
     * so its words cannot decide the listing any more. */
    cpSync(join(shippedPluginsDir(), 'instruction'), join(reworded, 'instruction'), { recursive: true })
    const commands = join(reworded, 'instruction', 'tools', 'commands.mjs')
    writeFileSync(
      commands,
      readFileSync(commands, 'utf8').replace(
        'This project has ${visible.length} instruction(s) visible from this step:',
        'From where you stand, ${visible.length} standing instruction(s) apply:',
      ),
      'utf8',
    )

    const io = { root: stage.root, pluginsDir: reworded }
    const view = await answer(instructionListArgv(stage.root), io)
    assert.doesNotMatch(view.stdout, /^This project has /mu, 'the rewording really landed')
    assert.match(view.stdout, /^From where you stand, 1 standing instruction\(s\) apply:$/mu)
    const [mark, recheck] = await markTwice(stage.root, io)

    const carried = instructionTextViewOf(view, mark, recheck)
    assert.equal(carried, view.stdout.replace(/\n+$/u, ''), 'the reworded listing is carried byte for byte')
    assert.ok(carried.includes('a constraint whose listing head was reworded underneath it'), 'the sentence rides as it was written')
  } finally {
    stage.done()
    rmSync(reworded, { recursive: true, force: true })
  }
})

test('disabling the instruction plugin silences instruction context injection even when injectInstructions is true', async () => {
  const stage = await throwaway('superworker-instruction-context-')
  try {
    await say(stage, 'a constraint that stays silent when instruction plugin is disabled')
    markSuperworkerVerbRun('s1')
    const { ctx, registered, assemble } = contextWithPrompt(stage.root)
    const off = installInstructionContext(ctx, {
      [PANEL_PREF_FIELDS.injectInstructions]: true,
      [PANEL_PREF_FIELDS.disabledPlugins]: ['instruction'],
    })
    try {
      const patched = await assemble(freshAssembly())
      assert.equal(patched.contexts[0].text, '')
      assert.equal(registered[0].text({ agent: { id: 's1' } }), '')
    } finally {
      off()
    }
  } finally {
    stage.done()
  }
})

/* ---- the preset notice: one fixed sentence, carried only when the standing says a difference ---- */

/** The machine layer's starter word, written the way a person writes it (the pinned home's own config). */
function machineStarter(home, preset) {
  mkdirSync(join(home, '.superworker'), { recursive: true })
  writeFileSync(join(home, '.superworker', 'config.json'), JSON.stringify({ starter_preset: preset }), 'utf8')
}

test('the injected sentence is the spec\'s own fixed wording, byte for byte', () => {
  assert.equal(
    PRESET_DIFFERENCE_NOTICE,
    "Workspace preset fields differ from the global starter preset; this session follows the workspace's .superworker/config.json.",
    'the sentence is pinned whole — punctuation and all, never reworded, never localized here',
  )
})

test('a differing project carries the sentence; the same fact answers the pure judgment', async () => {
  /* The pin comes before the fixture: `ledger.init` lands the machine layer's starter preset into the
   * newborn project config, so a project created against the developer's own home would be born on
   * whatever that home names and the difference this case is about would not be the one on the page. */
  const home = pinHome(['SUPERWORKER_HOME_DIR'], 'superworker-instruction-home-')
  const stage = await throwaway('superworker-instruction-context-')
  try {
    /* The project was born on the code preset; the machine layer now names general — the difference
     * the notice exists for, judged by the engine's own standing read. */
    machineStarter(home.home, 'general')
    const standing = await starterPresetStanding(stage.root)
    assert.equal(standing.differsFromGlobal, true, 'the fixture really stands in the differing shape')

    assert.equal(await presetNoticeTextOf(stage.root), PRESET_DIFFERENCE_NOTICE, 'the read carries the sentence whole')
    assert.equal(presetNoticeOf(standing), PRESET_DIFFERENCE_NOTICE, 'the judgment is the same sentence from the same fact')
  } finally {
    home.restore()
    stage.done()
  }
})

test('a matching project carries no notice: no difference, not one byte', async () => {
  const home = pinHome(['SUPERWORKER_HOME_DIR'], 'superworker-instruction-home-')
  const stage = await throwaway('superworker-instruction-context-')
  try {
    /* No machine config at all: the factory starter is in force, and the project states that same
     * preset whole — the ordinary newborn workspace. */
    assert.equal(await presetNoticeTextOf(stage.root), '')
  } finally {
    home.restore()
    stage.done()
  }
})

test('the notice rides its own contribution: a disabled listing plugin silences the listing, never the notice', async () => {
  const home = pinHome(['SUPERWORKER_HOME_DIR'], 'superworker-instruction-home-')
  const stage = await throwaway('superworker-instruction-context-')
  try {
    machineStarter(home.home, 'general')
    const { ctx, registered, assemble } = contextWithPrompt(stage.root)
    const off = installInstructionContext(ctx, {
      [PANEL_PREF_FIELDS.injectInstructions]: true,
      [PANEL_PREF_FIELDS.disabledPlugins]: ['instruction'],
    })
    try {
      const patched = await assemble(freshAssembly())
      assert.equal(patched.contexts[0].text, '', 'the listing is the plugin\'s word: a disabled plugin silences it')
      assert.equal(patched.contexts[1].text, PRESET_DIFFERENCE_NOTICE, 'the notice is this workspace\'s own fact: it rides anyway')
      const notice = registered.find((one) => one.name === PRESET_CONTEXT_NAME)
      assert.equal(notice.text({ agent: { id: 's1' } }), PRESET_DIFFERENCE_NOTICE, 'admission re-reads the same sentence')
    } finally {
      off()
    }
  } finally {
    home.restore()
    stage.done()
  }
})

test('a workspace with no record directory carries no listing and no notice through a whole assembly', async () => {
  const bare = mkdtempSync(join(tmpdir(), 'superworker-instruction-bare-'))
  try {
    /* The raw standing read still answers — the engine's own tolerance for a config that states
     * nothing — but the injection's record gate empties both contributions before any byte reaches
     * a workspace that holds no record at all. That gate is the boundary this case pins. */
    const { ctx, assemble } = contextWithPrompt(bare)
    const off = installInstructionContext(ctx, {})
    try {
      const patched = await assemble(freshAssembly())
      assert.equal(patched.contexts[0].text, '', 'no record directory, no listing in the step')
      assert.equal(patched.contexts[1].text, '', 'and no notice either: the gate is one gate for both')
    } finally {
      off()
    }
  } finally {
    rmSync(bare, { recursive: true, force: true })
  }
})

test('the panel switch off silences both contributions', async () => {
  /* Pinned before the fixture, same as the notice cases above: otherwise the project is born on this
   * machine's starter preset and the notice it is supposed to have would be absent for that reason
   * rather than because the panel switch silenced it. */
  const home = pinHome(['SUPERWORKER_HOME_DIR'], 'superworker-instruction-home-')
  const stage = await throwaway('superworker-instruction-context-')
  try {
    machineStarter(home.home, 'general')
    const { ctx, assemble } = contextWithPrompt(stage.root)
    const off = installInstructionContext(ctx, { [PANEL_PREF_FIELDS.injectInstructions]: false })
    try {
      const patched = await assemble(freshAssembly())
      assert.equal(patched.contexts[0].text, '', 'the panel switch off silences the listing')
      assert.equal(patched.contexts[1].text, '', 'and the notice with it: one switch governs both workspace facts')
    } finally {
      off()
    }
  } finally {
    home.restore()
    stage.done()
  }
})

test('patching by name touches only its own contribution', () => {
  const assembly = {
    sections: [],
    contexts: [
      { name: INSTRUCTION_CONTEXT_NAME, text: 'old listing' },
      { name: PRESET_CONTEXT_NAME, text: 'old notice' },
      { name: 'other', text: 'x' },
    ],
    tools: [],
    variables: {},
  }
  const patched = withPresetNotice(withInstructionText(assembly, 'new listing'), 'new notice')
  assert.deepEqual(patched.contexts.map((one) => one.text), ['new listing', 'new notice', 'x'], 'each patch lands on its own name')
  assert.deepEqual(assembly.contexts.map((one) => one.text), ['old listing', 'old notice', 'x'], 'the assembly is not mutated in place')

  const foreign = { sections: [], contexts: [{ name: 'working-directory:current', text: 'here' }], tools: [], variables: {} }
  assert.equal(withPresetNotice(foreign, 'anything'), foreign, 'an assembly without this contribution is handed back untouched')
})

test('presetNoticeOf stays silent when project config is unreadable', () => {
  assert.equal(
    presetNoticeOf({
      globalPreset: 'general',
      projectPreset: null,
      differsFromGlobal: true,
      missingCode: true,
      configUnreadable: true,
    }),
    '',
  )
})