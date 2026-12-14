/* The host half's dispatch relay: the one path the panel's button and the
 * automatic trigger both walk, and the three facts it guarantees.
 *
 * The dispatch runs against the real engine (`superworker-core`, in process) over a
 * real record directory in a temporary root: the engine lands the prompt and
 * the run doc, the opener creates the session over stand-ins for the host's
 * session side, and the `started` claim must be on disk before the answer
 * comes back. The cases here judge the guarantees, not the engine: the claim
 * lands with the dispatch, two concurrent dispatches for one cell open one
 * session, a session is remembered at its mint — before any turn of its can
 * end — a tracked session's turn end fires the relay only when the plan
 * says `dispatch`, and the gateway's button endpoint leaves the same marks as
 * the relay.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { defaultAntigravityDeps } from '../src/host/antigravity-adapter/machine.ts'
import { open } from 'superworker-core'
import { dispatchCell, installRelay, judgeExternalStop, trackedExecutorOf } from '../src/host/relay.ts'
import { installStopBridge } from '../src/host/stop-bridge.ts'
import { SuperworkerRecordsGateway } from '../src/host/gateway.ts'
import { shippedPluginsDir } from '../src/host/skill-paths.ts'
import { fakeAgents } from './helpers/agents-registry.mjs'
import { pinHome } from './helpers/env.mjs'
import { fakeContext } from './helpers/host-context.mjs'
import { layRecordTree } from './helpers/record-layout.mjs'
import { clearPlacement, placeOneSkill } from './helpers/skill-placement.mjs'
import { drainFor, until } from './helpers/wait.mjs'
import { SLOW } from './helpers/slow.mjs'
import { absentError, readPage } from './helpers/workspace-files-port.mjs'

/* The engine reads this machine's layer (`<home>/.superworker/config.json`) during
 * dispatch preparation; these cases pin it to a temporary home, never the
 * machine's own. The opener's skill-placement read rides the same pin. */
const pinned = pinHome(['SUPERWORKER_HOME_DIR', 'DSH_HOME'], 'superworker-relay-home-')
test.after(pinned.restore)

/** A real workspace root with a real `.superworker` in it: the four layout files, the graph, and one active line holding `holding`. Every id in `holding` is a node on the graph, so a case may hold as many cells as it means to run through. */
function rigRecordRoot(holding) {
  const root = mkdtempSync(join(tmpdir(), 'superworker-relay-ws-'))
  const nodes = {}
  for (const id of [...new Set(['n-1', 'n-2', ...holding])]) {
    nodes[id] = { status: 'todo', title: `cell ${id}`, mode: 'auto', dependencies: [] }
  }
  layRecordTree(root, {
    nodes,
    cycles: [{ id: 'c-1', holding: holding.map((id) => ({ id, since: '2026-10-18T00:00:00Z' })), path: [] }],
  })
  return root
}

/** The claim a dispatch leaves, as it is on disk. */
const claimPath = (root, cycle, node) => join(root, '.superworker', 'meta', 'launch', cycle, node, 'started')

/** Settle the records the way a close leaves them: the closed node delivered, the next one pinned in hand. */
async function settleClose(root, closed, next) {
  const ideas = JSON.parse(await readFile(join(root, '.superworker', 'ideas.json'), 'utf8'))
  ideas.nodes[closed].status = 'completed'
  await writeFile(join(root, '.superworker', 'ideas.json'), JSON.stringify(ideas))
  const state = JSON.parse(await readFile(join(root, '.superworker', 'state.json'), 'utf8'))
  state.cycles[0].holding = [{ id: next, since: '2026-10-18T00:01:00Z' }]
  await writeFile(join(root, '.superworker', 'state.json'), JSON.stringify(state))
}

/** The negative wait behind the `wait` assertions: the shared drain (see `helpers/wait.mjs`) — it only ever disproves. */
const drain = () => drainFor()

/** A workspace-files port that reads the real record directory, the way the real gateway does. */
function fsPort(root, seen) {
  return {
    async list(scope, dir) {
      /* The scope the engine read through is the reading this port keeps: the opener resolves the
       * record off `scope.workspaceRoot`, so a call that skips canonicalising shows up here. */
      const base = scope?.workspaceRoot ?? root
      if (seen !== undefined) seen.push(base)
      let entries
      try {
        entries = readdirSync(join(base, dir), { withFileTypes: true })
      } catch {
        throw absentError(dir)
      }
      return {
        path: dir,
        entries: entries.map((entry) => ({
          name: entry.name,
          type: entry.isFile() ? 'file' : entry.isDirectory() ? 'directory' : 'other',
        })),
        truncated: false,
      }
    },
    async read(scope, path, range) {
      const base = scope?.workspaceRoot ?? root
      if (seen !== undefined) seen.push(base)
      let text
      try {
        text = await readFile(join(base, path), 'utf8')
      } catch {
        throw absentError(path)
      }
      /* The real gateway moves lines, not bytes: a Windows CRLF record arrives
       * with its carriers stripped, so the prompt line arrives bare. */
      return readPage(text.split('\r\n').join('\n'), range)
    },
  }
}

/** The host context stand-in: the real record directory behind the port, the live session header naming it, an event bus, a logger the relay's refusals land on, and the settings surface the switch is read from (the object is shared, so a flip is seen live). `seen` collects every workspace root the port was read through. `skills` is the catalog the opener reads back, when a case needs to hold an open past its mint. `cwd` is the spelling the live session header carries, when a case needs it to differ from the record's own path. The workspace service is stubbed at the seam the opener attaches through (`workspaceRegistryOf` in `src/host/seams.ts`): `create` answers the entity of one canonical path — the same entity for the same path, the shape the seam states — whose `attachSession` joins a live session to it, every join recorded on the `attached` reading the result carries. Without it every open here lands on the cwd-only fallback with a `could not attach ... no workspace service` warning, which is the reading the relay issue entries carry. */
function context({ root, agents, config, seen, skills, cwd = root } = {}) {
  const attached = []
  const entities = new Map()
  const result = fakeContext({
    port: fsPort(root, seen),
    sessionCwd: cwd,
    sandboxRoot: cwd,
    config,
    bus: true,
    logger: true,
    services: {
      sessions: {},
      agents: agents.registry,
      workspaceRegistry: {
        create: async (path) => {
          let entity = entities.get(path)
          if (entity === undefined) {
            entity = { attachSession: async (session) => { attached.push({ session, path }) } }
            entities.set(path, entity)
          }
          return entity
        },
      },
      ...(skills === undefined ? {} : { skills }),
    },
  })
  return { ...result, attached }
}

test('Dispatch lands the claim: the session opens, the started marker is on disk, and the note lands too', async () => {
  const root = rigRecordRoot(['n-1'])
  const agents = fakeAgents()
  const { ctx, attached } = context({ root, agents })
  try {
    const outcome = await dispatchCell(ctx, 'caller', root, 'c-1', 'n-1')
    assert.equal(outcome.ok, true, JSON.stringify(outcome))
    assert.equal(agents.created.length, 1, 'exactly one session')
    assert.deepEqual(
      attached,
      [{ session: agents.created[0].options.sessionId, path: realpathSync(root) }],
      'the opener attached the session it minted to the record root, at the canonical spelling',
    )
    assert.ok(existsSync(claimPath(root, 'c-1', 'n-1')), 'the claim lands with the dispatch')
    assert.ok(existsSync(join(root, '.superworker', 'meta', 'sessions', 'n-1.json')), 'the note is written by the opener')
    const said = agents.created[0].followups[0]
    assert.ok(existsSync(join(root, '.superworker', 'meta', 'launch', 'c-1', 'n-1', 'prompt.txt')), 'the prompt is landed by dispatch preparation')
    /* The first instruction is judged against the artifact on disk, not against superworker-core wording: the opener
     * sends the very line dispatch preparation landed in prompt.txt, so reading that back is comparison
     * enough — the identity (node id, [pipeline]) is locked by the artifact. */
    const prompt = (await readFile(join(root, '.superworker', 'meta', 'launch', 'c-1', 'n-1', 'prompt.txt'), 'utf8')).trim()
    assert.equal(said.content[0].text, prompt, 'the first instruction is the dispatch prompt on disk')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('Two dispatches at once open one session: the second call reads the claim and builds no second one', async () => {
  const root = rigRecordRoot(['n-1'])
  const agents = fakeAgents()
  const { ctx } = context({ root, agents })
  try {
    const [one, two] = await Promise.all([
      dispatchCell(ctx, 'caller', root, 'c-1', 'n-1'),
      dispatchCell(ctx, 'caller', root, 'c-1', 'n-1'),
    ])
    assert.equal(one.ok, true, JSON.stringify(one))
    assert.equal(two.ok, true, JSON.stringify(two))
    assert.equal(agents.created.length, 1, 'one cell dispatched twice at once, exactly one session')
    assert.ok(existsSync(claimPath(root, 'c-1', 'n-1')))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('Trigger: the session it opened closes, the plan says dispatch, and the next leg opens itself', { skip: !SLOW }, async () => {
  const root = rigRecordRoot(['n-1'])
  const agents = fakeAgents()
  const { ctx, events, warnings } = context({ root, agents })
  const installOff = installRelay(ctx)
  try {
    /* The first leg is opened through the button path: the session enters the host's own tracking table. */
    const first = await dispatchCell(ctx, 'caller', root, 'c-1', 'n-1')
    assert.equal(first.ok, true, JSON.stringify(first))
    assert.equal(agents.created.length, 1)

    /* A turn end mid-close: the claim is on disk, the plan says wait, no next leg opens. */
    events.emit('session/event', { id: first.session }, { type: 'turn/end' })
    await drain()
    assert.equal(agents.created.length, 1, 'nothing opens while the plan says wait')

    /* The close lands (the node closed, the next cell pinned in hand): graph and line are in their post-close shape. */
    await settleClose(root, 'n-1', 'n-2')

    /* A turn end after the close: the plan says dispatch, the next leg opens itself, no button anywhere. */
    events.emit('session/event', { id: first.session }, { type: 'turn/end' })
    await until(
      () => agents.created.length >= 2 && existsSync(claimPath(root, 'c-1', 'n-2')),
      'the next leg\'s session and its claim',
      warnings,
    )
    assert.ok(existsSync(claimPath(root, 'c-1', 'n-2')), 'the next leg\'s claim lands with the dispatch')
    const second = agents.created[1]
    const promptNext = (await readFile(join(root, '.superworker', 'meta', 'launch', 'c-1', 'n-2', 'prompt.txt'), 'utf8')).trim()
    assert.equal(second.followups[0].content[0].text, promptNext, 'the next leg\'s first instruction is the dispatch prompt on disk')
  } finally {
    installOff()
    rmSync(root, { recursive: true, force: true })
  }
})

test('Dispose trigger: with the plan saying wait, a disposed session still opens nothing (the verdict is unchanged)', { skip: !SLOW }, async () => {
  const root = rigRecordRoot(['n-1'])
  const agents = fakeAgents()
  const { ctx, events, warnings } = context({ root, agents })
  const installOff = installRelay(ctx)
  try {
    const first = await dispatchCell(ctx, 'caller', root, 'c-1', 'n-1')
    assert.equal(first.ok, true, JSON.stringify(first))
    assert.equal(agents.created.length, 1)

    /* The claim is on disk and the cell has not closed: the plan says wait. A session disposed now must not decide for it. */
    events.emit('session/disposed', { id: first.session })
    await drain()
    assert.equal(agents.created.length, 1, 'a dispose opens no next leg while the plan says wait')
  } finally {
    installOff()
    rmSync(root, { recursive: true, force: true })
  }
})

test('Dispose trigger: the session is disposed before its turn ends, and the next leg still opens when the plan says dispatch', async () => {
  const root = rigRecordRoot(['n-1'])
  const agents = fakeAgents()
  const { ctx, events, warnings } = context({ root, agents })
  const installOff = installRelay(ctx)
  try {
    const first = await dispatchCell(ctx, 'caller', root, 'c-1', 'n-1')
    assert.equal(first.ok, true, JSON.stringify(first))
    assert.equal(agents.created.length, 1)

    /* The close lands, but this leg was stopped or crashed: no turn/end to hear, only the host saying the session is gone. */
    await settleClose(root, 'n-1', 'n-2')
    events.emit('session/disposed', { id: first.session })
    await until(
      () => agents.created.length >= 2 && existsSync(claimPath(root, 'c-1', 'n-2')),
      'the next leg opened after the dispose and its claim',
      warnings,
    )
    const second = agents.created[1]
    const promptNext = (await readFile(join(root, '.superworker', 'meta', 'launch', 'c-1', 'n-2', 'prompt.txt'), 'utf8')).trim()
    assert.equal(second.followups[0].content[0].text, promptNext, 'the next leg\'s first instruction is the dispatch prompt on disk')
  } finally {
    installOff()
    rmSync(root, { recursive: true, force: true })
  }
})

test('Dispose trigger: a session this host did not open is disposed, and nothing opens', { skip: !SLOW }, async () => {
  const root = rigRecordRoot(['n-1'])
  const agents = fakeAgents()
  const { ctx, events, warnings } = context({ root, agents })
  const installOff = installRelay(ctx)
  try {
    const first = await dispatchCell(ctx, 'caller', root, 'c-1', 'n-1')
    assert.equal(first.ok, true, JSON.stringify(first))
    await settleClose(root, 'n-1', 'n-2')
    /* The plan would say dispatch now, but this id is not in this host's tracking table: not its business. */
    events.emit('session/disposed', { id: 'session-someone-else' })
    await drain()
    assert.equal(agents.created.length, 1, 'someone else\'s session is gone, this host does not open along with it')
  } finally {
    installOff()
    rmSync(root, { recursive: true, force: true })
  }
})

test('Both notices arrive: the turn end already opened the next leg, and the same session\'s dispose opens no third', { skip: !SLOW }, async () => {
  const root = rigRecordRoot(['n-1'])
  const agents = fakeAgents()
  const { ctx, events, warnings } = context({ root, agents })
  const installOff = installRelay(ctx)
  try {
    const first = await dispatchCell(ctx, 'caller', root, 'c-1', 'n-1')
    assert.equal(first.ok, true, JSON.stringify(first))
    await settleClose(root, 'n-1', 'n-2')

    events.emit('session/event', { id: first.session }, { type: 'turn/end' })
    await until(
      () => agents.created.length >= 2 && existsSync(claimPath(root, 'c-1', 'n-2')),
      'the next leg opened by the turn end and its claim',
      warnings,
    )

    /* The same session is disposed afterwards: the plan is re-read, the claim is already on disk, and the duplicate start stops itself. */
    events.emit('session/disposed', { id: first.session })
    await drain()
    assert.equal(agents.created.length, 2, 'two notices push one leg only')
  } finally {
    installOff()
    rmSync(root, { recursive: true, force: true })
  }
})

test('Registered at the mint: a turn/end that arrives before this leg has answered still reaches the relay', async (t) => {
  /* The open answers as soon as the session is out, so the stretch a case can hold it in is the one
   * between the mint and that answer — here the placement catalog the opener reads back, which is
   * the shape any real IO in that stretch has. */
  if (process.env.DSH_HOME !== pinned.home) {
    t.skip(`needs process isolation: DSH_HOME was overwritten in the shared process by another test file's pin (now points at ${process.env.DSH_HOME}, not this file's ${pinned.home})`)
    return
  }
  const name = 'sw-issue-repair'
  placeOneSkill(pinned.home, name)
  const root = rigRecordRoot(['n-1'])
  let releaseCatalog
  const catalogGate = new Promise((give) => { releaseCatalog = give })
  let readStarted
  const readReached = new Promise((give) => { readStarted = give })
  const agents = fakeAgents()
  const { ctx, events, warnings } = context({
    root,
    agents,
    skills: {
      async list() {
        readStarted()
        await catalogGate
        return []
      },
    },
  })
  const installOff = installRelay(ctx)
  try {
    const pending = dispatchCell(ctx, 'caller', root, 'c-1', 'n-1')
    /* The session is minted and its first instruction is in: this leg has not answered yet, and it
     * will not until the catalog read below is let through. */
    await until(
      () => agents.created.length >= 1 && agents.created[0].followups.length === 1,
      'the first instruction is in',
      warnings,
    )
    await readReached
    const sid = agents.created[0].options.sessionId

    /* The close lands while this leg is in flight and the turn end arrives: the session must be in
     * the tracking table by now, or the relay cannot open the next leg. */
    await settleClose(root, 'n-1', 'n-2')
    events.emit('session/event', { id: sid }, { type: 'turn/end' })

    /* The next leg queues behind this one (a process-level serial chain); release the read, this leg
     * answers, and the relay leg lands only then. */
    releaseCatalog()
    const first = await pending
    assert.equal(first.ok, true, JSON.stringify(first))
    await until(
      () => agents.created.length >= 2 && existsSync(claimPath(root, 'c-1', 'n-2')),
      'the next leg\'s session and its claim',
      warnings,
    )
    assert.ok(existsSync(claimPath(root, 'c-1', 'n-2')), 'the next leg\'s claim lands with the dispatch')
  } finally {
    installOff()
    clearPlacement(pinned.home)
    rmSync(root, { recursive: true, force: true })
  }
})

/* The relay's trigger settles the root it was handed before it hands it to the engine, and this is the
 * one reading that pins that line on its own.
 *
 * The table can hold a non-canonical spelling: a session the agent-facing tool opened is remembered
 * under the spelling its caller used (`trackedExecutorOf` is handed that one), while a dispatch
 * writes the canonical one in. `judge` is where that spelling is settled, and its answer is what the
 * next leg of the line is remembered under.
 *
 * The alias junction is **removed between the two rounds** on purpose. After round one the only thing
 * that says which spelling the trigger carried the line at is the table: `real` if it canonicalised,
 * the alias if it did not. Deleting the alias makes those two cases tell apart — the canonical entry
 * still resolves, the caller's spelling is a path that no longer exists, so a trigger that did not
 * canonicalise has nowhere to carry the line and opens nothing. That is what makes this red on a
 * missing third leg rather than on a string this test cannot see. */
test('The trigger settles the root it was handed: the leg it carries is remembered at the real path', async () => {
  const root = rigRecordRoot(['n-1', 'n-2', 'n-3'])
  const alias = join(tmpdir(), `superworker-relay-judge-${randomUUID()}`)
  symlinkSync(root, alias, 'junction')
  const real = realpathSync(root)
  const agents = fakeAgents()
  const { ctx, events, warnings } = context({ root, agents })
  const installOff = installRelay(ctx)
  try {
    /* Round one, opened the way the agent-facing tool opens one: through `trackedExecutorOf`, at the
     * caller's spelling. That is the only road that puts a non-canonical spelling in the table. */
    const executor = trackedExecutorOf(ctx, 'caller', alias)
    const first = await open(alias, { executor, pluginsDir: shippedPluginsDir() }).conductor.dispatch({ cycle: 'c-1', node: 'n-1' })
    assert.equal(first.action, 'opened', JSON.stringify(first))
    const sid = first.session.sessionId
    assert.equal(agents.created.length, 1)

    /* The trigger carries the line, and the leg it opens is remembered under whatever root it
     * resolved. Its own `turn/end` is the second round's entry. */
    await settleClose(root, 'n-1', 'n-2')
    events.emit('session/event', { id: sid }, { type: 'turn/end' })
    await until(
      () => agents.created.length >= 2 && existsSync(claimPath(real, 'c-1', 'n-2')),
      'the second leg\'s session and its claim',
      warnings,
    )
    const second = agents.created[1].options.sessionId

    /* The alias goes away: from here on, the caller's spelling names nothing. */
    rmSync(alias, { recursive: true, force: true })

    await settleClose(root, 'n-2', 'n-3')
    events.emit('session/event', { id: second }, { type: 'turn/end' })
    await until(
      () => agents.created.length >= 3 && existsSync(claimPath(real, 'c-1', 'n-3')),
      'the third leg\'s session and its claim, carried at the root\'s real path',
      warnings,
    )
  } finally {
    installOff()
    rmSync(alias, { recursive: true, force: true })
    rmSync(root, { recursive: true, force: true })
  }
})

/**
 * The same trigger, with the alias **still there**: the normal working state, and the reading the case
 * above cannot take.
 *
 * The case above pins `judge`'s canonicalisation through a side door — it deletes the junction after
 * the second round, so a trigger that did not canonicalise has nowhere to carry the line. That works,
 * but all of its pinning force comes from an abnormal setup: if the case were ever simplified (the
 * deletion dropped because it looks like cleanup), it would stay green while pinning nothing. Hauling
 * the reading onto the normal path is this case's whole point.
 *
 * The reading is the run doc the trigger's own open lands. `conductor.advance` writes
 * `nodes/<node>/run.md` with an absolute `spec:` path built from the root it was handed, so the third
 * leg's run doc spells whatever spelling `judge` passed down: the alias if it did not canonicalise,
 * the real path if it did. Nothing else about the trigger — no cwd, no claim, no port read — differs
 * between those two runs, which is why the earlier cases could not tell them apart while the alias
 * lived. The `spec:` line is asserted rather than a whole document, because the rest of the file
 * carries times and titles this case has no business pinning.
 */
test('The trigger settles the root while the alias is still there: the third leg\'s run doc spells the real path', async () => {
  const root = rigRecordRoot(['n-1', 'n-2', 'n-3'])
  const alias = join(tmpdir(), `superworker-relay-judge-live-${randomUUID()}`)
  symlinkSync(root, alias, 'junction')
  const real = realpathSync(root)
  const agents = fakeAgents()
  const { ctx, events, warnings } = context({ root, agents })
  const installOff = installRelay(ctx)
  try {
    /* Round one at the caller's spelling, which is the only road that puts a non-canonical root in the
     * relay's table: the agent-facing tool opens through `trackedExecutorOf` at the spelling it was
     * handed. */
    const executor = trackedExecutorOf(ctx, 'caller', alias)
    const first = await open(alias, { executor, pluginsDir: shippedPluginsDir() }).conductor.dispatch({ cycle: 'c-1', node: 'n-1' })
    assert.equal(first.action, 'opened', JSON.stringify(first))

    /* The trigger carries the line. The alias is **not** touched anywhere in this case. */
    await settleClose(root, 'n-1', 'n-2')
    events.emit('session/event', { id: first.session.sessionId }, { type: 'turn/end' })
    await until(
      () => agents.created.length >= 2 && existsSync(claimPath(real, 'c-1', 'n-2')),
      'the second leg\'s session and its claim',
      warnings,
    )
    assert.ok(existsSync(alias), 'this case requires the alias to be alive for the whole run')

    /* The run doc the trigger's advance landed for the cell it opened, read off the real tree. The
     * engine spells the path with forward slashes whatever the platform, so both sides are compared
     * that way — the question is which directory the line names, not how this platform punctuates it. */
    const asSlashes = (path) => path.replace(/\\/gu, '/')
    const specLine = (await readFile(join(root, '.superworker', 'nodes', 'n-2', 'run.md'), 'utf8'))
      .split(/\r?\n/u)
      .find((line) => line.startsWith('- spec:'))
    assert.ok(specLine !== undefined, 'the trigger landed no run doc for the leg it opened')
    assert.ok(
      !asSlashes(specLine).includes(asSlashes(alias)),
      `the trigger carried the line at the caller's spelling: ${specLine}`,
    )
    assert.ok(
      asSlashes(specLine).includes(asSlashes(real)),
      `the trigger's run doc does not spell the root's real path: ${specLine}`,
    )
  } finally {
    installOff()
    assert.ok(existsSync(alias), 'the alias is torn down by this case, not by the code under test')
    assert.ok(existsSync(root), 'removing the alias does not take the root it points at')
    rmSync(alias, { recursive: true, force: true })
    rmSync(root, { recursive: true, force: true })
  }
})

/**
 * One read-only record tree for the two cases below, laid once (mkdtemp + layRecordTree) and
 * taken down at the end of the file. Their artifacts cannot meet on it: the button holds `n-1`,
 * so its claim lands at `c-1/n-1`, while the refusal names `n-2` — a cell the line does not hold —
 * and the engine settles that before any write, so nothing one case lands is ever where the other
 * case looks.
 */
let sharedTree = null
function sharedRecordRoot() {
  if (sharedTree === null) sharedTree = rigRecordRoot(['n-1'])
  return sharedTree
}

test.after(() => {
  if (sharedTree !== null) rmSync(sharedTree, { recursive: true, force: true })
})

test('The button walks the same path: the gateway\'s openNodeSession endpoint lands the claim too', async () => {
  const root = sharedRecordRoot()
  const agents = fakeAgents()
  const { ctx } = context({ root, agents })
  const gateway = new SuperworkerRecordsGateway(ctx)
  const outcome = await gateway.openNodeSession('caller', '', 'c-1', 'n-1')
  assert.equal(outcome.ok, true, JSON.stringify(outcome))
  assert.equal(agents.created.length, 1)
  assert.ok(existsSync(claimPath(root, 'c-1', 'n-1')), 'a dispatch through the button lands the claim on disk too')
})

test('A cell dispatch that fails: the refusal carries the engine\'s words, no claim lands, no session built', async () => {
  const root = sharedRecordRoot()
  const agents = fakeAgents()
  const { ctx } = context({ root, agents })
  /* The cell named is one the line does not hold (`n-2`): the same `not_holding` refusal an
   * empty-hand tree answers, settled before any write, and at a spot the button case's claim
   * never touches. */
  const outcome = await dispatchCell(ctx, 'caller', root, 'c-1', 'n-2')
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'dispatch-refused')
  assert.ok((outcome.detail ?? '').length > 0, 'the refusal carries the engine\'s own words')
  assert.equal(agents.created.length, 0)
  assert.ok(!existsSync(claimPath(root, 'c-1', 'n-2')), 'no session, no claim')
})

/* This reading is held up by two canonicalisations together: the relay entry, and the opener (which takes
 * the real path again inside `openNodeSession`). Pull only the relay one and the case stays green — it has
 * no independent reading of that relay line (known untested); pull both and it goes red. The case name says
 * only what is read off disk: the engine reads the record by real path, not that the relay line is pinned on its own. */
test('A dispatch through the alias opens as usual, and the engine reads the record by real path (held by both canonicalisations, no independent reading of the relay one)', async () => {
  const root = rigRecordRoot(['n-1'])
  const alias = join(tmpdir(), `superworker-relay-alias-${randomUUID()}`)
  symlinkSync(root, alias, 'junction')
  const seen = []
  const agents = fakeAgents()
  const { ctx } = context({ root, agents, seen })
  const real = realpathSync(root)
  try {
    const outcome = await dispatchCell(ctx, 'caller', alias, 'c-1', 'n-1')
    assert.equal(outcome.ok, true, JSON.stringify(outcome))
    assert.ok(seen.length > 0, 'the dispatch read the prompt in: these reads are where this reading comes from')
    assert.deepEqual(
      [...new Set(seen)],
      [real],
      'the root the entry chain hands the engine is the real path: both reads land on it, not one of them by the caller spelling',
    )
    assert.ok(existsSync(claimPath(real, 'c-1', 'n-1')), 'the claim lands on the real-path tree')
  } finally {
    rmSync(alias, { recursive: true, force: true })
    assert.ok(existsSync(root), 'removing the alias does not take the root it points at')
  }
})

test('Parallel cycles: two cycles running side by side relay independently by the cycle that opened the session', async () => {
  const root = rigRecordRoot(['n-1', 'n-2', 'n-3'])
  const statePath = join(root, '.superworker', 'state.json')
  /* The subgraph each line colored in (a claim colors its node in — `cycles.ts`): a record without
   * the `nodes` key reads as an old pre-coloring line, and a fully walked path with nothing held
   * derives as archived there — the schedule gate would stop c-1 before the relay could carry it. */
  writeFileSync(statePath, JSON.stringify({
    cycles: [
      { id: 'c-1', nodes: ['n-1', 'n-2'], holding: [{ id: 'n-1', since: '2026-10-18T00:00:00Z' }], path: [] },
      { id: 'c-2', nodes: ['n-3'], holding: [{ id: 'n-3', since: '2026-10-18T00:00:00Z' }], path: [] },
    ],
  }))
  const agents = fakeAgents()
  const { ctx, events, warnings, attached } = context({ root, agents })
  const installOff = installRelay(ctx)
  try {
    const leg1 = await dispatchCell(ctx, 'caller', root, 'c-1', 'n-1')
    const leg2 = await dispatchCell(ctx, 'caller', root, 'c-2', 'n-3')
    assert.equal(leg1.ok, true)
    assert.equal(leg2.ok, true)
    assert.equal(agents.created.length, 2)

    /* c-1 finishes n-1 (holding now empty on c-1 while c-2 is still running n-3). */
    const ideas = JSON.parse(await readFile(join(root, '.superworker', 'ideas.json'), 'utf8'))
    ideas.nodes['n-1'].status = 'completed'
    await writeFile(join(root, '.superworker', 'ideas.json'), JSON.stringify(ideas))
    const state = JSON.parse(await readFile(statePath, 'utf8'))
    state.cycles[0].holding = []
    state.cycles[0].path = [{ node: 'n-1', started_at: '2026-10-18T00:00:00Z', ended_at: '2026-10-18T00:01:00Z', result: 'completed' }]
    await writeFile(statePath, JSON.stringify(state))

    /* turn/end on c-1's session relays c-1 onto n-2 directly without touching c-2 or failing on ambiguity. */
    events.emit('session/event', { id: leg1.session }, { type: 'turn/end' })
    await until(
      () => agents.created.length >= 3 && existsSync(claimPath(root, 'c-1', 'n-2')),
      'c-1 relays its next leg while c-2 runs alongside it',
      warnings,
    )
    assert.ok(existsSync(claimPath(root, 'c-1', 'n-2')))

    /* All three sessions — the two dispatch legs and the relay-carried one — must have been
     * attached to the record root (none left cwd-only), at the root's canonical spelling, with no
     * un-attached warning on the log. */
    const opened = [leg1.session, leg2.session, agents.created[2].options.sessionId].sort()
    assert.deepEqual(
      attached.map((cell) => cell.session).sort(),
      opened,
      'every session this record ran was attached: the two dispatch legs and the relay-carried one',
    )
    assert.ok(
      attached.every((cell) => cell.path === realpathSync(root)),
      `the attach names the record root's canonical spelling: ${JSON.stringify(attached)}`,
    )
    assert.ok(!warnings.some((line) => line.includes('could not attach')), JSON.stringify(warnings))
  } finally {
    installOff()
    rmSync(root, { recursive: true, force: true })
  }
})

/* ── the Antigravity route's preflight wiring: the dispatch rides the relay's adapter seams, the
 *    handling knob read off the line's settings decides the ending, and the structured warning
 *    lands in the host's log. The machine is stand-ins (a temp home, a stub loopback seam, a stub
 *    CLI child), so no case reads this machine's own `~/.gemini`. ── */

/** `file://` spelling of a plain path — the URI form the project configs carry. */
function fileUriOfAg(path) {
  const slashed = path.split(sep).join('/')
  return `file://${slashed.startsWith('/') ? '' : '/'}${slashed}`
}

/** A temp home holding one alive Antigravity hub (pid 4 on port 4) and the project claiming `folder`. */
function agHome(folder) {
  const home = mkdtempSync(join(tmpdir(), 'superworker-relay-ag-'))
  const daemon = join(home, '.gemini', 'antigravity', 'daemon')
  const projectDir = join(home, '.gemini', 'config', 'projects')
  const bin = join(home, '.gemini', 'antigravity', 'bin')
  mkdirSync(daemon, { recursive: true })
  mkdirSync(projectDir, { recursive: true })
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(daemon, 'hub_4.json'), JSON.stringify({ pid: 4, httpPort: 4, csrfToken: 'tok-4' }))
  utimesSync(join(daemon, 'hub_4.json'), new Date(4000), new Date(4000))
  writeFileSync(join(bin, process.platform === 'win32' ? 'agentapi.bat' : 'agentapi'), 'cli\r\n')
  writeFileSync(
    join(projectDir, 'proj-1.json'),
    JSON.stringify({ id: 'proj-1', projectResources: { resources: [{ gitFolder: { folderUri: fileUriOfAg(folder) } }] } }),
  )
  return { home, restore: () => rmSync(home, { recursive: true, force: true }) }
}

/**
 * The Antigravity machine as stubs: the loopback seam answers a live hub whose list names
 * `conv-standing`, each create mints `conv-<n>` in arrival order, and the CLI child (the metadata
 * road) answers whatever `metadata` says for the policy read. Every call — HTTP and CLI — is
 * recorded, the CLI ones under a `cli://` URL, so a case can count both.
 */
function agMachine({ home, metadata, createAnswer }) {
  const calls = []
  let created = 0
  const request = async (url, init = {}) => {
    calls.push({ url, init })
    if (url.endsWith('/healthz')) return { status: 200, text: '{"status":"ok"}' }
    if (url.endsWith('ListConversations')) return { status: 200, text: '{"conversations":[{"id":"conv-standing"}]}' }
    if (url.endsWith('CreateConversation')) {
      created += 1
      return createAnswer !== undefined
        ? createAnswer(created, init)
        : { status: 200, text: JSON.stringify({ id: `conv-${created}` }) }
    }
    return { status: 404, text: `unexpected ${url}` }
  }
  const deps = {
    ...defaultAntigravityDeps(),
    homedir: () => home,
    pidIsAlive: () => true,
    listeningPorts: async () => new Map([[4, [4]]]),
    request,
    runHidden: async (_command, args) => {
      calls.push({ url: `cli://${args[0]}`, init: { args } })
      return metadata(args)
    },
  }
  return { deps, calls, createdCount: () => created }
}

/**
 * One routed rig for the recovery chain's direct judges: no bridge seat (a case calls
 * `judgeExternalStop` itself, with the notice a knock would carry), and the backoff wait handed
 * in — recorded, never slept. The machine's metadata road answers an unattended policy, so the
 * preflight stays silent and the chain's own log lines are what the cases read.
 */
function errorRig(config, { delay = async () => {}, createAnswer } = {}) {
  const root = rigRecordRoot(['n-1'])
  const agents = fakeAgents()
  const host = context({ root, agents, config })
  const place = agHome(realpathSync(root))
  const machine = agMachine({
    home: place.home,
    metadata: () => ({ code: 0, stdout: JSON.stringify({ commandExecutionPolicy: 'TURBO' }), stderr: '' }),
    createAnswer,
  })
  /* The adapter seams reach the machine through the seat's `adapterDeps` — the same object a real
   * bridge carries — and the seat's register is a no-op: these cases call `judgeExternalStop`
   * directly, so there is no door and nothing to register. */
  const seat = { register: () => undefined, adapterDeps: machine.deps }
  const installOff = installRelay(host.ctx, config, seat, { delay })
  return {
    root,
    agents,
    ctx: host.ctx,
    warnings: host.warnings,
    machine,
    cleanup: () => {
      installOff()
      place.restore()
      rmSync(root, { recursive: true, force: true })
    },
  }
}

test('An ERROR-terminated round walks the bounded same-host chain: same-model retries, then fallback models, then stops with no cross-host fallback', async () => {
  const waits = []
  const rig = errorRig(
    { dispatchHost: 'antigravity', antigravityErrorRetryLimit: 2, antigravityErrorBackoffMs: 1234, antigravityFallbackModels: ['prov/alt-a', 'prov/alt-b'] },
    { delay: async (ms) => { waits.push(ms) } },
  )
  try {
    const first = await dispatchCell(rig.ctx, 'caller', rig.root, 'c-1', 'n-1')
    assert.equal(first.ok, true, JSON.stringify(first))
    assert.equal(rig.machine.createdCount(), 1)
    const creates = () => rig.machine.calls.filter((call) => call.url.endsWith('CreateConversation'))
    const noticeOf = (error) => ({ terminationReason: 'ERROR', ...(error === undefined ? {} : { error }) })

    /* Round one errors: the first same-model retry, behind the configured backoff. */
    let answer = await judgeExternalStop(rig.ctx, 'conv-1', rig.root, 'c-1', noticeOf('region blocked'), 'n-1')
    assert.equal(answer, 'settled')
    assert.equal(rig.machine.createdCount(), 2, 'the same-model stage re-dispatched the cell')
    assert.equal(JSON.parse(creates()[1].init.body).model, undefined, 'the first stage keeps the model the cell already had')
    /* Round two errors again: the second and last same-model retry. */
    await judgeExternalStop(rig.ctx, 'conv-2', rig.root, 'c-1', noticeOf(), 'n-1')
    assert.equal(rig.machine.createdCount(), 3)
    /* Round three: the fallback model list takes over, in its own order. */
    await judgeExternalStop(rig.ctx, 'conv-3', rig.root, 'c-1', noticeOf('still blocked'), 'n-1')
    assert.equal(JSON.parse(creates()[3].init.body).model, 'prov/alt-a', 'the first fallback route rode the re-dispatch')
    /* Round four: the second fallback model. */
    await judgeExternalStop(rig.ctx, 'conv-4', rig.root, 'c-1', noticeOf(), 'n-1')
    assert.equal(JSON.parse(creates()[4].init.body).model, 'prov/alt-b')
    /* Round five: every Antigravity road is spent — the cell stops in place with no cross-host fallback. */
    answer = await judgeExternalStop(rig.ctx, 'conv-5', rig.root, 'c-1', noticeOf('and again'), 'n-1')
    assert.equal(answer, 'wait')
    assert.equal(rig.agents.created.length, 0, 'no cross-host fallback to DSH')
    assert.equal(rig.machine.createdCount(), 5, 'no further external session is opened once recovery is spent')

    /* The bound holds across notices: a sixth errored round still stops cleanly. */
    answer = await judgeExternalStop(rig.ctx, 'conv-6', rig.root, 'c-1', noticeOf('persistent'), 'n-1')
    assert.equal(answer, 'wait')
    assert.equal(rig.agents.created.length, 0, 'still no cross-host fallback to DSH')
    assert.equal(rig.machine.createdCount(), 5, 'four external re-dispatches, ever: the chain is bounded across notices')

    assert.deepEqual(waits, [1234, 1234, 1234, 1234], 'each external re-dispatch waited the backoff')
    assert.ok(rig.warnings.some((line) => line.includes('terminationReason=ERROR') && line.includes('retriable=yes') && line.includes('region blocked')), 'the judge observed the upstream reason and its bounded error')
    assert.ok(rig.warnings.some((line) => line.includes('fallback model prov/alt-a (1/2)')), 'the model switch is a log line')
    assert.ok(rig.warnings.some((line) => line.includes('antigravity recovery spent') && line.includes('no cross-host fallback')), 'the stop-in-place decision is a log line')
  } finally {
    rig.cleanup()
  }
})

test('A budget-gate termination is observed and never retried: no re-dispatch, no backoff, no fallback', async () => {
  const waits = []
  const rig = errorRig({ dispatchHost: 'antigravity' }, { delay: async (ms) => { waits.push(ms) } })
  try {
    const first = await dispatchCell(rig.ctx, 'caller', rig.root, 'c-1', 'n-1')
    assert.equal(first.ok, true, JSON.stringify(first))
    for (const reason of ['TERMINAL_CUSTOM_HOOK', 'MAX_INVOCATIONS', 'SOME_NEW_UPSTREAM_WORD']) {
      const answer = await judgeExternalStop(rig.ctx, 'conv-1', rig.root, 'c-1', { terminationReason: reason, error: 'budget spent' }, 'n-1')
      assert.equal(answer, 'wait', `${reason} is the plain wait it always was`)
    }
    assert.equal(rig.machine.createdCount(), 1, 'no stage of the chain re-dispatched the cell')
    assert.equal(rig.agents.created.length, 0, 'no local fallback either')
    assert.deepEqual(waits, [], 'no backoff was waited')
    assert.ok(rig.warnings.some((line) => line.includes('terminationReason=TERMINAL_CUSTOM_HOOK') && line.includes('retriable=no')), 'the gate word is observed as not retriable')
    /* A second notice naming the same terminal reason spends nothing either: these are not a
     * budget the cell can out-wait, and a fresh notice re-arms nothing. */
    const again = await judgeExternalStop(rig.ctx, 'conv-2', rig.root, 'c-1', { terminationReason: 'TERMINAL_CUSTOM_HOOK' }, 'n-1')
    assert.equal(again, 'wait')
    assert.equal(rig.machine.createdCount(), 1)
    assert.equal(rig.agents.created.length, 0)
  } finally {
    rig.cleanup()
  }
})

test('A normally ended round still carries the line: NO_TOOL_CALL is observed, never recovered', async () => {
  const waits = []
  const rig = errorRig(
    { dispatchHost: 'antigravity', antigravityErrorRetryLimit: 2, antigravityErrorBackoffMs: 1234 },
    { delay: async (ms) => { waits.push(ms) } },
  )
  try {
    const first = await dispatchCell(rig.ctx, 'caller', rig.root, 'c-1', 'n-1')
    assert.equal(first.ok, true, JSON.stringify(first))
    await settleClose(rig.root, 'n-1', 'n-2')
    const answer = await judgeExternalStop(rig.ctx, 'conv-1', rig.root, 'c-1', { terminationReason: 'NO_TOOL_CALL' }, 'n-1')
    assert.equal(answer, 'settled', 'the plain judge carried the line')
    await until(
      () => rig.machine.createdCount() >= 2 && existsSync(claimPath(rig.root, 'c-1', 'n-2')),
      "the next leg opened by the plain judge and its claim",
      rig.warnings,
    )
    const next = JSON.parse(rig.machine.calls.filter((call) => call.url.endsWith('CreateConversation'))[1].init.body)
    assert.deepEqual(next.tags, ['superworker', 'c-1', 'n-2'], "the line carried to the plan's next cell")
    assert.deepEqual(waits, [], 'a normal end walks no recovery')
    assert.ok(rig.warnings.some((line) => line.includes('terminationReason=NO_TOOL_CALL') && line.includes('retriable=no')))
  } finally {
    rig.cleanup()
  }
})

test('The factory route arms no recovery: an ERROR notice on a DSH line is judged plainly', async () => {
  const waits = []
  const root = rigRecordRoot(['n-1'])
  const agents = fakeAgents()
  const { ctx, warnings } = context({ root, agents })
  const installOff = installRelay(ctx, { dispatchHost: 'dsh' }, undefined, { delay: async (ms) => { waits.push(ms) } })
  try {
    const first = await dispatchCell(ctx, 'caller', root, 'c-1', 'n-1')
    assert.equal(first.ok, true, JSON.stringify(first))
    assert.equal(agents.created.length, 1, 'the factory route opened a session of this host')
    const answer = await judgeExternalStop(ctx, 'conv-1', root, 'c-1', { terminationReason: 'ERROR', error: 'x' }, 'n-1')
    assert.equal(answer, 'wait', 'the plan says wait, and the recovery never armed on this route')
    assert.equal(agents.created.length, 1, 'no re-dispatch, no fallback')
    assert.deepEqual(waits, [], 'no backoff was waited')
    /* A notice-less judge is exactly what it always was. */
    assert.equal(await judgeExternalStop(ctx, 'conv-1', root, 'c-1'), 'wait')
  } finally {
    installOff()
    rmSync(root, { recursive: true, force: true })
  }
})

test('A recovery stage whose re-dispatch refuses is a log line, not a throw', async () => {
  const rig = errorRig(
    { dispatchHost: 'antigravity', antigravityErrorRetryLimit: 1, antigravityErrorBackoffMs: 0 },
    { createAnswer: (created) => (created === 1 ? { status: 200, text: JSON.stringify({ id: 'conv-1' }) } : { status: 500, text: 'hub on fire' }) },
  )
  try {
    const first = await dispatchCell(rig.ctx, 'caller', rig.root, 'c-1', 'n-1')
    assert.equal(first.ok, true, JSON.stringify(first))
    const answer = await judgeExternalStop(rig.ctx, 'conv-1', rig.root, 'c-1', { terminationReason: 'ERROR', error: 'boom' }, 'n-1')
    assert.equal(answer, 'refused', "the stage answered the door's own refusal word")
    assert.equal(rig.machine.createdCount(), 2, 'the retry went out to the hub and was refused there (two create calls, the second failing)')
    assert.ok(rig.warnings.some((line) => line.includes('recovery c-1/n-1') && line.includes('refused')), 'the refusal is a log line, never a throw')
    assert.ok(!existsSync(claimPath(rig.root, 'c-1', 'n-1')), 'the dead session\u2019s claim came down: the cell is dispatchable again')
  } finally {
    rig.cleanup()
  }
})

/** The approval-requiring metadata answer, as the CLI would spell the policy it read. */
const approvalMetadata = () => ({ code: 0, stdout: JSON.stringify({ commandExecutionPolicy: 'request-review' }), stderr: '' })

/** One routed rig: the record root, the stand-in machine, the bridge (armed by the knob) and the relay carrying its seat. */
function agRig(config, metadata = approvalMetadata) {
  const root = rigRecordRoot(['n-1'])
  const agents = fakeAgents()
  const host = context({ root, agents, config })
  const place = agHome(realpathSync(root))
  const machine = agMachine({ home: place.home, metadata })
  const bridge = installStopBridge(host.ctx, config, { antigravityDeps: machine.deps })
  const installOff = installRelay(host.ctx, config, bridge)
  const cleanup = () => {
    installOff()
    bridge.dispose()
    place.restore()
    rmSync(root, { recursive: true, force: true })
  }
  return { root, agents, ctx: host.ctx, warnings: host.warnings, machine, cleanup }
}

test('The routed dispatch carries the preflight: the factory warn handling dispatches anyway and says so in the host log', async () => {
  const rig = agRig({ dispatchHost: 'antigravity' })
  try {
    const outcome = await dispatchCell(rig.ctx, 'caller', rig.root, 'c-1', 'n-1')
    assert.equal(outcome.ok, true, JSON.stringify(outcome))
    assert.equal(outcome.session, 'conv-1', 'the external host minted the session')
    assert.equal(rig.agents.created.length, 0, 'no session of this host is built for an external cell')
    assert.equal(rig.machine.createdCount(), 1, 'the create went out: warn handling dispatches anyway')
    const said = rig.warnings.filter((line) => line.includes('antigravity dispatch preflight'))
    assert.equal(said.length, 1, 'one structured preflight warning reached the host log')
    assert.ok(
      said[0].includes('commandExecutionPolicy="request-review"') && said[0].includes('handling=warn'),
      `the warning names the word and the handling: ${said[0]}`,
    )
    assert.ok(existsSync(claimPath(rig.root, 'c-1', 'n-1')), 'the claim lands as any dispatch would')
  } finally {
    rig.cleanup()
  }
})

test('The routed dispatch with refuse handling turns an approval-requiring policy into a refused dispatch: no create, no claim', async () => {
  const rig = agRig({ dispatchHost: 'antigravity', antigravityApprovalHandling: 'refuse' })
  try {
    const outcome = await dispatchCell(rig.ctx, 'caller', rig.root, 'c-1', 'n-1')
    assert.equal(outcome.ok, false)
    assert.equal(outcome.code, 'host-approval-required')
    assert.ok((outcome.detail ?? '').includes('approval-required'), `the refusal names its kind: ${outcome.detail}`)
    assert.ok((outcome.detail ?? '').includes('"request-review"'), `the policy word rides: ${outcome.detail}`)
    assert.equal(rig.machine.createdCount(), 0, 'nothing was created')
    assert.equal(rig.agents.created.length, 0, 'no session anywhere')
    assert.ok(!existsSync(claimPath(rig.root, 'c-1', 'n-1')), 'no session, no claim')
    const said = rig.warnings.filter((line) => line.includes('antigravity dispatch preflight'))
    assert.ok(said.some((line) => line.includes('handling=refuse')), `the refusal was said in the log too: ${said.join(' | ')}`)
  } finally {
    rig.cleanup()
  }
})

test('The routed dispatch with an unattended policy runs without a preflight word, and an unreadable one degrades to allow', async () => {
  const turboRig = agRig({ dispatchHost: 'antigravity' }, () => ({ code: 0, stdout: JSON.stringify({ commandExecutionPolicy: 'TURBO' }), stderr: '' }))
  try {
    const outcome = await dispatchCell(turboRig.ctx, 'caller', turboRig.root, 'c-1', 'n-1')
    assert.equal(outcome.ok, true, JSON.stringify(outcome))
    assert.equal(turboRig.machine.createdCount(), 1, 'TURBO dispatches')
    assert.equal(
      turboRig.warnings.filter((line) => line.includes('antigravity dispatch preflight')).length,
      0,
      'an unattended policy is not worth a line',
    )
  } finally {
    turboRig.cleanup()
  }
  const failedRig = agRig({ dispatchHost: 'antigravity' }, () => ({ code: 1, stdout: '', stderr: 'connection refused' }))
  try {
    const outcome = await dispatchCell(failedRig.ctx, 'caller', failedRig.root, 'c-1', 'n-1')
    assert.equal(outcome.ok, true, `an unreadable policy is a safe degrade, not a refusal: ${JSON.stringify(outcome)}`)
    assert.equal(failedRig.machine.createdCount(), 1, 'the degrade let the dispatch through')
    const said = failedRig.warnings.filter((line) => line.includes('antigravity dispatch preflight'))
    assert.equal(said.length, 1, 'the degrade was said once')
    assert.ok(said[0].includes('safe degrade') && said[0].includes('connection refused'), `the degrade names its reason: ${said[0]}`)
  } finally {
    failedRig.cleanup()
  }
})

test('recoveryBudgets are scoped per workspaceRoot so two workspaces with the same cycle/node do not share retry budgets', async () => {
  const rig = errorRig(
    { dispatchHost: 'antigravity', antigravityErrorRetryLimit: 1, antigravityErrorBackoffMs: 0, antigravityFallbackModels: [] },
    { delay: async () => {} },
  )
  const rootB = rigRecordRoot(['n-1'])
  writeFileSync(
    join(rig.machine.deps.homedir(), '.gemini', 'config', 'projects', 'proj-2.json'),
    JSON.stringify({ id: 'proj-2', projectResources: { resources: [{ gitFolder: { folderUri: fileUriOfAg(realpathSync(rootB)) } }] } }),
  )
  try {
    await dispatchCell(rig.ctx, 'caller', rig.root, 'c-1', 'n-1')
    /* Spend rig.root's 1 retry, then stop with no DSH fallback on the second error. */
    assert.equal(await judgeExternalStop(rig.ctx, 'conv-a1', rig.root, 'c-1', { terminationReason: 'ERROR' }, 'n-1'), 'settled')
    assert.equal(rig.machine.createdCount(), 2, 'rootA used its 1 antigravity retry')
    assert.equal(await judgeExternalStop(rig.ctx, 'conv-a2', rig.root, 'c-1', { terminationReason: 'ERROR' }, 'n-1'), 'wait')
    assert.equal(rig.agents.created.length, 0, 'rootA stopped in place with no DSH fallback once its own retry was spent')

    /* rootB has the exact same cycle/node ("c-1/n-1") on the same ctx, but must still have its own 1 antigravity retry. */
    await dispatchCell(rig.ctx, 'caller', rootB, 'c-1', 'n-1')
    const countBefore = rig.machine.createdCount()
    assert.equal(await judgeExternalStop(rig.ctx, 'conv-b1', rootB, 'c-1', { terminationReason: 'ERROR' }, 'n-1'), 'settled')
    assert.equal(rig.machine.createdCount(), countBefore + 1, 'rootB kept its own antigravity retry budget')
    assert.equal(rig.agents.created.length, 0, 'no DSH fallback on rootB either')
  } finally {
    rmSync(rootB, { recursive: true, force: true })
    rig.cleanup()
  }
})

test('Per-node and per-cycle host routing: node > cycle > project > driving host, and unsupported host refuses without fallback', async () => {
  const root = rigRecordRoot(['n-ag', 'n-dsh', 'n-bad'])
  const agents = fakeAgents()
  const host = context({ root, agents, config: { dispatchHost: 'dsh' } })
  const place = agHome(realpathSync(root))
  const machine = agMachine({
    home: place.home,
    metadata: () => ({ code: 0, stdout: JSON.stringify({ commandExecutionPolicy: 'TURBO' }), stderr: '' }),
  })
  const registered = []
  const seat = {
    register: (sessionId, workspaceRoot, cycle, node) => registered.push({ sessionId, workspaceRoot, cycle, node }),
    adapterDeps: machine.deps,
  }
  const installOff = installRelay(host.ctx, { dispatchHost: 'dsh' }, seat)
  try {
    const engine = open(root, { pluginsDir: shippedPluginsDir() })
    await engine.config.set('host', 'dsh', { project: true })
    await engine.config.set('host', 'antigravity', { cycle: 'c-1' })
    await engine.config.set('host', 'dsh', { node: 'n-dsh' })
    await engine.config.set('host', 'codex', { node: 'n-bad' })

    // n-ag inherits cycle host 'antigravity' over project 'dsh' and driving host 'dsh'.
    const agRes = await dispatchCell(host.ctx, 'caller', root, 'c-1', 'n-ag')
    assert.equal(agRes.ok, true, JSON.stringify(agRes))
    assert.equal(machine.createdCount(), 1, 'n-ag routed to antigravityAdapterOf')
    assert.equal(registered.length, 1, 'n-ag registered on stopBridge')
    assert.equal(registered[0].node, 'n-ag')
    assert.equal(agents.created.length, 0, 'n-ag did not open a DSH session')

    // n-dsh overrides cycle 'antigravity' at the node layer.
    const dshRes = await dispatchCell(host.ctx, 'caller', root, 'c-1', 'n-dsh')
    assert.equal(dshRes.ok, true, JSON.stringify(dshRes))
    assert.equal(agents.created.length, 1, 'n-dsh routed to DSH')
    assert.equal(machine.createdCount(), 1, 'n-dsh did not open an AG session')

    // n-bad specifies an unsupported host and refuses without falling back.
    const badRes = await dispatchCell(host.ctx, 'caller', root, 'c-1', 'n-bad')
    assert.equal(badRes.ok, false)
    assert.equal(badRes.code, 'dispatch-refused')
    assert.match(badRes.detail ?? '', /unsupported dispatch host "codex"/)
    assert.equal(agents.created.length, 1, 'no DSH fallback for unsupported host')
    assert.equal(machine.createdCount(), 1, 'no AG fallback for unsupported host')
  } finally {
    installOff()
    place.restore()
    rmSync(root, { recursive: true, force: true })
  }
})
