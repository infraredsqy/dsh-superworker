/* The host half's native executor: locks in the facts an open must not miss.
 *
 * The open runs against stand-ins for the host's own services (the session side, the workspace
 * registry, the workspace files port, the event bus), so the cases here judge the flow, not a
 * deployment: the session is created under the workspace root and attached to that workspace when
 * the host carries one, the plan's launch prompt is the first instruction verbatim, the note is
 * written by the engine's writer, the open answers as soon as the session is out and never waits
 * for its round, a missing agent registry is refused with the piece named, and two opens aimed at
 * one workspace create their sessions one after another.
 *
 * The dispatch seam is judged here too: a request carrying `dryRun` answers a drill receipt and
 * opens nothing at all, while the same request without it still opens one session.
 *
 * The note lands on real disk (a temporary directory per case), because the write is the engine's
 * own fs action; the prompt is read through the port stand-in the other host tests share.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { executorOf, openConsultSession, openConductSession, openInitSession, openNodeSession, openRouteSession, openUnassignedSession } from '../src/host/executor.ts'
import { openDispatchSession } from '../src/host/dsh-adapter.ts'
import { UNASSIGNED_PROMPT } from 'superworker-core'
import { PER_ROOT_STATE_CAP } from '../src/host/bounded-map.ts'
import { canonicalRootOf } from '../src/host/seams.ts'
import { PANEL_PREF_DEFAULTS } from '../src/host/settings-fields.ts'
import { PROVIDER_NAME, listSkillsAt } from '../src/host/skills/provider.ts'
import { shippedPluginsDir } from '../src/host/skill-paths.ts'
import { fakeAgents } from './helpers/agents-registry.mjs'
import { aliasOf } from './helpers/disk-port.mjs'
import { pinHome } from './helpers/env.mjs'
import { PLAN_PROMPT, PLAN_PROMPT_LINE, noteOnDisk, promptPath } from './helpers/record-layout.mjs'
import { sharedOnce, tempRoot } from './helpers/stage.mjs'
import { defer, until, flush, drainFor } from './helpers/wait.mjs'
import { SLOW } from './helpers/slow.mjs'
import { fakeContext } from './helpers/host-context.mjs'
import { fakeWorkspaceFiles } from './helpers/workspace-files-port.mjs'

/* Opening a session also reads the workspace's skill catalog back (the provider's diagnostic). These
 * cases exercise the opener's flow, not that diagnostic, so the machine layer the served-set read
 * consults is pinned to a temp home here — never the machine's own. */
const pinned = pinHome(undefined, 'superworker-executor-home-')
test.after(pinned.restore)

/* One cell's plan line, the way the dispatch preparation writes it: `PLAN_PROMPT_LINE` is the line, `PLAN_PROMPT` the dict's spelling — the port moves lines, not bytes, so the line arrives without the terminator. */
const PROMPT_LINE = PLAN_PROMPT_LINE
const PROMPT = PLAN_PROMPT

/**
 * Wait until the queued opens reach `count` creations, then turn the loop over once. The opener
 * resolves the workspace root off the loop (`realpath`) before it creates, so a fixed number of
 * turns no longer reaches `create`; the wait is bounded by wall clock because that is real IO.
 */
async function opened(created, count = 1) {
  await until(() => created.length >= count, `create number ${count}`)
  await flush()
}

/**
 * Wait one promise out with a ceiling, naming what it waited for: a case whose answer never
 * arrives goes red with that sentence instead of holding the whole command. The ceiling is one
 * timer, cleared as soon as the wait answers — no spin.
 */
async function bounded(promise, what, ms = 5000) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`did not arrive: ${what} (limit ${ms} ms)`)), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The queue cases' doors: every `create` stops on its own door, and the moment it is called the
 * door reports itself. A case waits for that report — the event says which seat on the line was
 * taken, so a case need not presume which of two opens reaches the line first: the line is
 * served in arrival order, and which open arrives first belongs to the scheduler.
 */
function createDoors(count = 2) {
  const doors = []
  const arrivals = []
  for (let at = 0; at < count; at += 1) arrivals.push(defer())
  return {
    /** The gate handed to `fakeAgents`. */
    gate() {
      const at = doors.length
      const door = defer()
      doors.push(door)
      arrivals[at]?.resolve()
      return door.promise
    },
    /** Wait until the create on this seat has really been called. */
    arrived(at) { return arrivals[at].promise },
    /** Let the create on this seat through. */
    release(at) { doors[at].resolve() },
  }
}

/** The host context stand-in: the port as a property, an event bus with `on`/`emit`, and the store the opener reaches through `get('sessions')` — the inject requirement a stand-in that omits the live-session service still opens without. */
function context({ files, agents, sessions, defaultModel, workspaceRegistry, agentPresets } = {}) {
  return fakeContext({
    files,
    sessions: false,
    bus: true,
    services: { sessions, agents, agentDefaultModel: defaultModel, workspaceRegistry, agentPresets },
  })
}

/** One rig root for the refusal cases: an open that stops at a gate — a bad argument, a missing or blank prompt, a refusing roster, a drill — builds nothing and writes nothing, so the root is only the path the refusal resolves against, and every such case can name this one. Built on first use, taken back at the end of the file. */
const sharedRoot = sharedOnce(() => tempRoot('superworker-executor-ws-'))

/** A real workspace root for the note the opener writes, with the plan prompt in the port's dict. `prompt: null` means the cell has none. The registry stand-in comes with the tool-recording face on: this file's judgment reads what the open registered (`registered`, `sequence`). Every root is registered where it is made and taken back at the end of the file. */
async function rig({ root, files = {}, node = 'n1', cycle = 'c1', prompt = PROMPT, ...rest } = {}) {
  const stage = root ?? tempRoot('superworker-executor-ws-')
  const dict = { ...files }
  if (prompt !== null) dict[promptPath(cycle, node)] = prompt
  const agents = fakeAgents({ recordTools: true, ...rest })
  const { ctx, events } = context({ files: dict, agents: agents.registry, sessions: {}, ...rest })
  return { root: stage, cycle, node, agents, ctx, events }
}

test('Probe: no agent registry, it refuses naming agents, and builds nothing', async () => {
  const agents = fakeAgents()
  const { ctx } = context({ files: {}, agents })
  const noAgents = { ...ctx, get(name) { return name === 'sessions' ? {} : undefined } }
  const outcome = await openNodeSession(noAgents, 's1', 'C:\\ws', 'c1', 'n1')
  assert.deepEqual(outcome, { ok: false, code: 'no-session-service', detail: 'agents' })
  assert.equal(agents.created.length, 0)
})

test('The standing corner: one session per door under this workspace, attached to it, the bare invocation verbatim as its first instruction', async () => {
  const root = tempRoot('superworker-executor-ws-')
  const attached = []
  const workspaceRegistry = {
    async create() {
      return { async attachSession(session) { attached.push(session) } }
    },
  }
  const agents = fakeAgents()
  const { ctx } = context({ files: {}, agents: agents.registry, sessions: {}, workspaceRegistry })

  const route = await openRouteSession(ctx, 's1', root)
  const conduct = await openConductSession(ctx, 's1', root)

  assert.equal(route.ok, true, JSON.stringify(route))
  assert.equal(conduct.ok, true, JSON.stringify(conduct))
  assert.equal(agents.created.length, 2, 'each door opens exactly one session')
  assert.equal(route.session, agents.created[0].options.sessionId, 'the answer names the session it minted')
  assert.equal(agents.created[0].options.meta.cwd, realpathSync(root), 'cwd must be this workspace root: the agent reads the workspace it was handed')
  assert.deepEqual(attached, agents.created.map((record) => record.options.sessionId), 'the consult road attaches the session, as the migration consult does')
  assert.equal(agents.created[0].followups.length, 1, 'exactly one first instruction')
  assert.equal(agents.created[0].followups[0].role, 'user')
  assert.equal(agents.created[0].followups[0].content[0].type, 'text')
  assert.equal(agents.created[0].followups[0].content[0].text, '/sw-route', 'the graph door opens on the bare invocation, not one word around it')
  assert.equal(agents.created[1].followups[0].content[0].text, '/sw-conduct', 'the line door opens on the bare invocation, not one word around it')
  assert.equal(
    existsSync(join(root, '.superworker', 'meta', 'sessions', 'n1.json')),
    false,
    'a consult names no cell, so it writes no note',
  )
})

test('The unassigned door hands over the engine\'s own sentence, verbatim and same-source', async () => {
  const root = tempRoot('superworker-executor-ws-')
  const agents = fakeAgents()
  const { ctx } = context({ files: {}, agents: agents.registry, sessions: {} })

  const outcome = await openUnassignedSession(ctx, 's1', root)

  assert.equal(outcome.ok, true, JSON.stringify(outcome))
  assert.equal(agents.created.length, 1, 'the unassigned door opens exactly one session')
  assert.equal(agents.created[0].followups.length, 1, 'exactly one first instruction')
  assert.equal(
    agents.created[0].followups[0].content[0].text,
    UNASSIGNED_PROMPT,
    'the first instruction is the engine\'s exported sentence — the host spells no copy of it',
  )
})

test('the standing corner refuses an in-process caller\'s non-string root instead of opening at the calling session\'s workspace', async () => {
  /* The panel's call is refused at the wire before any open (`gateway.ts`); an in-process caller
   * hands its value straight to this door, so the door asks the boundary's own narrowing first and
   * both callers meet one answer. */
  const rigging = await rig({ root: await sharedRoot() })
  const outcome = await bounded(openConsultSession(rigging.ctx, 's1', { length: 1 }), 'the consult door answers')
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'open-failed')
  assert.match(outcome.detail, /not a string/)
  assert.match(outcome.detail, /length/)
  assert.equal(rigging.agents.created.length, 0, 'a session was minted on a tree nobody named')
})

test('The init door opens on the bare invocation too: one session, attached, no note, nothing written into the record', async () => {
  const root = tempRoot('superworker-executor-ws-')
  const agents = fakeAgents()
  const { ctx } = context({ files: {}, agents: agents.registry, sessions: {} })

  const outcome = await openInitSession(ctx, 's1', root)

  assert.equal(outcome.ok, true, JSON.stringify(outcome))
  assert.equal(outcome.session, agents.created[0].options.sessionId, 'the answer names the session it minted')
  assert.equal(agents.created.length, 1, 'the init door opens exactly one session')
  assert.equal(agents.created[0].options.meta.cwd, realpathSync(root), 'cwd must be this workspace root')
  assert.equal(agents.created[0].followups[0].content[0].text, '/sw-route', 'the init door opens on the bare invocation: the skill\'s own cold start is the initialization')
  assert.equal(
    existsSync(join(root, '.superworker')),
    false,
    'the door itself writes nothing: the records are born inside the session',
  )
})

test('Probe: the standing corner asks the same question first, refusing by the same code when there is no agent registry', async () => {
  const agents = fakeAgents()
  const { ctx } = context({ files: {}, agents })
  const noAgents = { ...ctx, get(name) { return name === 'sessions' ? {} : undefined } }
  const outcome = await openRouteSession(noAgents, 's1', 'C:\\ws')
  const conduct = await openConductSession(noAgents, 's1', 'C:\\ws')
  assert.deepEqual(outcome, { ok: false, code: 'no-session-service', detail: 'agents' })
  assert.deepEqual(conduct, { ok: false, code: 'no-session-service', detail: 'agents' })
  assert.equal(agents.created.length, 0)
})

test('Grouping and the first instruction: the session is created under the workspace root, the plan prompt goes in verbatim', async () => {
  const rigging = await rig()
  const pending = openNodeSession(rigging.ctx, 's1', rigging.root, rigging.cycle, rigging.node)
  await opened(rigging.agents.created)
  const outcome = await pending
  assert.equal(outcome.ok, true, JSON.stringify(outcome))
  const record = rigging.agents.created[0]
  assert.equal(record.options.meta.cwd, realpathSync(rigging.root), 'cwd must be this workspace root: the panel groups by it')
  assert.equal(typeof record.options.sessionId, 'string')
  assert.ok(record.options.sessionId.length > 0, 'the session id is minted at open time')
  assert.equal(record.followups.length, 1, 'exactly one first instruction')
  const said = record.followups[0]
  assert.equal(said.role, 'user')
  assert.equal(said.source.kind, 'user')
  assert.equal(said.content[0].type, 'text')
  assert.equal(said.content[0].text, PROMPT_LINE, 'the first instruction is the plan line, not one character changed')
})

test('Grouping and attach: with a workspace service, the opened session attaches to the workspace the root lives in', async () => {
  const created = []
  const attached = []
  const workspaceRegistry = {
    async create(path) {
      created.push(path)
      return {
        async attachSession(session) {
          attached.push(session)
        },
      }
    },
  }
  const rigging = await rig({ workspaceRegistry })
  const pending = openNodeSession(rigging.ctx, 's1', rigging.root, rigging.cycle, rigging.node)
  await opened(rigging.agents.created)
  const outcome = await pending
  assert.equal(outcome.ok, true, JSON.stringify(outcome))
  assert.deepEqual(created, [realpathSync(rigging.root)], 'the service is asked for that workspace by root')
  assert.deepEqual(attached, [rigging.agents.created[0].options.sessionId], 'the opened session is attached')
})

test('Grouping and attach: with no workspace service it still opens, leaving one line saying the session could not attach', async () => {
  const lines = []
  const rigging = await rig()
  const ctx = {
    ...rigging.ctx,
    logger: {
      info: (line) => lines.push(`info: ${line}`),
      warn: (line) => lines.push(`warn: ${line}`),
    },
  }
  const pending = openNodeSession(ctx, 's1', rigging.root, rigging.cycle, rigging.node)
  await opened(rigging.agents.created)
  const outcome = await pending
  assert.equal(outcome.ok, true, JSON.stringify(outcome))
  /* The attach path leaves exactly one line; this skills-less host's catalog diagnostic says its own
   * thing beside it, and that line is host-skills' business, not this case's. */
  const attach = lines.filter((line) => line.startsWith('warn: could not attach'))
  assert.equal(attach.length, 1, `one attach line: ${lines.join(' / ')}`)
  assert.match(attach[0], /^warn: could not attach/u)
  assert.ok(attach[0].includes(`${rigging.cycle}/${rigging.node}`), 'the line names the cell')
  assert.ok(attach[0].includes(realpathSync(rigging.root)), 'the line names the workspace')
  assert.ok(existsSync(join(rigging.root, '.superworker', 'meta', 'sessions', 'n1.json')), 'the session opens and the note lands as usual')
})

test('Grouping and attach: the session is already open when the host refuses the attach, so it degrades to cwd-only and leaves one line', async () => {
  const lines = []
  const workspaceRegistry = {
    async create() {
      return {
        async attachSession() {
          /* The real host's refusal carries the session id; this stand-in carries it the same way: the refusal itself must not hand the id to the reader. */
          throw new Error('cannot attach session \'session-abc\' to workspace \'ws-1\'')
        },
      }
    },
  }
  const rigging = await rig({ workspaceRegistry })
  const ctx = {
    ...rigging.ctx,
    logger: {
      info: (line) => lines.push(`info: ${line}`),
      warn: (line) => lines.push(`warn: ${line}`),
    },
  }
  const pending = openNodeSession(ctx, 's1', rigging.root, rigging.cycle, rigging.node)
  await opened(rigging.agents.created)
  const outcome = await pending

  assert.equal(outcome.ok, true, 'the session is already inside: a failed attach is no reason to fail this leg')
  assert.equal(outcome.session, rigging.agents.created[0].options.sessionId)
  const attach = lines.filter((line) => line.startsWith('warn: could not attach'))
  assert.equal(attach.length, 1, `one attach line: ${lines.join(' / ')}`)
  assert.match(attach[0], /^warn: could not attach/u, 'the line names the failed attach')
  assert.ok(attach[0].includes(`${rigging.cycle}/${rigging.node}`), 'the line names the cell')
  assert.ok(attach[0].includes(realpathSync(rigging.root)), 'the line names the workspace')
  assert.ok(attach[0].includes('session-abc'), 'the line keeps the reason the host gave')
  assert.ok(attach[0].includes('cwd-only'), 'the line says the session degraded to cwd-only')
  assert.equal(rigging.agents.created[0].followups.length, 1, 'the first instruction still arrives: an ungrouped session does not idle')
  assert.ok(
    existsSync(join(rigging.root, '.superworker', 'meta', 'sessions', 'n1.json')),
    'the note lands after the degrade too: no orphan without paper',
  )
})

test('Canonical spelling: a session opened through another spelling gets the real path for cwd and attach', async () => {
  const created = []
  const workspaceRegistry = {
    async create(path) {
      created.push(path)
      return { async attachSession() {} }
    },
  }
  const rigging = await rig({ workspaceRegistry })
  const alias = aliasOf(rigging.root)
  try {
    const real = realpathSync(rigging.root)
    assert.notEqual(alias, real, 'this case needs two different spellings')
    const pending = openNodeSession(rigging.ctx, 's1', alias, rigging.cycle, rigging.node)
    await opened(rigging.agents.created)
    const outcome = await pending
    assert.equal(outcome.ok, true, JSON.stringify(outcome))
    assert.equal(
      rigging.agents.created[0].options.meta.cwd,
      real,
      'the session header cwd is the real path: after the workspace layer realpaths, it must match the record',
    )
    assert.deepEqual(created, [real], 'the workspace service is asked for the workspace by real path, not by the caller spelling')
    assert.ok(existsSync(join(real, '.superworker', 'meta', 'sessions', `${rigging.node}.json`)), 'the note lands under the same root')
  } finally {
    rmSync(alias, { recursive: true, force: true })
    assert.ok(existsSync(rigging.root), 'removing the alias does not take the root it points at')
  }
})

test('Canonical spelling: two spellings of one root queue on one line, and the second only enters create when the first is done', async () => {
  /* Both opens start together: which seat reaches create first belongs to arrival order, so the case waits for "create was called". */
  const doors = createDoors()
  const rigging = await rig({
    files: { [promptPath('c1', 'n2')]: '/sw-conduct n2 [pipeline]\n' },
    gate: doors.gate,
  })
  const alias = aliasOf(rigging.root)
  try {
    const first = openNodeSession(rigging.ctx, 's1', rigging.root, 'c1', 'n1')
    const second = openNodeSession(rigging.ctx, 's1', alias, 'c1', 'n2')
    await bounded(doors.arrived(0), 'the first seat enters create')
    /* Two spellings are one root: only one seat on the line, the other still queued. */
    await flush()
    assert.equal(rigging.agents.created.length, 1, 'two spellings are one root: the second is still queued, not in create')
    doors.release(0)
    await bounded(doors.arrived(1), 'the first seat is done, so the second enters create')
    assert.equal(rigging.agents.created.length, 2, 'the line frees up, so the second enters create')
    doors.release(1)
    const outcomes = await bounded(Promise.all([first, second]), 'both opens settle')
    for (const outcome of outcomes) assert.equal(outcome.ok, true, JSON.stringify(outcome))
  } finally {
    rmSync(alias, { recursive: true, force: true })
    assert.ok(existsSync(rigging.root), 'removing the alias does not take the root it points at')
  }
})

/* This case asserts the fallback spelling; the "never refuse an open through one spelling" half is
 * pinned by the two cases above, where an open through a junction spelling comes back `ok` with the
 * real path in hand. */
test('Canonical spelling: a root with no real path comes back as it went in', async () => {
  const missing = join(tmpdir(), `superworker-executor-missing-${randomUUID()}`)
  assert.equal(await canonicalRootOf(missing), missing)
})

test('The note is written by the opener: one more run entry, the other entries left as they were', async () => {
  const before = {
    v: 1,
    discussion: [{ session: 'session-talk', host: 'zcode', at: '2026-10-01T00:00:00Z' }],
    run: [{ session: 'session-old', host: 'dsh', at: '2026-10-02T00:00:00Z' }],
  }
  const rigging = await rig({ files: {}, node: 'n1' })
  mkdirSync(join(rigging.root, '.superworker', 'meta', 'sessions'), { recursive: true })
  writeFileSync(join(rigging.root, '.superworker', 'meta', 'sessions', 'n1.json'), JSON.stringify(before))
  const pending = openNodeSession(rigging.ctx, 's1', rigging.root, rigging.cycle, rigging.node)
  await opened(rigging.agents.created)
  const outcome = await pending
  assert.equal(outcome.ok, true, JSON.stringify(outcome))
  const note = noteOnDisk(rigging.root, 'n1')
  assert.equal(note.v, 1)
  assert.deepEqual(note.discussion, before.discussion, 'discussion stays as it was (zcode\'s host line is not rewritten)')
  assert.equal(note.run.length, 2)
  assert.deepEqual(note.run[0], before.run[0], 'the old run entry stays as it was')
  const added = note.run[1]
  assert.equal(added.session, rigging.agents.created[0].options.sessionId)
  assert.equal(added.host, 'dsh')
  assert.ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(added.at), 'the timestamp is the second-resolution spelling')
})

test('An unreadable note is no roadblock: the bad page is replaced with one that writes', async () => {
  const rigging = await rig({ node: 'n1' })
  mkdirSync(join(rigging.root, '.superworker', 'meta', 'sessions'), { recursive: true })
  writeFileSync(join(rigging.root, '.superworker', 'meta', 'sessions', 'n1.json'), '{broken')
  const pending = openNodeSession(rigging.ctx, 's1', rigging.root, rigging.cycle, rigging.node)
  await opened(rigging.agents.created)
  const outcome = await pending
  assert.equal(outcome.ok, true, JSON.stringify(outcome))
  const note = noteOnDisk(rigging.root, 'n1')
  assert.deepEqual(note.discussion, [])
  assert.equal(note.run.length, 1)
  assert.equal(note.run[0].session, rigging.agents.created[0].options.sessionId)
})

test('The open ends where the session begins: the answer arrives with the first instruction in, and no wait is consulted', async () => {
  /* The stand-in's wait interface never answers: an open that consulted it would hold this case forever. */
  const rigging = await rig({ asksWait: true })
  const outcome = await bounded(
    openNodeSession(rigging.ctx, 's1', rigging.root, rigging.cycle, rigging.node),
    'the open answers without its round',
  )
  assert.equal(outcome.ok, true, JSON.stringify(outcome))
  assert.equal(outcome.session, rigging.agents.created[0].options.sessionId)
  assert.equal(rigging.agents.created[0].waitAsked, 0, 'the round is the session\'s business: no wait interface is consulted')
  assert.equal(rigging.agents.created[0].followups.length, 1, 'the first instruction went in before the answer')
  assert.ok(
    existsSync(join(rigging.root, '.superworker', 'meta', 'sessions', 'n1.json')),
    'the note is on disk before the answer',
  )
})

test('The answer is the session and nothing about the work: no field reports how the round went', async () => {
  const rigging = await rig()
  const outcome = await openNodeSession(rigging.ctx, 's1', rigging.root, rigging.cycle, rigging.node)
  assert.deepEqual(
    Object.keys(outcome).sort(),
    ['ok', 'session'],
    'an open that grew a round reading would be answering the line\'s own question',
  )
  /* The session's own events arrive after that answer: they are the relay's business, not this call's. */
  const agent = rigging.agents.created[0].agent
  rigging.events.emit('agent/status', { agent, status: 'idle' })
  rigging.events.emit(
    'session/event',
    { id: rigging.agents.created[0].options.sessionId },
    { type: 'turn/end', turn: 1, reason: { kind: 'completed' } },
  )
  rigging.events.emit('agent/disposed', { agent })
  await flush()
  assert.equal(outcome.session, rigging.agents.created[0].options.sessionId)
})

test('One line per workspace: two opens go strictly one after another, and both open', async () => {
  const root = tempRoot('superworker-executor-ws-')
  const files = { [promptPath('c1', 'n1')]: PROMPT, [promptPath('c1', 'n2')]: '/sw-conduct n2 [pipeline]\n' }
/* Order on one line belongs to arrival order: the case waits for "create was called" and does not order the two opens. */
  const doors = createDoors()
  const agents = fakeAgents({ gate: doors.gate })
  const { ctx } = context({ files, agents: agents.registry, sessions: {} })
  const first = openNodeSession(ctx, 's1', root, 'c1', 'n1')
  const second = openNodeSession(ctx, 's1', root, 'c1', 'n2')
  await bounded(doors.arrived(0), 'the first seat enters create')
  await flush()
  assert.equal(agents.created.length, 1, 'only one seat on the line is in create: the other is still queued')
  doors.release(0)
  await bounded(doors.arrived(1), 'the first seat is done, so the second enters create')
  assert.equal(agents.created.length, 2, 'the line frees up, so the second enters create')
  doors.release(1)
  const outcomes = await bounded(Promise.all([first, second]), 'both opens settle')
  for (const outcome of outcomes) assert.equal(outcome.ok, true, JSON.stringify(outcome))
  assert.notEqual(agents.created[0].options.sessionId, agents.created[1].options.sessionId, 'each session has its own id')
  assert.ok(existsSync(join(root, '.superworker', 'meta', 'sessions', 'n1.json')))
  assert.ok(existsSync(join(root, '.superworker', 'meta', 'sessions', 'n2.json')))
})

test('One line per workspace: one rejection does not poison the next, and the second still opens', async () => {
  const root = tempRoot('superworker-executor-ws-')
  const files = { [promptPath('c1', 'n1')]: PROMPT, [promptPath('c1', 'n2')]: '/sw-conduct n2 [pipeline]\n' }
  const agents = fakeAgents({
    gate: (_record, index) => (index === 0 ? Promise.reject(new Error('create blew up')) : Promise.resolve()),
  })
  const { ctx } = context({ files, agents: agents.registry, sessions: {} })
  const one = await openNodeSession(ctx, 's1', root, 'c1', 'n1')
  assert.equal(one.ok, false)
  assert.equal(one.code, 'open-failed')
  assert.ok((one.detail ?? '').includes('create blew up'), 'the refusal carries the words create threw')
  const two = openNodeSession(ctx, 's1', root, 'c1', 'n2')
  await opened(agents.created, 2)
  assert.equal(agents.created.length, 2, 'the line is still alive: the second enters create as usual')
  const outcome = await two
  assert.equal(outcome.ok, true, JSON.stringify(outcome))
  assert.ok(existsSync(join(root, '.superworker', 'meta', 'sessions', 'n2.json')), 'the second note lands as usual')
})

/* The queue table is bounded ({@link PER_ROOT_STATE_CAP}), so a flood of other roots can reach the
 * cap while one root's line is still running. This case runs the flood through the real opener at
 * the real cap: an in-flight seat must keep its place, so the same root's second open still queues
 * behind it, whatever the other roots do meanwhile. */
test('One line per workspace: an in-flight seat survives a flood of other roots at the cap, and the same root\'s second open still queues behind it', { skip: !SLOW }, async () => {
  let releaseFirst
  const firstDoor = new Promise((resolve) => { releaseFirst = resolve })
  const rigging = await rig({
    files: { [promptPath('c1', 'n2')]: '/sw-conduct n2 [pipeline]\n' },
    /* Only the first open's create stops on the door — the flood's consult opens pass freely, and
     * so does the second open of the same root once its turn comes. Which create is the first one
     * is not presumed: the case waits for it before firing the flood. */
    gate: (_record, index) => (index === 0 ? firstDoor : Promise.resolve()),
  })
  const first = openNodeSession(rigging.ctx, 's1', rigging.root, 'c1', 'n1')
  await opened(rigging.agents.created, 1)
  /* A full cap of other roots, each opening one consult session while the first line is in flight:
   * every one of them seats its root at `inLine` on the way in, so the table hits the cap mid-flight. */
  const flood = []
  for (let at = 0; at < PER_ROOT_STATE_CAP; at += 1) {
    flood.push(openConsultSession(rigging.ctx, 's1', join(tmpdir(), `superworker-executor-flood-${at}`)))
  }
  const floodOutcomes = await bounded(Promise.all(flood), 'the flood of consult opens settles')
  await flush()
  assert.equal(rigging.agents.created.length, PER_ROOT_STATE_CAP + 1, 'the flood is seated and settled; only the first open is held at its create')

  const second = openNodeSession(rigging.ctx, 's1', rigging.root, 'c1', 'n2')
  /* "Still queued" is a negative judgment: nothing should enter create, so the loop drains for a
   * stretch — long enough for an overlapped create to have shown itself — before the case asserts
   * "still nothing". */
  await drainFor()
  assert.equal(
    rigging.agents.created.length,
    PER_ROOT_STATE_CAP + 1,
    'the in-flight seat kept its place through the flood: the second open of the same root is still queued, not in create',
  )
  releaseFirst()
  await opened(rigging.agents.created, PER_ROOT_STATE_CAP + 2)
  const outcomes = await bounded(Promise.all([first, second]), 'both same-root opens settle')
  for (const outcome of outcomes) assert.equal(outcome.ok, true, JSON.stringify(outcome))
  for (const outcome of floodOutcomes) assert.equal(outcome.ok, true, JSON.stringify(outcome))
  assert.ok(existsSync(join(rigging.root, '.superworker', 'meta', 'sessions', 'n1.json')), 'the first open\'s note lands as usual')
  assert.ok(existsSync(join(rigging.root, '.superworker', 'meta', 'sessions', 'n2.json')), 'the second open\'s note lands after its turn on the line')
})

test('Different workspaces do not queue: each line runs on its own', async () => {
  const rootA = tempRoot('superworker-executor-ws-a-')
  const rootB = tempRoot('superworker-executor-ws-b-')
  const files = { [promptPath('c1', 'n1')]: PROMPT }
  const holds = [defer(), defer()]
  let taken = 0
  const agents = fakeAgents({ gate: () => holds[taken++].promise })
  const { ctx } = context({ files, agents: agents.registry, sessions: {} })
  const one = openNodeSession(ctx, 's1', rootA, 'c1', 'n1')
  const two = openNodeSession(ctx, 's1', rootB, 'c1', 'n1')
  await opened(agents.created, 2)
  assert.equal(agents.created.length, 2, 'each line runs on its own: both sides are in create')
  holds[0].resolve()
  holds[1].resolve()
  assert.equal((await one).ok, true)
  assert.equal((await two).ok, true)
})

test('No dispatch prompt: it refuses by name and builds and writes nothing', async () => {
  const rigging = await rig({ root: await sharedRoot(), prompt: null })
  const outcome = await openNodeSession(rigging.ctx, 's1', rigging.root, rigging.cycle, rigging.node)
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'prompt-missing')
  assert.equal(rigging.agents.created.length, 0)
  assert.ok(!existsSync(join(rigging.root, '.superworker', 'meta', 'sessions', `${rigging.node}.json`)), 'no session, no note')
})

test('A dispatch prompt that is all blank: that counts as none too, refused rather than opening an empty session', async () => {
  const rigging = await rig({ root: await sharedRoot(), prompt: '   \n' })
  const outcome = await openNodeSession(rigging.ctx, 's1', rigging.root, rigging.cycle, rigging.node)
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'prompt-missing')
  assert.equal(rigging.agents.created.length, 0)
})

test('A cell name cannot be a path: separators or self-reference in either level stop at the argument gate', async () => {
  for (const [cycle, node] of [['c1', '..'], ['c1/x', 'n1'], ['', 'n1'], ['c1', '.']]) {
    const rigging = await rig({ root: await sharedRoot() })
    const outcome = await openNodeSession(rigging.ctx, 's1', rigging.root, cycle, node)
    assert.equal(outcome.ok, false, `${cycle}/${node} must be stopped`)
    assert.equal(outcome.code, 'arg-not-allowed', `${cycle}/${node}: the stop reason is the argument gate`)
    assert.equal(rigging.agents.created.length, 0)
  }
})

test('The deployment carries a default model selection: the new session opens with it', async () => {
  const rigging = await rig({ defaultModel: { currentSelection: () => ({ provider: 'deepseek', model: 'chat' }) } })
  const pending = openNodeSession(rigging.ctx, 's1', rigging.root, rigging.cycle, rigging.node)
  await opened(rigging.agents.created)
  await pending
  assert.deepEqual(rigging.agents.created[0].options.agentOptions, { provider: 'deepseek', model: 'chat' })
})

test('No default model selection in the deployment: no agentOptions, the loop\'s own default takes over', async () => {
  const rigging = await rig()
  const pending = openNodeSession(rigging.ctx, 's1', rigging.root, rigging.cycle, rigging.node)
  await opened(rigging.agents.created)
  await pending
  assert.equal(rigging.agents.created[0].options.agentOptions, undefined)
})

test('The deployment\'s default selection carries its effort whole: model and effort open together', async () => {
  const rigging = await rig({ defaultModel: { currentSelection: () => ({ provider: 'deepseek', model: 'chat', reasoningEffort: 'high' }) } })
  const pending = openNodeSession(rigging.ctx, 's1', rigging.root, rigging.cycle, rigging.node)
  await opened(rigging.agents.created)
  await pending
  assert.deepEqual(
    rigging.agents.created[0].options.agentOptions,
    { provider: 'deepseek', model: 'chat', reasoningEffort: 'high' },
    'following the host default keeps the effort the deployment named — it is never dropped on the way in',
  )
})

test('A default selection that names no effort opens without one: the model\'s own default speaks', async () => {
  const rigging = await rig({ defaultModel: { currentSelection: () => ({ provider: 'deepseek', model: 'chat' }) } })
  const pending = openNodeSession(rigging.ctx, 's1', rigging.root, rigging.cycle, rigging.node)
  await opened(rigging.agents.created)
  await pending
  assert.deepEqual(
    rigging.agents.created[0].options.agentOptions,
    { provider: 'deepseek', model: 'chat' },
    'nothing is invented: no effort in the deployment, no effort on the session',
  )
})

test('A dispatch that names a route and its effort opens with both', async () => {
  const rigging = await rig({ defaultModel: { currentSelection: () => ({ provider: 'deepseek', model: 'chat', reasoningEffort: 'high' }) } })
  const pending = openNodeSession(rigging.ctx, 's1', rigging.root, rigging.cycle, rigging.node, { model: 'zai/glm-5.4', effort: 'minimal' })
  await opened(rigging.agents.created)
  await pending
  assert.deepEqual(
    rigging.agents.created[0].options.agentOptions,
    { provider: 'zai', model: 'glm-5.4', reasoningEffort: 'minimal' },
    'the named route wins, and its own named effort rides beside it — no default effort leaks in',
  )
})

test('A dispatch that names a route without an effort resets to the model\'s default: no old effort is carried across', async () => {
  const rigging = await rig({ defaultModel: { currentSelection: () => ({ provider: 'deepseek', model: 'chat', reasoningEffort: 'high' }) } })
  const pending = openNodeSession(rigging.ctx, 's1', rigging.root, rigging.cycle, rigging.node, { model: 'zai/glm-5.4' })
  await opened(rigging.agents.created)
  await pending
  assert.deepEqual(
    rigging.agents.created[0].options.agentOptions,
    { provider: 'zai', model: 'glm-5.4' },
    'the selection is atomic: a route named without an effort opens at that model\'s own default, never the deployment\'s old effort',
  )
})

test('An effort that named no route is not a selection: the host default speaks whole, the orphan effort is dropped', async () => {
  const rigging = await rig({ defaultModel: { currentSelection: () => ({ provider: 'deepseek', model: 'chat', reasoningEffort: 'high' }) } })
  const pending = openDispatchSession(rigging.ctx, rigging.root, 'the caller\'s own instruction', undefined, 'minimal')
  await opened(rigging.agents.created)
  const outcome = await pending
  assert.equal(outcome.ok, true, JSON.stringify(outcome))
  assert.deepEqual(
    rigging.agents.created[0].options.agentOptions,
    { provider: 'deepseek', model: 'chat', reasoningEffort: 'high' },
    'an effort is bound to its model: without a route it names nothing, and the followed default keeps its own effort',
  )
})

/* ---- the standing preset the open composes through ---- */

test('Composition: with a preset roster on the host, the session composes against the roster\'s default preset, and the mount rides setup into create', async () => {
  const mounted = []
  const agentPresets = {
    async resolve() { return { id: 'standard-persona' } },
    async mount(_agentCtx, id) { mounted.push(id) },
  }
  const rigging = await rig({ agentPresets })
  const pending = openNodeSession(rigging.ctx, 's1', rigging.root, rigging.cycle, rigging.node)
  await opened(rigging.agents.created)
  const outcome = await pending
  assert.equal(outcome.ok, true, JSON.stringify(outcome))
  const record = rigging.agents.created[0]
  assert.equal(record.options.meta.agentPreset, 'standard-persona', 'the roster preset id lands in the session metadata')
  assert.equal(typeof record.options.setup, 'function', 'create carries the composition setup')
  await record.options.setup({}, record.agent)
  assert.deepEqual(mounted, ['standard-persona'], 'setup mounts the id resolve answered')
})

test('Composition: with no preset roster it still opens, carrying no setup and writing no agentPreset', async () => {
  const rigging = await rig()
  const pending = openNodeSession(rigging.ctx, 's1', rigging.root, rigging.cycle, rigging.node)
  await opened(rigging.agents.created)
  const outcome = await pending
  assert.equal(outcome.ok, true, JSON.stringify(outcome))
  const record = rigging.agents.created[0]
  assert.equal(record.options.setup, undefined, 'no roster, no setup')
  assert.equal(record.options.meta.agentPreset, undefined, 'no roster, no preset id written')
})

test('Composition: the preset resolve refuses, the open lands as open-failed with the reason, nothing built', async () => {
  const agentPresets = {
    async resolve() { throw new Error('roster blew up') },
    async mount() { throw new Error('mount must not be reached') },
  }
  const rigging = await rig({ root: await sharedRoot(), agentPresets })
  const outcome = await openNodeSession(rigging.ctx, 's1', rigging.root, rigging.cycle, rigging.node)
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'open-failed')
  assert.ok((outcome.detail ?? '').includes('roster blew up'), 'the refusal carries the words the roster threw')
  assert.equal(rigging.agents.created.length, 0, 'an open whose resolve failed builds no agent')
  assert.ok(
    !existsSync(join(rigging.root, '.superworker', 'meta', 'sessions', `${rigging.node}.json`)),
    'no session, no note',
  )
})

/* ---- the open leaves the session's tools alone ---- */

test('The opener does not register the tool: the wake registers once for the whole host, and the open only instructs', async () => {
  const rigging = await rig()
  const pending = openNodeSession(rigging.ctx, 's1', rigging.root, rigging.cycle, rigging.node)
  await opened(rigging.agents.created)
  const outcome = await pending
  assert.equal(outcome.ok, true, JSON.stringify(outcome))
  const record = rigging.agents.created[0]
  assert.equal(record.registered.length, 0, 'the session\'s tool is the wake\'s business, not the open\'s')
  assert.deepEqual(record.sequence, ['followup'], 'the first instruction is what the open lands')
})

test('Wake: a session with no tools surface still opens as usual (the wake stays silent by contract)', async () => {
  // bespoke: an agent whose ctx has no tools service
  const root = tempRoot('superworker-executor-ws-')
  let made
  const bareAgents = {
    create(options) {
      const record = { options, followups: [] }
      made = record
      const agent = {
        id: options.sessionId,
        status: 'idle',
        ctx: {},
        followup(message) { record.followups.push(message) },
      }
      record.agent = agent
      return Promise.resolve({ agent, dispose: async () => {} })
    },
  }
  const { ctx } = context({ files: { [promptPath('c1', 'n1')]: PROMPT }, agents: bareAgents, sessions: {} })
  const outcome = await openNodeSession(ctx, 's1', root, 'c1', 'n1')
  assert.equal(outcome.ok, true, JSON.stringify(outcome))
  assert.equal(made.followups.length, 1, 'the bare agent still gets its first instruction')
})

/* ---- the dispatch seam's drill switch ---- */

test('The dispatch seam\'s drill switch: a request with dryRun answers a drill receipt only, no agent built in the registry', async () => {
  const rigging = await rig({ root: await sharedRoot() })
  const executor = executorOf(rigging.ctx, 's1', rigging.root)
  const receipt = await executor.dispatch({
    cycle: rigging.cycle,
    node: rigging.node,
    prompt: PROMPT,
    dryRun: true,
  })
  assert.deepEqual(receipt, { host: 'drill' }, 'the drill receipt says only that this is a drill, carrying no session id')
  assert.equal(rigging.agents.created.length, 0, 'the drill finds no session-opening call at all')
  assert.ok(
    !existsSync(join(rigging.root, '.superworker', 'meta', 'sessions', `${rigging.node}.json`)),
    'the drill writes no note either',
  )
})

test('The dispatch seam\'s drill switch: without dryRun it opens a session as usual, and the receipt carries the session id', async () => {
  const rigging = await rig()
  const executor = executorOf(rigging.ctx, 's1', rigging.root)
  const pending = executor.dispatch({ cycle: rigging.cycle, node: rigging.node, prompt: PROMPT })
  await opened(rigging.agents.created)
  assert.equal(rigging.agents.created.length, 1, 'an ordinary dispatch enters create as usual')
  const receipt = await pending
  assert.equal(receipt.host, 'dsh')
  assert.equal(receipt.sessionId, rigging.agents.created[0].options.sessionId)
})

test('The dispatch seam forwards model and effort through the adapter into agentOptions', async () => {
  const rigging = await rig({ defaultModel: { currentSelection: () => ({ provider: 'deepseek', model: 'chat', reasoningEffort: 'low' }) } })
  const executor = executorOf(rigging.ctx, 's1', rigging.root)
  const pending = executor.dispatch({
    cycle: rigging.cycle,
    node: rigging.node,
    prompt: PROMPT,
    model: 'zai/glm-5.4',
    effort: 'high',
  })
  await opened(rigging.agents.created)
  const receipt = await pending
  assert.equal(receipt.host, 'dsh')
  assert.deepEqual(
    rigging.agents.created[0].options.agentOptions,
    { provider: 'zai', model: 'glm-5.4', reasoningEffort: 'high' },
    'executor.dispatch forwards both model and effort to openNodeSession',
  )
})

/* ---- the session-side diagnostic of the placed skills (K4) ---- */

/* The three diagnostic cases below (the two session-side diagnostic ones, and the catalog-diagnostic one that holds the
 * catalog open) require process isolation. They place a skill into the temp home this file pinned
 * (`placeOneSkill`) and then rely on the opener reading `DSH_HOME` back out of the process
 * environment (`skill-paths.ts` reads it at call time). Under `--test-isolation=none` every test
 * file shares one process, and a later file's own home pin overwrites that environment before these
 * cases run — the premise is gone, through no fault of the opener. So each of the three checks the
 * premise first and skips itself with that reason when it does not hold; the default tier (one
 * child process per file) never sees it trip. */

/** The host context with a skill catalog that answers one fixed view, and a logger that keeps its lines. The workspace layer is present and quiet, so the only line these cases read is the diagnostic's own. */
function rigWithCatalog(rigging, view) {
  const lines = []
  const ctx = {
    ...rigging.ctx,
    logger: {
      info: (line) => lines.push(`info: ${line}`),
      warn: (line) => lines.push(`warn: ${line}`),
      error: (line) => lines.push(`error: ${line}`),
    },
    get(name) {
      if (name === 'skills') return { async list(options) { return view(options) } }
      if (name === 'workspaceRegistry') {
        return {
          async create() {
            return { async attachSession() {} }
          },
        }
      }
      return rigging.ctx.get(name)
    },
  }
  return { ctx, lines }
}

/* ---- the session-side diagnostic of the served skills (K4) ---- */

/**
 * The served set the diagnostic computes for a workspace, as catalog entries: every name served,
 * winning from this provider. The two diagnostic cases answer their fake catalog from this one
 * reading, so the catalog and the diagnostic's own served set can never drift apart inside a case.
 */
async function servedView(cwd, override) {
  const served = (await listSkillsAt(cwd, undefined, undefined, [...PANEL_PREF_DEFAULTS.disabledPlugins])).candidates
  const shadowed = new Map(Object.entries(override ?? {}))
  return served.map((one) => shadowed.get(one.name) ?? { name: one.name, provider: PROVIDER_NAME, source: 'bundled', path: one.path })
}

test('Session-side diagnostic: when a same-named copy elsewhere wins the name, the open leaves one skill-shadowed line naming both places', async () => {
  const name = 'sw-issue-repair'
  const served = join(shippedPluginsDir(), 'issue', 'skills', 'zh', name, 'SKILL.md')
  const rigging = await rig()
  mkdirSync(join(rigging.root, '.superworker'), { recursive: true })
  writeFileSync(join(rigging.root, '.superworker', 'config.json'), JSON.stringify({ code: 'on' }), 'utf8')
  const projectCopy = join(rigging.root, '.dsh', 'skills', name, 'SKILL.md')
  const { ctx, lines } = rigWithCatalog(rigging, (options) => {
    /* The view a session reads: cwd named, the session's own scope passed through. */
    assert.equal(options.cwd, rigging.root, 'the session-view readback lost the workspace')
    assert.ok(options.scope !== undefined, 'the session-view readback lost the scope')
    return servedView(options.cwd, { [name]: { name, provider: 'filesystem', source: 'project-dsh', rank: 100, path: projectCopy } })
  })
  const pending = openNodeSession(ctx, 's1', rigging.root, rigging.cycle, rigging.node)
  await opened(rigging.agents.created)
  const outcome = await pending

  assert.equal(outcome.ok, true, 'the shadow line must not fail the open')
  assert.equal(lines.length, 1, `the open should leave one line: ${lines.join(' / ')}`)
  assert.match(lines[0], /^warn: plugin skills shadowed/u)
  assert.match(lines[0], /\(diagnostic only\)/u, 'the line does not say it is diagnostic only, so a reader takes it for a refusal')
  assert.match(lines[0], /skill-shadowed/u)
  assert.ok(lines[0].includes(served), 'the line does not name where this line serves it from')
  assert.ok(lines[0].includes(projectCopy), 'the line does not name the shadowing copy')
})

test('Session-side diagnostic: when every served name wins from this provider, one diagnostic line and no shadow report', async () => {
  const rigging = await rig()
  const { ctx, lines } = rigWithCatalog(rigging, (options) => servedView(options.cwd))
  const pending = openNodeSession(ctx, 's1', rigging.root, rigging.cycle, rigging.node)
  await opened(rigging.agents.created)
  const outcome = await pending

  assert.equal(outcome.ok, true)
  assert.equal(lines.length, 1, `the open should leave one diagnostic line: ${lines.join(' / ')}`)
  assert.match(lines[0], /^info: plugin skills checked/u)
  assert.match(lines[0], /\(diagnostic only\)$/u, 'the line does not say (diagnostic only), so a reader takes it for a verdict')
})


/* ---- the queue holds the workspace-touching stretch only (K: the diagnostic left it) ---- */

test('The catalog diagnostic is off the queue: with the catalog never answering, the next open of the same root still enters create', async () => {
  /* The diagnostic always has something to read back — the provider serves the shipped set for
   * every workspace — so the catalog read below is made unconditionally, which is exactly the
   * stretch the queue must not hold. */
  const rigging = await rig({ files: { [promptPath('c1', 'n2')]: '/sw-conduct n2 [pipeline]\n' } })
  let releaseCatalog
  const catalogGate = new Promise((resolve) => { releaseCatalog = resolve })
  let firstSettled = false
  const ctx = {
    ...rigging.ctx,
    get(service) {
      if (service === 'skills') {
        /* The read the session-side diagnostic makes, held open: a catalog that takes its time (or
         * never answers) is exactly the shape the queue must not wait behind. */
        return {
          async list() {
            await catalogGate
            return []
          },
        }
      }
      return rigging.ctx.get(service)
    },
  }
  const first = openNodeSession(ctx, 's1', rigging.root, 'c1', 'n1').then((outcome) => {
    firstSettled = true
    return outcome
  })
  await opened(rigging.agents.created)
  /* The first open is waiting on that one catalog read, outside the queue: the second open of the same root must enter create while it waits. */
  const second = openNodeSession(ctx, 's1', rigging.root, 'c1', 'n2')
  await opened(rigging.agents.created, 2)
  assert.equal(rigging.agents.created.length, 2, 'the catalog diagnostic is off the queue: the next open of the same root still enters create')
  assert.equal(firstSettled, false, 'the first open still waits on the catalog read — the stretch the queue must not hold')
  releaseCatalog()
  const one = await first
  const two = await second
  assert.equal(one.ok, true, JSON.stringify(one))
  assert.equal(two.ok, true, JSON.stringify(two))
})
