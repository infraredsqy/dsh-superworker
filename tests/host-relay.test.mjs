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
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { defaultAntigravityDeps } from '../src/host/antigravity-adapter/machine.ts'
import { open } from 'superworker-core'
import { advanceCycle, dispatchCell, installRelay, retryNode, trackedExecutorOf } from '../src/host/relay.ts'
import { SuperworkerRecordsGateway } from '../src/host/gateway.ts'
import { shippedPluginsDir } from '../src/host/skill-paths.ts'
import { aliasOf, diskPort } from './helpers/disk-port.mjs'
import { fakeAgents } from './helpers/agents-registry.mjs'
import { pinHome } from './helpers/env.mjs'
import { fakeContext } from './helpers/host-context.mjs'
import { layRecordTree, settleClose } from './helpers/record-layout.mjs'
import { clearPlacement, placeOneSkill } from './helpers/skill-placement.mjs'
import { asStage, sharedOnce, tempRoot, withStage } from './helpers/stage.mjs'
import { drainFor, until } from './helpers/wait.mjs'
import { SLOW } from './helpers/slow.mjs'

/* The engine reads this machine's layer (`<home>/.superworker/config.json`) during
 * dispatch preparation; these cases pin it to a temporary home, never the
 * machine's own. The opener's skill-placement read rides the same pin. */
const pinned = pinHome(['SUPERWORKER_HOME_DIR', 'DSH_HOME'], 'superworker-relay-home-')
test.after(pinned.restore)

/** A real workspace root with a real `.superworker` in it: the four layout files, the graph, and one active line holding `holding`. Every id in `holding` is a node on the graph, so a case may hold as many cells as it means to run through. */
function rigRecordRoot(holding) {
  const root = tempRoot('superworker-relay-ws-')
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

/** The negative wait behind the `wait` assertions: the shared drain (see `helpers/wait.mjs`) — it only ever disproves. */
const drain = () => drainFor()

/** The host context stand-in: the real record directory behind the port, the live session header naming it, an event bus, a logger the relay's refusals land on, and the settings surface the switch is read from (the object is shared, so a flip is seen live). `seen` collects every workspace root the port was read through. `skills` is the catalog the opener reads back, when a case needs to hold an open past its mint. `cwd` is the spelling the live session header carries, when a case needs it to differ from the record's own path. The workspace service is stubbed at the seam the opener attaches through (`workspaceRegistryOf` in `src/host/seams.ts`): `create` answers the entity of one canonical path — the same entity for the same path, the shape the seam states — whose `attachSession` joins a live session to it, every join recorded on the `attached` reading the result carries. Without it every open here lands on the cwd-only fallback with a `could not attach ... no workspace service` warning, which is the reading the relay issue entries carry. */
function context({ root, agents, config, seen, skills, cwd = root } = {}) {
  const attached = []
  const entities = new Map()
  const result = fakeContext({
    port: diskPort(seen, root),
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

/**
 * The trigger family's one rig, the way `agRig` below is for the routed ones: the record root, the
 * stand-in host context (its event bus and log included), the agents, and the relay installed once.
 * `installOff` and the root's removal both live in the stage's `done`, so a case holds none of the
 * taking-down itself — `withStage(rig.stage, …)` is the whole lifecycle. `holding` is the cells the
 * line holds; `readings` rides into the host context stand-in when a case needs one of its faces
 * (`skills`, say).
 */
function relayRig(holding = ['n-1'], readings = {}) {
  const root = rigRecordRoot(holding)
  const agents = fakeAgents()
  const host = context({ root, agents, ...readings })
  const stage = asStage(root, installRelay(host.ctx))
  return { stage, root, agents, ...host }
}

test('Dispatch lands the claim: the session opens, the started marker is on disk, and the note lands too', async () => {
  const root = rigRecordRoot(['n-1'])
  const agents = fakeAgents()
  const { ctx, attached } = context({ root, agents })
  await withStage(asStage(root), async () => {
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
  })
})

test('Two dispatches at once open one session: the second call reads the claim and builds no second one', async () => {
  const root = rigRecordRoot(['n-1'])
  const agents = fakeAgents()
  const { ctx } = context({ root, agents })
  await withStage(asStage(root), async () => {
    const [one, two] = await Promise.all([
      dispatchCell(ctx, 'caller', root, 'c-1', 'n-1'),
      dispatchCell(ctx, 'caller', root, 'c-1', 'n-1'),
    ])
    assert.equal(one.ok, true, JSON.stringify(one))
    assert.equal(two.ok, true, JSON.stringify(two))
    assert.equal(agents.created.length, 1, 'one cell dispatched twice at once, exactly one session')
    assert.ok(existsSync(claimPath(root, 'c-1', 'n-1')))
  })
})

test('Trigger: the session it opened closes, the plan says dispatch, and the next leg opens itself', { skip: !SLOW }, async () => {
  const rig = relayRig(['n-1'])
  await withStage(rig.stage, async () => {
    /* The first leg is opened through the button path: the session enters the host's own tracking table. */
    const first = await dispatchCell(rig.ctx, 'caller', rig.root, 'c-1', 'n-1')
    assert.equal(first.ok, true, JSON.stringify(first))
    assert.equal(rig.agents.created.length, 1)

    /* A turn end mid-close: the claim is on disk, the plan says wait, no next leg opens. */
    rig.events.emit('session/event', { id: first.session }, { type: 'turn/end' })
    await drain()
    assert.equal(rig.agents.created.length, 1, 'nothing opens while the plan says wait')

    /* The close lands (the node closed, the next cell pinned in hand): graph and line are in their post-close shape. */
    await settleClose(rig.root, 'n-1', 'n-2')

    /* A turn end after the close: the plan says dispatch, the next leg opens itself, no button anywhere. */
    rig.events.emit('session/event', { id: first.session }, { type: 'turn/end' })
    await until(
      () => rig.agents.created.length >= 2 && existsSync(claimPath(rig.root, 'c-1', 'n-2')),
      'the next leg\'s session and its claim',
      rig.warnings,
    )
    assert.ok(existsSync(claimPath(rig.root, 'c-1', 'n-2')), 'the next leg\'s claim lands with the dispatch')
    const second = rig.agents.created[1]
    const promptNext = (await readFile(join(rig.root, '.superworker', 'meta', 'launch', 'c-1', 'n-2', 'prompt.txt'), 'utf8')).trim()
    assert.equal(second.followups[0].content[0].text, promptNext, 'the next leg\'s first instruction is the dispatch prompt on disk')
  })
})
test('Dispose trigger: with the plan saying wait, a disposed session still opens nothing (the verdict is unchanged)', { skip: !SLOW }, async () => {
  const rig = relayRig(['n-1'])
  await withStage(rig.stage, async () => {
    const first = await dispatchCell(rig.ctx, 'caller', rig.root, 'c-1', 'n-1')
    assert.equal(first.ok, true, JSON.stringify(first))
    assert.equal(rig.agents.created.length, 1)

    /* The claim is on disk and the cell has not closed: the plan says wait. A session disposed now must not decide for it. */
    rig.events.emit('session/disposed', { id: first.session })
    await drain()
    assert.equal(rig.agents.created.length, 1, 'a dispose opens no next leg while the plan says wait')
  })
})
test('Dispose trigger: the session is disposed before its turn ends, and the next leg still opens when the plan says dispatch', async () => {
  const rig = relayRig(['n-1'])
  await withStage(rig.stage, async () => {
    const first = await dispatchCell(rig.ctx, 'caller', rig.root, 'c-1', 'n-1')
    assert.equal(first.ok, true, JSON.stringify(first))
    assert.equal(rig.agents.created.length, 1)

    /* The close lands, but this leg was stopped or crashed: no turn/end to hear, only the host saying the session is gone. */
    await settleClose(rig.root, 'n-1', 'n-2')
    rig.events.emit('session/disposed', { id: first.session })
    await until(
      () => rig.agents.created.length >= 2 && existsSync(claimPath(rig.root, 'c-1', 'n-2')),
      'the next leg opened after the dispose and its claim',
      rig.warnings,
    )
    const second = rig.agents.created[1]
    const promptNext = (await readFile(join(rig.root, '.superworker', 'meta', 'launch', 'c-1', 'n-2', 'prompt.txt'), 'utf8')).trim()
    assert.equal(second.followups[0].content[0].text, promptNext, 'the next leg\'s first instruction is the dispatch prompt on disk')
  })
})
test('Dispose trigger: a session this host did not open is disposed, and nothing opens', { skip: !SLOW }, async () => {
  const rig = relayRig(['n-1'])
  await withStage(rig.stage, async () => {
    const first = await dispatchCell(rig.ctx, 'caller', rig.root, 'c-1', 'n-1')
    assert.equal(first.ok, true, JSON.stringify(first))
    await settleClose(rig.root, 'n-1', 'n-2')
    /* The plan would say dispatch now, but this id is not in this host's tracking table: not its business. */
    rig.events.emit('session/disposed', { id: 'session-someone-else' })
    await drain()
    assert.equal(rig.agents.created.length, 1, 'someone else\'s session is gone, this host does not open along with it')
  })
})
test('Both notices arrive: the turn end already opened the next leg, and the same session\'s dispose opens no third', { skip: !SLOW }, async () => {
  const rig = relayRig(['n-1'])
  await withStage(rig.stage, async () => {
    const first = await dispatchCell(rig.ctx, 'caller', rig.root, 'c-1', 'n-1')
    assert.equal(first.ok, true, JSON.stringify(first))
    await settleClose(rig.root, 'n-1', 'n-2')

    rig.events.emit('session/event', { id: first.session }, { type: 'turn/end' })
    await until(
      () => rig.agents.created.length >= 2 && existsSync(claimPath(rig.root, 'c-1', 'n-2')),
      'the next leg opened by the turn end and its claim',
      rig.warnings,
    )

    /* The same session is disposed afterwards: the plan is re-read, the claim is already on disk, and the duplicate start stops itself. */
    rig.events.emit('session/disposed', { id: first.session })
    await drain()
    assert.equal(rig.agents.created.length, 2, 'two notices push one leg only')
  })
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
  let releaseCatalog
  const catalogGate = new Promise((give) => { releaseCatalog = give })
  let readStarted
  const readReached = new Promise((give) => { readStarted = give })
  const rig = relayRig(['n-1'], {
    skills: {
      async list() {
        readStarted()
        await catalogGate
        return []
      },
    },
  })
  await withStage(rig.stage, async () => {
    const pending = dispatchCell(rig.ctx, 'caller', rig.root, 'c-1', 'n-1')
    /* The session is minted and its first instruction is in: this leg has not answered yet, and it
     * will not until the catalog read below is let through. */
    await until(
      () => rig.agents.created.length >= 1 && rig.agents.created[0].followups.length === 1,
      'the first instruction is in',
      rig.warnings,
    )
    await readReached
    const sid = rig.agents.created[0].options.sessionId

    /* The close lands while this leg is in flight and the turn end arrives: the session must be in
     * the tracking table by now, or the relay cannot open the next leg. */
    await settleClose(rig.root, 'n-1', 'n-2')
    rig.events.emit('session/event', { id: sid }, { type: 'turn/end' })

    /* The next leg queues behind this one (a process-level serial chain); release the read, this leg
     * answers, and the relay leg lands only then. */
    releaseCatalog()
    const first = await pending
    assert.equal(first.ok, true, JSON.stringify(first))
    await until(
      () => rig.agents.created.length >= 2 && existsSync(claimPath(rig.root, 'c-1', 'n-2')),
      'the next leg\'s session and its claim',
      rig.warnings,
    )
    assert.ok(existsSync(claimPath(rig.root, 'c-1', 'n-2')), 'the next leg\'s claim lands with the dispatch')
  }).finally(() => clearPlacement(pinned.home))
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
  const rig = relayRig(['n-1', 'n-2', 'n-3'])
  const alias = aliasOf(rig.root)
  const real = realpathSync(rig.root)
  await withStage(rig.stage, async () => {
    /* Round one, opened the way the agent-facing tool opens one: through `trackedExecutorOf`, at the
     * caller's spelling. That is the only road that puts a non-canonical spelling in the table. */
    const executor = trackedExecutorOf(rig.ctx, 'caller', alias)
    const first = await open(alias, { executor, pluginsDir: shippedPluginsDir() }).conductor.dispatch({ cycle: 'c-1', node: 'n-1' })
    assert.equal(first.action, 'opened', JSON.stringify(first))
    const sid = first.session.sessionId
    assert.equal(rig.agents.created.length, 1)

    /* The trigger carries the line, and the leg it opens is remembered under whatever root it
     * resolved. Its own `turn/end` is the second round's entry. */
    await settleClose(rig.root, 'n-1', 'n-2')
    rig.events.emit('session/event', { id: sid }, { type: 'turn/end' })
    await until(
      () => rig.agents.created.length >= 2 && existsSync(claimPath(real, 'c-1', 'n-2')),
      'the second leg\'s session and its claim',
      rig.warnings,
    )
    const second = rig.agents.created[1].options.sessionId

    /* The alias goes away: from here on, the caller's spelling names nothing. */
    rmSync(alias, { recursive: true, force: true })

    await settleClose(rig.root, 'n-2', 'n-3')
    rig.events.emit('session/event', { id: second }, { type: 'turn/end' })
    await until(
      () => rig.agents.created.length >= 3 && existsSync(claimPath(real, 'c-1', 'n-3')),
      'the third leg\'s session and its claim, carried at the root\'s real path',
      rig.warnings,
    )
  })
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
  const rig = relayRig(['n-1', 'n-2', 'n-3'])
  const alias = aliasOf(rig.root)
  const real = realpathSync(rig.root)
  await withStage(rig.stage, async () => {
    /* Round one at the caller's spelling, which is the only road that puts a non-canonical root in the
     * relay's table: the agent-facing tool opens through `trackedExecutorOf` at the spelling it was
     * handed. */
    const executor = trackedExecutorOf(rig.ctx, 'caller', alias)
    const first = await open(alias, { executor, pluginsDir: shippedPluginsDir() }).conductor.dispatch({ cycle: 'c-1', node: 'n-1' })
    assert.equal(first.action, 'opened', JSON.stringify(first))

    /* The trigger carries the line. The alias is **not** touched anywhere in this case. */
    await settleClose(rig.root, 'n-1', 'n-2')
    rig.events.emit('session/event', { id: first.session.sessionId }, { type: 'turn/end' })
    await until(
      () => rig.agents.created.length >= 2 && existsSync(claimPath(real, 'c-1', 'n-2')),
      'the second leg\'s session and its claim',
      rig.warnings,
    )
    assert.ok(existsSync(alias), 'this case requires the alias to be alive for the whole run')

    /* The run doc the trigger's advance landed for the cell it opened, read off the real tree. The
     * engine spells the path with forward slashes whatever the platform, so both sides are compared
     * that way — the question is which directory the line names, not how this platform punctuates it. */
    const asSlashes = (path) => path.replace(/\\/gu, '/')
    const specLine = (await readFile(join(rig.root, '.superworker', 'nodes', 'n-2', 'run.md'), 'utf8'))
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
    assert.ok(existsSync(alias), 'the alias is torn down by this case, not by the code under test')
    assert.ok(existsSync(rig.root), 'removing the alias does not take the root it points at')
  })
})

/** One read-only record tree for the two cases below, laid once and taken down at the end of the file. Their artifacts cannot meet on it: the button holds `n-1`, so its claim lands at `c-1/n-1`, while the refusal names `n-2` — a cell the line does not hold — and the engine settles that before any write, so nothing one case lands is ever where the other case looks. */
const sharedRecordRoot = sharedOnce(() => rigRecordRoot(['n-1']))

test('The button walks the same path: the gateway\'s openNodeSession endpoint lands the claim too', async () => {
  const root = await sharedRecordRoot()
  const agents = fakeAgents()
  const { ctx } = context({ root, agents })
  const gateway = new SuperworkerRecordsGateway(ctx)
  const outcome = await gateway.openNodeSession('caller', '', 'c-1', 'n-1')
  assert.equal(outcome.ok, true, JSON.stringify(outcome))
  assert.equal(agents.created.length, 1)
  assert.ok(existsSync(claimPath(root, 'c-1', 'n-1')), 'a dispatch through the button lands the claim on disk too')
})

test('A cell dispatch that fails: the refusal carries the engine\'s words, no claim lands, no session built', async () => {
  const root = await sharedRecordRoot()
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

/* ── the panel's two relay doors beside the button: the line advance, and the faulted-cell retry.
   Both walk the same chain and leave the same marks a dispatch leaves; the pins here are the
   doors' own invariants, not the engine's (that one is `superworker-core`'s suite). ── */

test('The advance door carries a held cell: one session, the claim on disk — the marks a dispatch leaves', async () => {
  const root = rigRecordRoot(['n-1'])
  const agents = fakeAgents()
  const { ctx } = context({ root, agents })
  await withStage(asStage(root), async () => {
    const outcome = await advanceCycle(ctx, 'caller', root, 'c-1')
    assert.equal(outcome.ok, true, JSON.stringify(outcome))
    assert.equal(agents.created.length, 1, 'exactly one session opened')
    assert.equal(outcome.session, agents.created[0].options.sessionId, 'the answer names the session the advance landed')
    assert.ok(existsSync(claimPath(root, 'c-1', 'n-1')), 'the claim lands with the advance')
  })
})

test('A parked line is not a refusal: with the claim already out, the advance door answers ok and names no session', async () => {
  const root = rigRecordRoot(['n-1'])
  const agents = fakeAgents()
  const { ctx } = context({ root, agents })
  await withStage(asStage(root), async () => {
    const first = await dispatchCell(ctx, 'caller', root, 'c-1', 'n-1')
    assert.equal(first.ok, true, JSON.stringify(first))
    const outcome = await advanceCycle(ctx, 'caller', root, 'c-1')
    assert.equal(outcome.ok, true, JSON.stringify(outcome))
    assert.equal(outcome.session, '', 'the plan says wait: nothing opened, and nothing was refused')
    assert.equal(agents.created.length, 1, 'a parked line opens no second session')
  })
})

test('The advance door refuses on an engine rejection: the failure table\'s code, no session, no claim', async () => {
  const root = rigRecordRoot(['n-1'])
  const agents = fakeAgents()
  const { ctx } = context({ root, agents })
  await withStage(asStage(root), async () => {
    const outcome = await advanceCycle(ctx, 'caller', root, 'no-such-line')
    assert.equal(outcome.ok, false)
    assert.equal(outcome.code, 'dispatch-refused')
    assert.ok((outcome.detail ?? '').length > 0, 'the refusal carries the engine\'s own words')
    assert.equal(agents.created.length, 0)
    assert.ok(!existsSync(claimPath(root, 'c-1', 'n-1')), 'no session, no claim')
  })
})

test('The retry door reopens a faulted cell: the stranded claim goes, one fresh session opens, a claim is back', async () => {
  const root = rigRecordRoot(['n-1'])
  const agents = fakeAgents()
  const { ctx } = context({ root, agents })
  await withStage(asStage(root), async () => {
    const first = await dispatchCell(ctx, 'caller', root, 'c-1', 'n-1')
    assert.equal(first.ok, true, JSON.stringify(first))

    /* The session died without any notice — the claim it left keeps the cell spoken for: the next
     * dispatch answers ok with no session, and nothing opens. That stranded state is what the
     * retry exists to clear. */
    const stranded = await dispatchCell(ctx, 'caller', root, 'c-1', 'n-1')
    assert.equal(stranded.ok, true, JSON.stringify(stranded))
    assert.equal(stranded.session, '', 'the stranded claim names no session of its own')
    assert.equal(agents.created.length, 1, 'the claim keeps the dead cell spoken for')

    const outcome = await retryNode(ctx, 'caller', root, 'c-1', 'n-1')
    assert.equal(outcome.ok, true, JSON.stringify(outcome))
    assert.equal(agents.created.length, 2, 'the retry opened exactly one more session')
    assert.notEqual(outcome.session, first.session, 'the retry minted a fresh session, not the dead one')
    assert.equal(outcome.session, agents.created[1].options.sessionId)
    assert.ok(existsSync(claimPath(root, 'c-1', 'n-1')), 'the new leg carries its own claim')
  })
})

test('The retry door refuses on a cell the line does not hold: the failure table\'s code, nothing opened, the held cell untouched', async () => {
  const root = rigRecordRoot(['n-1'])
  const agents = fakeAgents()
  const { ctx } = context({ root, agents })
  await withStage(asStage(root), async () => {
    const outcome = await retryNode(ctx, 'caller', root, 'c-1', 'n-2')
    assert.equal(outcome.ok, false)
    assert.equal(outcome.code, 'dispatch-refused', 'a refused retry is the same failure face a refused dispatch wears')
    assert.ok((outcome.detail ?? '').includes('n-2'), `the refusal names the cell it turned down: ${outcome.detail}`)
    assert.equal(agents.created.length, 0, 'a refused retry opens nothing')
    assert.ok(!existsSync(claimPath(root, 'c-1', 'n-1')), 'the held cell was not dispatched by a refused retry')
  })
})

/** The fault slot a failed background handoff leaves, as it is on disk. */
const faultPath = (root, node) => join(root, '.superworker', 'meta', 'relay-faults', `${node}.json`)

test('A carried leg whose dispatch fails: the engine\'s fault lands once, source advance, single line — no relay re-write beside it', async () => {
  const rig = relayRig(['n-1', 'n-bad'])
  await withStage(rig.stage, async () => {
    /* The doomed cell routes to a host no adapter serves: the engine's wave catches the failed
     * open, lists it in the receipt's failures, and writes the node's fault slot itself. */
    const engine = open(rig.root, { pluginsDir: shippedPluginsDir() })
    await engine.config.set('host', 'unavailable', { node: 'n-bad' })

    const first = await dispatchCell(rig.ctx, 'caller', rig.root, 'c-1', 'n-1')
    assert.equal(first.ok, true, JSON.stringify(first))
    await settleClose(rig.root, 'n-1', 'n-bad')
    rig.events.emit('session/event', { id: first.session }, { type: 'turn/end' })
    await until(
      () => existsSync(faultPath(rig.root, 'n-bad')),
      'the engine\'s fault slot for the leg it could not open',
      rig.warnings,
    )
    await drain()

    /* One failure, one write: the slot names the engine's own source word, its count says the
       relay added no second write on top, and the account it holds is a single line. A relay that
       re-wrote the receipt's failures would flip the source to `relay` and the count to 2. */
    const fault = JSON.parse(await readFile(faultPath(rig.root, 'n-bad'), 'utf8'))
    assert.equal(fault.node, 'n-bad')
    assert.equal(fault.cycle, 'c-1')
    assert.equal(fault.source, 'advance', 'the one write is the engine\'s own')
    assert.equal(fault.count, 1, 'one failure, one count — the slot is not double-counted')
    assert.equal(fault.host, 'dsh', 'the driving host rides')
    assert.ok(!String(fault.detail ?? '').includes('\n'), 'the detail is a single line, not a stack')
    assert.ok(String(fault.detail ?? '').includes('unsupported dispatch host'), 'the engine\'s own words ride as the account')
    assert.equal(rig.agents.created.length, 1, 'the failed leg opened no session')
  })
})
/* This reading is held up by two canonicalisations together: the relay entry, and the opener (which takes
 * the real path again inside `openNodeSession`). Pull only the relay one and the case stays green — it has
 * no independent reading of that relay line (known untested); pull both and it goes red. The case name says
 * only what is read off disk: the engine reads the record by real path, not that the relay line is pinned on its own. */
test('A dispatch through the alias opens as usual, and the engine reads the record by real path (held by both canonicalisations, no independent reading of the relay one)', async () => {
  const root = rigRecordRoot(['n-1'])
  const alias = aliasOf(root)
  const seen = []
  const agents = fakeAgents()
  const { ctx } = context({ root, agents, seen })
  const real = realpathSync(root)
  await withStage(asStage(root), async () => {
    const outcome = await dispatchCell(ctx, 'caller', alias, 'c-1', 'n-1')
    assert.equal(outcome.ok, true, JSON.stringify(outcome))
    assert.ok(seen.length > 0, 'the dispatch read the prompt in: these reads are where this reading comes from')
    assert.deepEqual(
      [...new Set(seen)],
      [real],
      'the root the entry chain hands the engine is the real path: both reads land on it, not one of them by the caller spelling',
    )
    assert.ok(existsSync(claimPath(real, 'c-1', 'n-1')), 'the claim lands on the real-path tree')
    rmSync(alias, { recursive: true, force: true })
    assert.ok(existsSync(root), 'removing the alias does not take the root it points at')
  })
})

test('Parallel cycles: two cycles running side by side relay independently by the cycle that opened the session', async () => {
  const rig = relayRig(['n-1', 'n-2', 'n-3'])
  const root = rig.root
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
  const { ctx, events, warnings, attached } = rig
  await withStage(rig.stage, async () => {
    const leg1 = await dispatchCell(ctx, 'caller', root, 'c-1', 'n-1')
    const leg2 = await dispatchCell(ctx, 'caller', root, 'c-2', 'n-3')
    assert.equal(leg1.ok, true)
    assert.equal(leg2.ok, true)
    assert.equal(rig.agents.created.length, 2)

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
      () => rig.agents.created.length >= 3 && existsSync(claimPath(root, 'c-1', 'n-2')),
      'c-1 relays its next leg while c-2 runs alongside it',
      warnings,
    )
    assert.ok(existsSync(claimPath(root, 'c-1', 'n-2')))

    /* All three sessions — the two dispatch legs and the relay-carried one — must have been
     * attached to the record root (none left cwd-only), at the root's canonical spelling, with no
     * un-attached warning on the log. */
    const opened = [leg1.session, leg2.session, rig.agents.created[2].options.sessionId].sort()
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
  })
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

/** The approval-requiring metadata answer, as the CLI would spell the policy it read. */
const approvalMetadata = () => ({ code: 0, stdout: JSON.stringify({ commandExecutionPolicy: 'request-review' }), stderr: '' })

/** One routed rig: the record root, the stand-in machine, and the relay. */
function agRig(config, metadata = approvalMetadata) {
  const root = rigRecordRoot(['n-1'])
  const agents = fakeAgents()
  const host = context({ root, agents, config })
  const place = agHome(realpathSync(root))
  const machine = agMachine({ home: place.home, metadata })
  const installOff = installRelay(host.ctx, config, { antigravityDeps: machine.deps })
  const stage = asStage(root, () => {
    installOff()
    place.restore()
  })
  return { stage, root, agents, ctx: host.ctx, warnings: host.warnings, machine }
}

test('The routed dispatch carries the preflight: the factory warn handling dispatches anyway and says so in the host log', async () => {
  const rig = agRig({ dispatchHost: 'antigravity' })
  await withStage(rig.stage, async () => {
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
  })
})

test('The routed dispatch with refuse handling turns an approval-requiring policy into a refused dispatch: no create, no claim', async () => {
  const rig = agRig({ dispatchHost: 'antigravity', antigravityApprovalHandling: 'refuse' })
  await withStage(rig.stage, async () => {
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
  })
})

test('The routed dispatch with an unattended policy runs without a preflight word, and an unreadable one degrades to allow', async () => {
  const turboRig = agRig({ dispatchHost: 'antigravity' }, () => ({ code: 0, stdout: JSON.stringify({ commandExecutionPolicy: 'TURBO' }), stderr: '' }))
  await withStage(turboRig.stage, async () => {
    const outcome = await dispatchCell(turboRig.ctx, 'caller', turboRig.root, 'c-1', 'n-1')
    assert.equal(outcome.ok, true, JSON.stringify(outcome))
    assert.equal(turboRig.machine.createdCount(), 1, 'TURBO dispatches')
    assert.equal(
      turboRig.warnings.filter((line) => line.includes('antigravity dispatch preflight')).length,
      0,
      'an unattended policy is not worth a line',
    )
  })
  const failedRig = agRig({ dispatchHost: 'antigravity' }, () => ({ code: 1, stdout: '', stderr: 'connection refused' }))
  await withStage(failedRig.stage, async () => {
    const outcome = await dispatchCell(failedRig.ctx, 'caller', failedRig.root, 'c-1', 'n-1')
    assert.equal(outcome.ok, true, `an unreadable policy is a safe degrade, not a refusal: ${JSON.stringify(outcome)}`)
    assert.equal(failedRig.machine.createdCount(), 1, 'the degrade let the dispatch through')
    const said = failedRig.warnings.filter((line) => line.includes('antigravity dispatch preflight'))
    assert.equal(said.length, 1, 'the degrade was said once')
    assert.ok(said[0].includes('safe degrade') && said[0].includes('connection refused'), `the degrade names its reason: ${said[0]}`)
  })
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
  const installOff = installRelay(host.ctx, { dispatchHost: 'dsh' }, { antigravityDeps: machine.deps })
  await withStage(asStage(root, () => { installOff(); place.restore() }), async () => {
    const engine = open(root, { pluginsDir: shippedPluginsDir() })
    // A host choice is never written into the project file: it follows the machine and the person, while
    // the project travels into machines that may not run that harness. Line and node are where it lives.
    await engine.config.set('host', 'antigravity', { cycle: 'c-1' })
    await engine.config.set('host', 'dsh', { node: 'n-dsh' })
    await engine.config.set('host', 'unavailable', { node: 'n-bad' })

    // n-ag inherits the cycle host 'antigravity', which is above the driving host 'dsh'.
    const agRes = await dispatchCell(host.ctx, 'caller', root, 'c-1', 'n-ag')
    assert.equal(agRes.ok, true, JSON.stringify(agRes))
    assert.equal(machine.createdCount(), 1, 'n-ag routed to antigravityAdapterOf (fire-and-forget)')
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
    assert.match(badRes.detail ?? '', /unsupported dispatch host "unavailable"/)
    assert.equal(agents.created.length, 1, 'no DSH fallback for unsupported host')
    assert.equal(machine.createdCount(), 1, 'no AG fallback for unsupported host')
  })
})
