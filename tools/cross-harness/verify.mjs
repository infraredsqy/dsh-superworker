// Read the actual settlement order. The graph alone cannot tell which host called advance.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { open } from '../../packages/superworker-core/dist/index.mjs'
import { fixture } from './fixture.mjs'

function checkCommits(root, steps) {
  const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], {
    cwd: root, encoding: 'utf8', windowsHide: true,
  })
  assert.equal(git('status', '--porcelain'), '', 'Uncommitted changes in the experiment')
  // Compare groups of files, not commit order. f2 owns both its step and the summary.
  const log = git('log', '--min-parents=1', '--no-merges', '--format=%x00', '--name-only')
  const groups = log.split('\0').slice(1).map(group => group.trim().split(/\r?\n/).sort().join(' '))
  const expected = steps.map(step => step.ref === 'f2' ? step.file + ' summary.txt' : step.file)
  assert.deepEqual(groups.sort(), expected.sort(), 'Expected one local delivery commit per step')
}

export async function verify(root) {
  const sw = open(root)
  const record = (await sw.ledger.cycles.list()).find(row => ['exp2-mixed', 'exp3-mixed'].includes(row.id))
  const { cycle, steps } = fixture(record?.id === 'exp2-mixed')
  assert.equal(record?.id, cycle, 'Expected an EXP2 or EXP3 workspace')
  assert.equal(record.holding.length, 0, 'Cycle still has held nodes')
  assert.equal(record.path.length, steps.length, 'Expected one settlement per step')
  assert.deepEqual(new Set(record.path.map(item => item.node)), new Set(record.nodes), 'Cycle membership')

  const settled = new Map()
  const sessions = []
  let summary = ''
  for (const { node, result } of record.path) {
    const row = await sw.ledger.dag.get(node)
    const ref = row?.title.split(':')[0]
    const step = steps.find(item => item.ref === ref)
    assert.ok(step && !settled.has(ref), `Unexpected or repeated step ${ref}`)
    assert.equal(result, 'completed', ref)
    assert.equal(row.status, 'completed', ref)
    assert.deepEqual(new Set(row.dependencies), new Set(step.depends_on.map(key => settled.get(key))), `${ref} dependencies`)
    assert.equal((await sw.config.get('host', { node })).value, step.host, `${ref} target`)
    const { run } = await sw.sessions.show(node)
    for (const entry of run) {
      if (entry.host) assert.equal(entry.host, step.host, `${ref} execution host`)
    }
    sessions.push({ ref, target: step.host, node, run })
    assert.deepEqual(readFileSync(join(root, step.file)), Buffer.from(step.line), step.file)
    if (ref !== 'v') summary += step.line
    settled.set(ref, node)
  }
  assert.deepEqual(readFileSync(join(root, 'summary.txt')), Buffer.from(summary), 'summary.txt in settlement order')
  checkCommits(root, steps)
  return { cycle, sessions }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { root: { type: 'string' } } })
  if (!values.root) throw new Error('Usage: node verify.mjs --root <experiment-directory>')
  const { cycle, sessions } = await verify(resolve(values.root))
  console.log(`${cycle} · ${sessions.length} deliveries verified (ledger, files and commits)`)
  for (const { ref, target, node, run } of sessions) {
    console.log(ref, target, node, run.map(r => `${r.host ?? '?'}:${r.session}`).join(' ') || 'no run note')
  }
  const known = sessions.filter(row => row.run.some(entry => entry.host)).length
  console.log(`Target host recorded for ${known}/${sessions.length} steps. Check directions against advance receipts (spawned).`)
}
