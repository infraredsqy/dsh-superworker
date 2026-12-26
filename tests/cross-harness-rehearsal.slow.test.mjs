// Real Core and Git, with an in-process executor in place of the three model hosts.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { open } from 'superworker-core'
import { pinHome } from './helpers/env.mjs'
import { prepare, pluginsDir } from '../tools/cross-harness/prepare.mjs'
import { verify } from '../tools/cross-harness/verify.mjs'

const home = pinHome()
test.after(home.restore)

test('EXP2 keeps the old eight cells and reruns only in a fresh directory', async () => {
  const root = join(home.home, 'two hosts')
  const { nodes, cycle } = await prepare(root, { exp2: true })
  assert.equal(cycle, 'exp2-mixed')
  assert.equal(nodes.length, 8)
  const sw = open(root)
  const targets = await Promise.all(nodes.map(row => sw.config.get('host', { node: row.id })))
  assert.deepEqual(targets.map(r => r.value), ['dsh', 'dsh', 'antigravity', 'dsh', 'antigravity', 'antigravity', 'dsh', 'antigravity'])
  await assert.rejects(prepare(root), { code: 'EEXIST' })
  assert.deepEqual((await sw.ledger.cycles.show(cycle)).nodes, nodes.map(row => row.id))
  await assert.rejects(verify(root), /settlement/)
})

for (const order of ['s m1 u b1 t1 b2 f1 f2 v', 's b1 b2 m1 u f1 t1 f2 v']) {
  test(`EXP3 covers all six directions with settlement order ${order}`, async () => {
    const root = join(home.home, order)
    const { nodes, cycle } = await prepare(root, { codex: 'test-model', effort: 'medium' })
    const byId = new Map(nodes.map(row => [row.id, row.ref]))
    const pending = new Map()
    const routes = new Set()
    function host(drivingHost) {
      return open(root, { pluginsDir, drivingHost, executor: {
        async dispatch(request) {
          const ref = byId.get(request.node)
          assert.ok(!pending.has(ref), `duplicate opening: ${ref}`)
          if (request.host !== drivingHost) routes.add(drivingHost + '>' + request.host)
          pending.set(ref, request)
          const sessionId = 'test-' + ref
          await open(root).sessions.note(request.node, 'run', sessionId, request.host)
          return { sessionId, host: request.host }
        },
      } })
    }

    const start = host('codex')
    const initial = await start.ledger.cycles.show(cycle)
    assert.equal(initial.policies.parallel, 3)
    assert.deepEqual(initial.holding, [])
    assert.deepEqual(initial.path, [])
    assert.equal((await start.conductor.next({ cycle })).node_id, nodes[0].id)
    assert.equal(existsSync(start.locations.launchPrompt(cycle, nodes[0].id)), false)
    await start.conductor.advance({ cycle })
    assert.deepEqual([...pending.keys()], ['s'])

    let summary = ''
    for (const ref of order.split(' ')) {
      const request = pending.get(ref)
      assert.ok(request, `${ref} not dispatched`)
      pending.delete(ref)
      const { node, host: target, model, effort } = request
      assert.ok(model)
      if (target === 'codex') assert.deepEqual([model, effort], ['test-model', 'medium'])
      const sw = host(target)
      const spec = readFileSync(await sw.ledger.dag.specPath(node), 'utf8')
      const line = spec.match(/^    (.+)$/m)[1] + '\n'
      writeFileSync(join(root, `step-${ref}.txt`), line)
      if (ref !== 'v') summary += line
      if (ref === 'f2') writeFileSync(join(root, 'summary.txt'), summary)
      execFileSync(process.execPath, ['-e', spec.match(/^node -e "(.+)"$/m)[1]], { cwd: root })
      execFileSync('git', ['add', '.'], { cwd: root })
      execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', ref], { cwd: root })
      await sw.conductor.handoff({ cycle, node, status: 'completed', summary: ref })
      await sw.conductor.settle({ cycle, node })
      const result = await sw.conductor.advance({ cycle })
      assert.deepEqual(result.failures ?? [], [])
      if (ref === 's') assert.deepEqual([...pending.keys()].sort(), ['b1', 'm1', 't1'])
    }
    assert.equal(pending.size, 0)
    assert.deepEqual(routes, new Set(['codex>dsh', 'dsh>codex', 'dsh>antigravity', 'antigravity>codex', 'codex>antigravity', 'antigravity>dsh']))
    const report = await verify(root)
    assert.equal(report.sessions.map(row => row.ref).join(' '), order)
    assert.equal(report.sessions.every(row => row.run.length === 1), true)
    writeFileSync(join(root, 'summary.txt'), summary.trimEnd().split('\n').reverse().join('\n') + '\n')
    await assert.rejects(verify(root), /summary\.txt/)
  })
}
