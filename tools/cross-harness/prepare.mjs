// Create a new scratch repository and a dormant line. No executor or host process here.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { open } from '../../packages/superworker-core/dist/index.mjs'
import { fixture, specFor } from './fixture.mjs'

export const pluginsDir = resolve(import.meta.dirname, '../../packages/superworker-core/plugins')

export async function prepare(root, options = {}) {
  const { cycle, steps } = fixture(options.exp2)
  const models = {
    dsh: options.dsh ?? 'zai-coding-cn/glm-5.3-flash',
    antigravity: options.antigravity ?? 'gemini-helium-high',
    codex: { model: options.codex ?? 'gpt-6-luna', effort: options.effort ?? 'high' },
  }
  const batch = steps.map(({ ref, host, title, depends_on }) => ({
    ref, title, depends_on, mode: 'auto', weight: 'light',
    config: { host, model: { [host]: models[host] } },
  }))

  // A new directory per run keeps the old settlements and worktrees available for comparison.
  mkdirSync(root)
  const git = (...args) => execFileSync('git', args, { cwd: root, windowsHide: true })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(root, '.gitignore'), '/.superworker/\n')
  writeFileSync(join(root, '.gitattributes'), '* text=auto eol=lf\n')
  writeFileSync(join(root, 'README.md'), [
    `# SuperWorker · ${cycle}`, '',
    '本地接力实验。按各节点 spec 做字节检查，快档和收尾使用同一条命令。',
    '每个节点只交付自己的 step 文件。f2 同时交付按结算顺序拼接的八行 summary.txt。',
    '', ...steps.map(row => `- ${row.title} ← ${row.depends_on.join(' + ') || 'start'}`), '',
  ].join('\n'))
  git('add', 'README.md', '.gitignore', '.gitattributes')
  git('-c', 'user.name=SuperWorker Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '-q', '-m', `Seed ${cycle}`)

  const sw = open(root, { pluginsDir })
  await sw.ledger.init({ preset: 'code', ownRepo: false })
  const settings = {
    worktree_mode: 'fork', node_review_rounds: 0, test_tier: 'minimal', doc_sync: 'off',
    review_auto: 'off', test_audit: 'off', file_split: 'off', issue_pool: 'off',
  }
  for (const [key, value] of Object.entries(settings)) await sw.config.set(key, value, { project: true })
  await sw.ledger.cycles.create({ id: cycle, title: `${cycle} · cross-host relay` })
  await sw.config.set('parallel', 3, { cycle })
  const nodes = await sw.ledger.dag.addMany(batch, { cycle })
  const byRef = new Map(steps.map(step => [step.ref, step]))
  for (const { id, ref } of nodes) {
    writeFileSync(await sw.ledger.dag.specPath(id), specFor(byRef.get(ref), cycle, nodes))
  }
  return { root, cycle, nodes }
}

if (import.meta.main) {
  const string = { type: 'string' }
  const { values } = parseArgs({ options: {
    root: string, exp2: { type: 'boolean' }, dsh: string, antigravity: string, codex: string, effort: string,
  } })
  if (!values.root) throw new Error('Usage: node prepare.mjs --root <new-directory> [--exp2]')
  const { root, cycle, nodes } = await prepare(resolve(values.root), values)
  console.log(`${cycle} · ${root}`)
  for (const node of nodes) console.log(node.id, node.title)
  console.log(`Prepared ${nodes.length} nodes. No sessions opened. Start from ${values.exp2 ? 'DSH' : 'Codex'}: advance --cycle ${cycle} --json`)
}
