/* The agent-facing `superworker` tool and its wake: one registry included once in the plugin's own
 * context (the registry's global layer), and one per-agent set that decides who inherits it. The
 * question is the fact this line has always read — the workspace holds a `.superworker/` record, or
 * a recognizable record directory under the old name (which is what keeps `migrate` reachable) —
 * plus the two triggers that speak for an agent: a successful load through the `skill` tool, and a
 * user's `/sw-*` invocation claimed for a step.
 *
 * - **never declared**: offering is not a trigger. An unrelated tool's settled call, a failed
 *   skill load and a `/some-skill` invocation arm nothing, and the agent's request carries nothing.
 * - **one inclusion, before any agent**: the source is in the registry the moment the line applies,
 *   so a session's *first* step is judged like every other one — through `agent/created`.
 * - **re-read where a step can still see it**: a record that appears or goes away between two turns
 *   is carried (or dropped) by the next turn's claim, and by the settle of a skill load.
 * - **the two triggers land where the host already knows**: a `/sw-*` claim happens inside the step
 *   proposal, before that step's tools are resolved, so it speaks for the request that carries the
 *   skill's instructions — and it is the *user's* message that carries the gesture, read out of its
 *   text the same way the host's skill plugin reads it (the message naming the skill in its `source`
 *   is the body that plugin injects later); a `skill` tool result settles after the request went
 *   out, so it speaks for the next one.
 * - **total**: a reading that throws answers "no" rather than failing somebody else's step or
 *   create, and a registry that cannot include is never handed a registration every agent would see.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { LEGACY_DIR_NAME, isRecognizableLegacyRecord, answer, open } from 'superworker-core'
import { apply } from '../src/host/index.ts'
import { executorOf } from '../src/host/executor.ts'
import { TOOL_NAME, argvOf, defineSuperworkerTool } from '../src/host/tool.ts'
import { instructionContextTextOf } from '../src/host/instruction-context.ts'
import { hasPipelineRecord, installToolWake, offersTool } from '../src/host/wake.ts'
import { shippedPluginsDir } from '../src/host/skill-paths.ts'
import { pinHome } from './helpers/env.mjs'
import { gitIn } from './helpers/git.mjs'
import { fakeContext } from './helpers/host-context.mjs'
import { layRecordTree } from './helpers/record-layout.mjs'
import { configOnDisk, project as throwaway } from './helpers/superworker-project.mjs'
import { SLOW } from './helpers/slow.mjs'

/**
 * The host face a wake reads: the context, and the opener seam a word that opens a session travels
 * through. Production hands the same pair (`index.ts` passes the tracked seam the relay uses).
 */
function toolHost(ctx) {
  return { ctx, executorOf: (sessionId, root) => executorOf(ctx, sessionId, root) }
}

/* Loading this line places the shipped skills into the DSH skill root; the root these
 * cases would write into is pinned to a temp home here, never the machine's own. */
const pinned = pinHome(['DSH_HOME'], 'superworker-tool-home-')
test.after(pinned.restore)

/**
 * A stand-in host context: the services by name, an event bus, a gating tool registry, and the
 * effects it collected. `options.cwd` is the cwd every live session's header carries;
 * `options.live` is a session id → record map a case can mutate (to move a workspace under a
 * running session); omitting both stands in for a session with no cwd at all, where the sandbox
 * root answers.
 */
const context = (options = {}) => fakeContext({
  sessionCwd: options.cwd,
  live: options.live,
  sandboxRoot: 'C:\\tool-root',
  bus: true,
  tools: true,
  logger: true,
  provide: true,
  effect: true,
  /* The live agents an opener already created: `agents.list()` is what the load-time sweep reads. */
  services: options.agents === undefined ? {} : { agents: { list: () => options.agents } },
})

/** One agent as the condition reads it: the identity, and whatever the session service says of it. */
const agentOf = (id = 'agent-1') => ({ id })

/** The host's own road for a new session, and the only one that reaches the wake before a step. */
function createAgent(events, agent) {
  events.emit('agent/created', { agent })
}

/** The tool names this agent's step carries, asked through the host's own rule. */
function stepToolsOf(ctx, agent) {
  return ctx.tools.getAll(agent).map((definition) => definition.name)
}

/** The tool as the unscoped view lists it — every registered tool, whatever agent may see it. */
const toolOf = (ctx) => ctx.tools.getAll()[0]

/** Settle one tool call through every `tools/post-execute` listener the context holds. */
async function firePostExecute(events, exec, result) {
  for (const listener of events.listenersOf('tools/post-execute')) {
    await listener(exec, result, async () => ({ kind: 'accept' }))
  }
}

/** Claim one message for a step: the loop does this before the step's tools are resolved. */
function claimMessage(events, agent, source, text) {
  const message = text === undefined ? { source } : { source, content: [{ type: 'text', text }] }
  events.emit('agent/inbox/claimed', { agent, message, turn: 1 })
}

test('One inclusion, made before any agent exists: the source is in the registry the moment the line applies, and no agent has it yet', () => {
  const { ctx } = context()
  apply(ctx)

  assert.equal(ctx.tools.includes.length, 1, 'included once, globally — not once per agent')
  assert.equal(ctx.tools.entries.length, 0, 'and nothing is registered unconditionally, which would reach every agent')
  assert.equal(toolOf(ctx).name, TOOL_NAME, 'the unscoped view lists it, so tool order and restrictions can name it')
  assert.deepEqual(stepToolsOf(ctx, agentOf()), [], 'as a per-agent set it reaches nobody until an agent is offered it')
})

test('Never declared: an unrelated tool call, a failed skill load, another skill name — the step carries nothing', async () => {
  const { ctx, events } = context()
  apply(ctx)
  const agent = agentOf()
  createAgent(events, agent)

  await firePostExecute(events, { name: 'bash', agent }, { isError: false })
  await firePostExecute(events, { name: 'skill', agent }, { isError: true })
  claimMessage(events, agent, { kind: 'user' }, '/some-skill list')
  claimMessage(events, agent, { kind: 'user' }, 'see /usr/bin and 5/8 for details')

  assert.deepEqual(stepToolsOf(ctx, agent), [], 'no trigger spoke for this agent, so its request carries nothing')
})

test('The fact wake: a workspace holding .superworker carries the tool on the first step, with no trigger at all', async () => {
  const root = mkdtempSync(join(tmpdir(), 'superworker-workspace-'))
  mkdirSync(join(root, '.superworker'), { recursive: true })
  try {
    const { ctx, events } = context({ cwd: root })
    apply(ctx)
    const agent = agentOf()
    createAgent(events, agent)

    assert.deepEqual(stepToolsOf(ctx, agent), [TOOL_NAME], 'the first request of a session already carries it')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('A user\'s /sw-* invocation is claimed before the step resolves, so the same request carries the tool — even with no record', async () => {
  const { ctx, events } = context()
  apply(ctx)

  /* The user's own message: an ordinary `user` message whose text carries the `/sw-*` gesture —
   * the same token the host's skill plugin reads to decide to inject the skill's body. */
  const asked = agentOf('agent-sw')
  createAgent(events, asked)
  claimMessage(events, asked, { kind: 'user' }, '/sw-route 帮我把这个需求谈成一个节点')
  assert.deepEqual(stepToolsOf(ctx, asked), [TOOL_NAME], 'the request that carries the skill\'s instructions carries the tool')

  /* A host that names the skill in the source instead of the text is not missed either. */
  const structured = agentOf('agent-structured')
  createAgent(events, structured)
  claimMessage(events, structured, { kind: 'skill-invocation', name: 'sw-conduct' })
  assert.deepEqual(stepToolsOf(ctx, structured), [TOOL_NAME])

  const other = agentOf('agent-quiet')
  createAgent(events, other)
  assert.deepEqual(stepToolsOf(ctx, other), [], 'the mark is per agent, not per line')
})

test('A skill the model loads settles after the request went out: that request keeps nothing, the next one carries it', async () => {
  const { ctx, events } = context()
  apply(ctx)
  const agent = agentOf()
  createAgent(events, agent)

  assert.deepEqual(stepToolsOf(ctx, agent), [], 'the step that carried the skill call was resolved without the tool')
  await firePostExecute(events, { name: 'skill', agent }, { isError: false })
  assert.deepEqual(stepToolsOf(ctx, agent), [TOOL_NAME], 'the next request carries it, beside the skill\'s answer')
})

test('Re-read where a step can still see it: no record means no declaration, a record that appears reaches the next turn, and walking out takes it away', async () => {
  const root = mkdtempSync(join(tmpdir(), 'superworker-workspace-'))
  const elsewhere = mkdtempSync(join(tmpdir(), 'superworker-elsewhere-'))
  const live = { 'agent-1': { header: { cwd: root } } }
  try {
    const { ctx, events } = context({ live })
    apply(ctx)
    const agent = agentOf()
    createAgent(events, agent)

    assert.equal(hasPipelineRecord(root), false)
    assert.deepEqual(stepToolsOf(ctx, agent), [], 'an unrelated workspace gets not one byte more')

    mkdirSync(join(root, '.superworker'), { recursive: true })
    assert.equal(hasPipelineRecord(root), true)
    claimMessage(events, agent, { kind: 'user' }, 'carry on')
    assert.deepEqual(stepToolsOf(ctx, agent), [TOOL_NAME], 'once the record appears, the next turn carries it')

    live['agent-1'].header.cwd = elsewhere
    claimMessage(events, agent, { kind: 'user' }, 'carry on')
    assert.deepEqual(stepToolsOf(ctx, agent), [], 'the session walked out: the tool goes with the workspace')
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(elsewhere, { recursive: true, force: true })
  }
})

test('Fact wake, the old directory: an unmigrated workspace still carries the tool, a same-named stranger does not', async () => {
  const root = mkdtempSync(join(tmpdir(), 'superworker-workspace-'))
  /* The old directory counts only when `init` laid it down — the same two marks every record
   * directory carries — because that recognition is what makes `migrate` and `doctor` reachable
   * in a workspace that has not moved yet: the tool is the only road to them. The control line
   * ties the fixture to the engine's own recognition reading, so the day a third mark lands
   * this case fails loudly here instead of arming on somebody else's directory. */
  mkdirSync(join(root, LEGACY_DIR_NAME), { recursive: true })
  try {
    const { ctx, events } = context({ cwd: root })
    apply(ctx)
    const agent = agentOf()
    createAgent(events, agent)

    assert.equal(hasPipelineRecord(root), false, 'an unrecognized old directory is somebody else\'s: it counts as nothing')
    assert.deepEqual(stepToolsOf(ctx, agent), [], 'no recognizable record, no declaration')

    writeFileSync(join(root, LEGACY_DIR_NAME, '.gitignore'), '', 'utf8')
    writeFileSync(join(root, LEGACY_DIR_NAME, '.gitattributes'), '', 'utf8')
    assert.ok(isRecognizableLegacyRecord(root), 'the fixture is now one the engine recognizes')
    assert.equal(hasPipelineRecord(root), true, 'the old directory alone is a fact that offers the tool')
    claimMessage(events, agent, { kind: 'user' }, 'carry on')
    assert.deepEqual(stepToolsOf(ctx, agent), [TOOL_NAME], 'an unmigrated workspace gets the tool, so it reaches migrate')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('A session working in a linked worktree reads the record where it is: the main tree\'s, not the checkout\'s own empty root', { skip: !SLOW }, async () => {
  /* `fork` mode runs a node's work sessions in their own worktrees, and such a checkout carries no
   * `.superworker/` of its own — the record stays in the main tree. The worktree here is made by git
   * itself, so the `.git` pointer the resolution reads is the one git really writes. The gate has to
   * resolve that pointer before looking, exactly as the assembly layer's record gate does; asked of
   * the raw session root it answered "no" for every worktree session, and the tool never woke. */
  const main = mkdtempSync(join(tmpdir(), 'superworker-tool-main-'))
  const holder = mkdtempSync(join(tmpdir(), 'superworker-tool-wt-'))
  const worktree = join(holder, 'tree')
  try {
    await gitIn(main, 'init', '-b', 'main')
    await gitIn(main, 'config', 'core.autocrlf', 'false')
    writeFileSync(join(main, 'seed.md'), '# seed\n', 'utf8')
    await gitIn(main, 'add', '-A')
    await gitIn(main, 'commit', '-m', 'seed', '--no-gpg-sign')
    await gitIn(main, 'worktree', 'add', worktree, '-b', 'side')

    assert.equal(existsSync(join(worktree, '.superworker')), false, 'the checkout carries no record of its own')
    assert.equal(statSync(join(worktree, '.git')).isFile(), true, 'git made this a linked worktree')

    const { ctx, events } = context({ cwd: worktree })
    apply(ctx)
    const agent = agentOf()
    createAgent(events, agent)

    assert.equal(hasPipelineRecord(main), false, 'the main tree holds no record yet either')
    assert.equal(hasPipelineRecord(worktree), false, 'a checkout of a recordless main tree is no record')
    assert.equal(offersTool(ctx, agent), false)
    assert.deepEqual(stepToolsOf(ctx, agent), [], 'and its request carries nothing')

    mkdirSync(join(main, '.superworker'), { recursive: true })
    assert.equal(hasPipelineRecord(main), true, 'the record is the main tree\'s own')
    assert.equal(hasPipelineRecord(worktree), true, 'the checkout resolves to it instead of reading its own empty root')
    assert.equal(offersTool(ctx, agent), true)
    claimMessage(events, agent, { kind: 'user' }, 'carry on')
    assert.deepEqual(stepToolsOf(ctx, agent), [TOOL_NAME], 'so the worktree session gets the tool the main tree earns')
  } finally {
    rmSync(holder, { recursive: true, force: true })
    rmSync(main, { recursive: true, force: true })
  }
})

test('The condition is total: an unreadable session and a missing agent answer no, they never fail the step', () => {
  const { ctx } = context()
  /* The answer is written into a per-agent set, and a throw on that road would surface inside
   * another plugin's create or step — so every way of not knowing answers "no" here instead. */
  const broken = { ...ctx, sessions: { get() { throw new Error('the session is gone') } } }
  assert.equal(offersTool(broken, { id: 'agent-1' }), false)
  assert.equal(offersTool(ctx, undefined), false)
  assert.equal(offersTool(ctx, { id: 'agent-unknown' }), false, 'no cwd, no record: the sandbox root answers nothing')
})

test('A step with nothing to place gets no root: the sandbox policy root does not stand in for a missing identity', async () => {
  /* The two facts this door reads before it asks anything are the step's own cwd and its identity. A
   * step carrying neither is not a step this line can place, so the answer is "no" — even when the
   * sandbox policy's root *would* have a record and the other doors (the injection's provider, the
   * gateway) would happily answer it. That difference is the seam's `sessionless: 'none'` field.
   *
   * It is a reading of its own because the branch is otherwise invisible: a fixture whose sandbox root
   * holds no record cannot tell "did not fall through" from "fell through and found nothing". Here the
   * sandbox root carries one, so a door that fell through would say yes. */
  const root = mkdtempSync(join(tmpdir(), 'superworker-workspace-'))
  mkdirSync(join(root, '.superworker'), { recursive: true })
  try {
    /* One root for both faces, so the sandbox policy really does name the record tree. */
    const { ctx } = fakeContext({ sandboxRoot: root, bus: true, tools: true, provide: true, effect: true })
    apply(ctx)
    assert.equal(hasPipelineRecord(root), true, 'the sandbox root really carries a record')
    /* An agent with an identity: the live store knows no such session, so the order goes on to the
     * sandbox root and finds it. */
    assert.equal(offersTool(ctx, { id: 'agent-1' }), true, 'an identified step reaches the sandbox root')
    /* No identity and no cwd: not placeable, whatever the sandbox root holds. */
    assert.equal(offersTool(ctx, { id: undefined }), false, 'a step with no identity must not borrow the sandbox root')
    assert.equal(offersTool(ctx, {}), false, 'a step carrying neither fact must not borrow the sandbox root')
    assert.equal(offersTool(ctx, { session: { header: { cwd: '' } } }), false, 'an empty cwd names nothing here either')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('A registry that cannot include is left alone, out loud: no registration is made, since one would reach every agent', () => {
  const { ctx, warnings } = context()
  let registered = false
  /* The capability line the wake reads: a registry answering no `include` (DSH 0.2's executor-era
   * shape) can only be handed a global registration, which is exactly what must not happen. */
  ctx.tools = { register() { registered = true; return () => undefined } }
  installToolWake(toolHost(ctx))
  assert.equal(registered, false, 'an unincludable registry is never handed a tool every agent would see')
  assert.ok(warnings.some((line) => line.includes('no tool-registry inclusion')), 'and the absence is said once, not swallowed')
})

test('The tool\'s shape: name, parameters and output are all the declared surface', () => {
  const { ctx } = context()
  apply(ctx)

  const tool = toolOf(ctx)
  assert.equal(tool.name, TOOL_NAME)
  assert.deepEqual(Object.keys(tool.parameters.properties ?? {}), ['word', 'args', 'help', 'cwd'])
  assert.deepEqual(tool.parameters.required, undefined, 'no required parameters: word names are not enumerated')
  assert.deepEqual(Object.keys(tool.output.schema.properties ?? {}), ['code', 'stdout', 'stderr'])
})

test('An optional cwd answers at that absolute workspace root: reads, init and plan all land there', async () => {
  const sessionStage = await throwaway('superworker-tool-cwd-session-')
  const bare = mkdtempSync(join(tmpdir(), 'superworker-tool-cwd-bare-'))
  const target = mkdtempSync(join(tmpdir(), 'superworker-tool-cwd-target-'))
  try {
    await open(sessionStage.root).ledger.dag.add({ title: 'session node' })
    layRecordTree(target, {
      nodes: { 'n-1': { status: 'todo', title: 'target node', mode: 'auto', dependencies: [] } },
      cycles: [{ id: 'c-1', holding: [{ id: 'n-1', since: '2026-10-18T00:00:00Z' }], path: [] }],
      prompts: [{ cycle: 'c-1', node: 'n-1', text: '/sw-conduct n-1 [pipeline]\n' }],
    })

    const { ctx } = context({ cwd: sessionStage.root })
    apply(ctx)
    const tool = toolOf(ctx)
    const agent = { id: 'agent-cwd-valid' }

    const listed = await tool.execute({ word: 'dag', args: ['list'], cwd: target }, { agent })
    assert.equal(listed.code, 0, listed.stderr)
    assert.match(listed.stdout, /target node/u, 'the read did not land on the target workspace')
    assert.doesNotMatch(listed.stdout, /session node/u, 'the read fell back to the session workspace')

    const planned = await tool.execute({ word: 'plan', cwd: target }, { agent })
    assert.equal(planned.code, 0, planned.stderr)
    assert.match(planned.stdout, /target node/u, 'the plan was not read off the target workspace')

    const inited = await tool.execute({ word: 'init', cwd: bare }, { agent })
    assert.equal(inited.code, 0, inited.stderr)
    assert.ok(existsSync(join(bare, '.superworker', 'config.json')), 'init did not lay the record down in the target workspace')
    assert.ok(existsSync(join(bare, '.superworker', 'meta')), 'the target workspace carries no record directories')
  } finally {
    sessionStage.done()
    rmSync(bare, { recursive: true, force: true })
    rmSync(target, { recursive: true, force: true })
  }
})

test('A cwd reaches the opener seam: advance opens at the target root, not the session workspace', async () => {
  const sessionStage = await throwaway('superworker-tool-cwd-advance-session-')
  const target = mkdtempSync(join(tmpdir(), 'superworker-tool-cwd-advance-target-'))
  try {
    layRecordTree(target, {
      nodes: { 'n-1': { status: 'todo', title: 'target node', mode: 'auto', dependencies: [] } },
      cycles: [{ id: 'c-1', holding: [{ id: 'n-1', since: '2026-10-18T00:00:00Z' }], path: [] }],
      prompts: [{ cycle: 'c-1', node: 'n-1', text: '/sw-conduct n-1 [pipeline]\n' }],
    })
    const { ctx } = context({ cwd: sessionStage.root })
    const opened = []
    const tool = defineSuperworkerTool({
      ...toolHost(ctx),
      executorOf: (sessionId, root) => {
        opened.push({ sessionId, root })
        return { dispatch: async () => ({ host: 'dsh', sessionId: 'session-cross-target' }) }
      },
    })
    const agent = { id: 'agent-cwd-advance' }

    const said = await tool.execute({ word: 'advance', cwd: target }, { agent })
    assert.equal(said.code, 0, said.stderr)
    assert.ok(opened.length > 0, 'the advance never asked for an executor')
    assert.ok(opened.every((call) => call.root === target), `the executor was handed another root: ${JSON.stringify(opened)}`)
    assert.ok(opened.every((call) => call.sessionId === agent.id), 'the executor was handed another session identity')
    assert.ok(
      existsSync(join(target, '.superworker', 'meta', 'launch', 'c-1', 'n-1', 'started')),
      'advance did not claim the cell in the target workspace',
    )
    assert.ok(
      !existsSync(join(sessionStage.root, '.superworker', 'meta', 'launch', 'c-1', 'n-1', 'started')),
      'advance claimed a cell in the session workspace',
    )
  } finally {
    sessionStage.done()
    rmSync(target, { recursive: true, force: true })
  }
})

test('An invalid cwd is refused with code 2, never falling back to the session workspace', async () => {
  const sessionRoot = mkdtempSync(join(tmpdir(), 'superworker-tool-cwd-invalid-'))
  const file = join(sessionRoot, 'a-file.txt')
  writeFileSync(file, 'not a directory\n', 'utf8')
  try {
    const { ctx } = context({ cwd: sessionRoot })
    apply(ctx)
    const tool = toolOf(ctx)
    const agent = { id: 'agent-bad-cwd' }
    const shapes = [
      42,
      null,
      {},
      [],
      '',
      '   ',
      '.',
      'relative/path',
      join(sessionRoot, 'missing-dir'),
      file,
      join(sessionRoot, 'missing-dir', 'child'),
    ]

    for (const cwd of shapes) {
      const said = await tool.execute({ word: 'init', cwd }, { agent })
      assert.equal(said.code, 2, `cwd ${JSON.stringify(cwd)} was not refused: ${said.stdout}${said.stderr}`)
      assert.equal(said.stdout, '', `cwd ${JSON.stringify(cwd)} answered on stdout`)
      assert.ok(said.stderr.trim().length > 0, `cwd ${JSON.stringify(cwd)} gave no reason`)
    }

    const helped = await tool.execute({ help: true, cwd: 'relative/path' }, { agent })
    assert.equal(helped.code, 2, 'help:true silently ignored an invalid cwd')
    assert.equal(existsSync(join(sessionRoot, '.superworker')), false, 'an invalid cwd wrote into the session workspace')
    assert.equal(readFileSync(file, 'utf8'), 'not a directory\n', 'an invalid cwd touched the file it was handed')
  } finally {
    rmSync(sessionRoot, { recursive: true, force: true })
  }
})

test('A cross-workspace call isolates the calling session\'s side effects, while the target still writes', async () => {
  const caller = await throwaway('superworker-tool-cwd-caller-')
  const target = await throwaway('superworker-tool-cwd-isolation-')
  try {
    const globalRule = 'a global rule in the target workspace'
    const added = await answer(['instruction', 'add', '--scope', 'global', '--text', globalRule], {
      root: target.root,
      pluginsDir: shippedPluginsDir(),
    })
    assert.equal(added.code, 0, added.stderr)

    const { ctx } = context({ cwd: caller.root })
    const landed = []
    const tool = defineSuperworkerTool({
      ...toolHost(ctx),
      onConfigWrite: (argv) => landed.push([...argv]),
    })
    const agent = { id: 'agent-cross-cwd' }

    const created = await tool.execute({ word: 'cycle', args: ['create', 'c-cross'], cwd: target.root }, { agent })
    assert.equal(created.code, 0, created.stderr)
    assert.equal(
      existsSync(join(target.root, '.superworker', 'meta', 'routes', 'c-cross.json')),
      false,
      'a cross-workspace create anchored the line to the calling session',
    )
    assert.equal(
      existsSync(join(caller.root, '.superworker', 'meta', 'routes', 'c-cross.json')),
      false,
      'the cross-workspace create wrote into the calling session\'s workspace',
    )

    const config = await tool.execute({ word: 'config', args: ['set', 'code', 'off'], cwd: target.root }, { agent })
    assert.equal(config.code, 0, config.stderr)
    assert.deepEqual(landed, [], 'a cross-workspace config write refreshed the calling session\'s skills')
    assert.equal(configOnDisk(target.root).code, 'off', 'the target workspace did not receive the config write')

    const run = await tool.execute({ word: 'instruction', args: ['list'], cwd: target.root }, { agent })
    assert.equal(run.code, 0, run.stderr)
    assert.equal(
      await instructionContextTextOf(target.root, agent.id),
      '',
      'a cross-workspace verb marked the calling session as having walked into the pipeline',
    )
  } finally {
    caller.done()
    target.done()
  }
})

test('A cwd naming the session workspace itself is not cross-workspace, however it is spelled', async () => {
  const stage = await throwaway('superworker-tool-cwd-equivalent-')
  try {
    const globalRule = 'a rule for the equivalent cwd'
    const added = await answer(['instruction', 'add', '--scope', 'global', '--text', globalRule], {
      root: stage.root,
      pluginsDir: shippedPluginsDir(),
    })
    assert.equal(added.code, 0, added.stderr)

    const { ctx } = context({ cwd: stage.root })
    const landed = []
    const tool = defineSuperworkerTool({
      ...toolHost(ctx),
      onConfigWrite: (argv) => landed.push([...argv]),
    })
    const agent = { id: 'agent-equivalent-cwd' }
    const forms = [`${stage.root}${sep}`, `${stage.root}${sep}.`]
    if (process.platform === 'win32') forms.push(stage.root.toUpperCase())

    for (const [index, cwd] of forms.entries()) {
      const id = `c-equivalent-${index}`
      const created = await tool.execute({ word: 'cycle', args: ['create', id], cwd }, { agent })
      assert.equal(created.code, 0, created.stderr)
      const anchor = JSON.parse(readFileSync(join(stage.root, '.superworker', 'meta', 'routes', `${id}.json`), 'utf8'))
      assert.equal(anchor.session, agent.id, `cwd ${JSON.stringify(cwd)} was treated as cross-workspace`)

      const run = await tool.execute({ word: 'instruction', args: ['list'], cwd }, { agent })
      assert.equal(run.code, 0, run.stderr)
    }

    assert.ok(
      (await instructionContextTextOf(stage.root, agent.id)).includes(globalRule),
      'a same-workspace verb did not mark the calling session',
    )

    const config = await tool.execute({ word: 'config', args: ['set', 'code', 'off'], cwd: forms[0] }, { agent })
    assert.equal(config.code, 0, config.stderr)
    assert.deepEqual(landed, [['config', 'set', 'code', 'off']], 'a same-workspace config write did not refresh the session')
  } finally {
    stage.done()
  }
})

test('The tool\'s four layers of help: argv is composed from word / args / help, help adds to args, the words layer answers itself', async () => {
  assert.deepEqual(argvOf({}), ['help'])
  assert.deepEqual(argvOf({ help: true }), ['help'])
  assert.deepEqual(argvOf({ word: 'next' }), ['next'])
  assert.deepEqual(argvOf({ help: true, word: 'next' }), ['next', '--help'])
  assert.deepEqual(argvOf({ help: true, word: 'dag', args: ['list'] }), ['dag', 'list', '--help'])
  // args already end with --help: keep the caller's spelling, append no second one.
  assert.deepEqual(argvOf({ help: true, word: 'issue', args: ['status', '--help'] }), ['issue', 'status', '--help'])
  // --help not at the end: leave it in place and add one at the end — the words layer reads only the trailing
  // one as a help ask, and the middle one does not count when finding the group's verb.
  assert.deepEqual(argvOf({ help: true, word: 'dag', args: ['--help', 'list'] }), ['dag', '--help', 'list', '--help'])
  assert.deepEqual(argvOf({ word: 'dag', args: ['list'] }), ['dag', 'list'])

  const { ctx } = context()
  apply(ctx)
  const answer = await toolOf(ctx).execute({ help: true }, { agent: agentOf() })
  assert.equal(answer.code, 0, answer.stderr)
  assert.match(answer.stdout, /superworker -- the agent pipeline/u, 'asked empty-handed, it answers the whole index')
})

test('A real verb run is the session walking in: help never marks it, a run does', async () => {
  /* The account's globals reach a session with no line of its own only from its first real verb on.
   * The walk-in happens here — the tool's own execute path, where the calling session is known — and
   * the effect is read at the same door the injection reads: the carried text for that session. */
  const stage = await throwaway('superworker-tool-walkin-')
  try {
    const io = { root: stage.root, pluginsDir: shippedPluginsDir() }
    const said = await answer(['instruction', 'add', '--scope', 'global', '--text', 'a rule the whole project counts by'], io)
    assert.equal(said.code, 0, said.stderr)

    const { ctx } = context({ cwd: stage.root })
    apply(ctx)
    const tool = toolOf(ctx)
    const agent = { id: 'agent-walkin' }

    // Before any call of its own, the session carries nothing — not even the standing rule.
    assert.equal(await instructionContextTextOf(stage.root, 'agent-walkin'), '')

    // Reading is not arriving: the index, a word's page, a line closed by a help flag — no mark.
    const index = await tool.execute({ help: true }, { agent })
    assert.equal(index.code, 0, index.stderr)
    const page = await tool.execute({ word: 'instruction', help: true }, { agent })
    assert.equal(page.code, 0, page.stderr)
    const closed = await tool.execute({ word: 'instruction', args: ['list', '--help'] }, { agent })
    assert.equal(closed.code, 0, closed.stderr)
    assert.equal(await instructionContextTextOf(stage.root, 'agent-walkin'), '', 'help answered three times, still not one byte')

    // The first real verb: `instruction list` runs, and from this call on the globals reach the
    // session's context.
    const run = await tool.execute({ word: 'instruction', args: ['list'] }, { agent })
    assert.equal(run.code, 0, run.stderr)
    const carried = await instructionContextTextOf(stage.root, 'agent-walkin')
    assert.ok(carried.includes('a rule the whole project counts by'), 'the standing rule reaches the session that walked in')

    // Another session that has not walked in still carries nothing: the mark is per session.
    assert.equal(await instructionContextTextOf(stage.root, 'agent-elsewhere'), '')
  } finally {
    stage.done()
  }
})

test('The tool hands its session identity to the words: the line the session creates anchors that session', async () => {
  /* The words that create or first bind a line note the caller's session as the line's route-session
   * anchor — the ground the acceptance-review rounds fork their round 1 from. The identity crosses as
   * `callerSession` on the handle this tool builds; the anchor on disk is the whole of that fact,
   * read back here through a real verb run. */
  const stage = await throwaway('superworker-tool-anchor-')
  try {
    const { ctx } = context({ cwd: stage.root })
    apply(ctx)
    const tool = toolOf(ctx)
    const said = await tool.execute({ word: 'cycle', args: ['create', 'c1'] }, { agent: { id: 'agent-router' } })
    assert.equal(said.code, 0, said.stderr)
    const anchor = JSON.parse(readFileSync(join(stage.root, '.superworker', 'meta', 'routes', 'c1.json'), 'utf8'))
    assert.equal(anchor.session, 'agent-router')
  } finally {
    stage.done()
  }
})

test('Unloading: the line\'s effects take both trigger lines back and drop the inclusion', async () => {
  const { ctx, events, effects } = context()
  apply(ctx)
  assert.equal(events.listenersOf('tools/post-execute').length, 1)
  assert.equal(events.listenersOf('agent/inbox/claimed').length, 1)
  assert.equal(events.listenersOf('agent/created').length, 1)
  assert.equal(ctx.tools.includes.length, 1)

  for (const dispose of effects) if (typeof dispose === 'function') dispose()
  assert.equal(events.listenersOf('tools/post-execute').length, 0, 'the post-execute line is gone')
  assert.equal(events.listenersOf('agent/inbox/claimed').length, 0, 'the claim line is gone')
  assert.equal(events.listenersOf('agent/created').length, 0, 'the create line is gone')
  assert.equal(ctx.tools.includes.length, 0, 'and the inclusion went with them')
  assert.deepEqual(ctx.tools.getAll(), [], 'leaving not one entry behind')
})

test('A landed config write reaches the skills provider\'s entry: a code write forwards its argv, a refused one and a non-config word say nothing', async () => {
  /* The catalog must follow a `code` flip the model makes through the tool without a restart. The
   * entry is wired by `apply` in production; here the hook is handed straight to the tool host, and
   * the assertion is on what a landed call forwards to it. */
  const stage = await throwaway('superworker-tool-config-write-')
  try {
    const { ctx } = context({ cwd: stage.root })
    const landed = []
    const tool = defineSuperworkerTool({ ...toolHost(ctx), onConfigWrite: (argv) => landed.push([...argv]) })
    const agent = { id: 'agent-config' }

    const run = await tool.execute({ word: 'config', args: ['set', 'code', 'off'] }, { agent })
    assert.equal(run.code, 0, run.stderr)
    assert.deepEqual(landed, [['config', 'set', 'code', 'off']], 'the landed config write did not reach the entry')

    /* A refused write changed nothing on the chain, so it says nothing. */
    const refused = await tool.execute({ word: 'config', args: ['set', 'worktree_mode', 'nonsense-word'] }, { agent })
    assert.notEqual(refused.code, 0, 'an invalid value was accepted')
    assert.deepEqual(landed, [['config', 'set', 'code', 'off']], 'a refused write reached the entry')

    /* A word that is not a settings line never reaches the entry, landed or not. */
    const index = await tool.execute({ help: true }, { agent })
    assert.equal(index.code, 0, index.stderr)
    assert.deepEqual(landed, [['config', 'set', 'code', 'off']], 'a non-config word reached the entry')
  } finally {
    stage.done()
  }
})
