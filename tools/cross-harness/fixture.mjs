// The original EXP2 rows, in registration order. Settlement order comes from the cycle.
const exp2 = [
  ['s',  'dsh',         'seed',             []],
  ['t1', 'dsh',         'top-arm',          ['s']],
  ['m1', 'antigravity', 'middle-arm',       ['s']],
  ['b1', 'dsh',         'bottom-arm-first', ['s']],
  ['u',  'antigravity', 'middle-hub',       ['m1']],
  ['b2', 'antigravity', 'bottom-arm-second', ['b1']],
  ['f1', 'dsh',         'fan-in',           ['u', 'b2']],
  ['f2', 'antigravity', 'final',            ['f1', 't1']],
]
const labels = { dsh: 'DSH', antigravity: 'AG', codex: 'Codex' }

export function fixture(twoHosts = false) {
  const rows = [...exp2]
  if (!twoHosts) rows.push(['v', 'dsh', 'verified', ['f2']])
  const cycle = twoHosts ? 'exp2-mixed' : 'exp3-mixed'
  const steps = rows.map(([ref, original, role, depends_on]) => {
    const host = !twoHosts && (ref === 't1' || ref === 'f1') ? 'codex' : original
    const file = `step-${ref}.txt`
    const line = `${ref}|${labels[host]}|${role}\n`
    return { ref, host, depends_on, file, line, title: `${ref}: ${labels[host]} ${role}` }
  })
  return { cycle, steps }
}

export function specFor(step, cycle, ids) {
  const { ref, host, file, line } = step
  const tasks = [`在工作树根目录写 \`${file}\`，UTF-8、无 BOM、末尾一个 LF（${Buffer.byteLength(line)} 字节）。\n\n    ${line.trimEnd()}`]
  if (ref === 'f2' || ref === 'v') {
    const action = ref === 'f2'
      ? '另写 summary.txt。按已结算的七格顺序逐字节拼接各自的 step 文件，最后追加本格 step-f2.txt。'
      : '先独立核对 summary.txt。按已结算的八格顺序逐字节拼接各自的 step 文件，与总单比较。仅在完全相同时写本格文件，保留原总单。'
    const table = ids.filter(row => row.ref !== 'v').map(row => `- ${row.id} → step-${row.ref}.txt`)
    const summary = `${action} 总单恰好八行。顺序取主工作区 .superworker/state.json 中 ${cycle} 的 path，按 node 查表。并行分支的提交顺序可能不同。\n\n${table.join('\n')}`
    if (ref === 'f2') tasks.push(summary)
    else tasks.unshift(summary)
  }
  return `# ${cycle} · ${ref}（${host}）

${tasks.join('\n\n')}

快档和收尾均执行以下字节检查${ref === 'f2' || ref === 'v' ? '，另核对总单顺序和字节' : ''}。

\`\`\`pwsh
node -e "require('node:assert/strict').deepEqual(require('node:fs').readFileSync('${file}'), Buffer.from('${line.trimEnd()}\\n'))"
\`\`\`

只提交本格交付物，合回后主分支上本格恰好一笔提交。按 sw-conduct 的 [pipeline] 流程完成交接、结算及 advance。
`
}
