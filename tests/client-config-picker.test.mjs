/* The settings page's line category: the picker is the lens pill the rest of the panel answers
 * "which line am I reading" through, no longer the bare-id native select.
 *
 * The pane's two reads are stubbed at the port (the real road shells out to the engine), so a case
 * lays a reading down and judges what grew from it: the pill names the picked line the record's way
 * (its title, or the id when none was written — the same judgment `lineName` makes on every road),
 * the list stands every line as a row in two labelled groups when both hold a line, a row's press
 * re-reads that line, and the head keeps no native select.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 *   node --test tests/client-config-picker.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, mountBuiltPanel } from './helpers/client-shell.mjs'
import { fakeSettingsForm } from './helpers/dsh-standins.mjs'

const json = (value) => JSON.stringify(value, null, 2) + '\n'

/**
 * Two lines in play (one with a round in hand, one at rest) and one delivered line, every one of
 * them titled — the delivered one via a completed cell, the record's own derivation. A wide reading
 * with one known key gives the page a section to draw beside the line category.
 */
const configRecord = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      n1: { title: 'the open cell', mode: 'auto', status: 'todo', dependencies: [], created_at: '2026-01-01T00:00:00.000Z' },
      n2: { title: 'the delivered cell', mode: 'auto', status: 'todo', completed_at: '2026-01-02T03:00:00.000Z', dependencies: [], created_at: '2026-01-01T00:00:00.000Z' },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      { id: 'live-line', title: '让角色动画的分段参数经得起看', status: 'active', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-02T00:00:00.000Z', nodes: ['n1'], holding: [{ id: 'n1', since: '2026-01-02T00:00:00.000Z' }], path: [] },
      { id: 'rest-line', title: '重做状态机：动作和位移共用一条时间轴', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T12:00:00.000Z', nodes: [], holding: [], path: [] },
      { id: 'done-line', title: 'AI 模型娘桌面打工小屋主线工程', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-02T03:00:00.000Z', nodes: ['n2'], holding: [], path: [] },
    ],
  }),
  '.superworker/instructions.json': json({
    instructions: [{ id: 'i1', text: 'a sentence', scope: 'global', target: 'stage', state: 'live', cycle: null, node: null, at: '2026-01-01T00:00:00.000Z' }],
  }),
  '.superworker/issues/issues.json': json({ issues: {} }),
  '.superworker/sparks.json': json({ version: 1, sparks: {} }),
})

/** A wide reading: one key, so the page has a general section and the line category has rows to grow. */
const wideReading = () => ({
  workspaceRoot: 'C:\\workspace-for-the-render-check',
  ok: true,
  text: '',
  refusal: null,
  entries: { parallel: { value: '3', layer: 'project' } },
})

/** A line reading: the knob the line layer can carry, so the line category grows a row for it. */
const lineReading = (value) => ({
  workspaceRoot: 'C:\\workspace-for-the-render-check',
  ok: true,
  text: '',
  refusal: null,
  entries: { parallel: { value, layer: 'cycle', layers: ['cycle', 'project', 'global'] } },
})

/** Mount, stub the two reads, open the settings view, and hand the line category's own pieces back. */
async function lineCategory() {
  const mounted = await mountBuiltPanel({ record: configRecord(), settingsForm: fakeSettingsForm({}) })
  const lineReads = []
  mounted.port.readConfig = async () => wideReading()
  mounted.port.readLineConfig = async (_session, _root, cycle) => {
    lineReads.push(cycle)
    return lineReading('2')
  }
  const opened = await mounted.openView('pane-config')
  assert.notEqual(opened, undefined, 'the settings view is reachable from its door')
  await mounted.settle()
  const section = mounted.container.querySelector('#pane-config .superworker-cfgsec[data-cat="line"]')
  assert.notEqual(section, null, 'the record holds lines, so the line category stands')
  return { mounted, section, lineReads }
}

const press = async (mounted, control) => {
  await mounted.act(async () => { control.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
}

test('the line category picks its line through the lens pill, not a bare-id select', { skip: bundleSkip }, async () => {
  const { mounted, section, lineReads } = await lineCategory()
  try {
    const head = section.querySelector('.superworker-cfgsechead')
    assert.equal(head.querySelector('select'), null, 'the head carries no native select any more')
    const pill = head.querySelector('.superworker-lens-pill')
    assert.notEqual(pill, null, 'the picker is the lens pill')
    /* The in-service line wins the default pick, and the pill names it the record's way. */
    assert.ok(pill.textContent.includes('让角色动画的分段参数经得起看'),
      'the pill names the picked line by its record title, not its id')
    assert.ok(pill.textContent.includes('进行中') === false, 'the pill prints the name only; the state word is the head\'s own reading')
    assert.equal(head.querySelector('.superworker-linehead-state')?.textContent, '进行中',
      'the state word stands beside the pill, saying which line is in hand')
    assert.deepEqual(lineReads, ['live-line'], 'the line in hand was read')

    /* The list opens under the pill: every line a row, the work first, the delivered after, and
     * both groups labelled while both hold a line. */
    await press(mounted, pill)
    const pop = section.querySelector('.superworker-lens-pop')
    assert.notEqual(pop, null, 'the press opens the list')
    const rows = [...pop.querySelectorAll('.superworker-lens-item')]
    assert.deepEqual(rows.map((one) => one.getAttribute('data-cycle')), ['live-line', 'rest-line', 'done-line'],
      'the work\'s lines lead in record order, the delivered line follows')
    assert.equal(rows.find((one) => one.getAttribute('data-cycle') === 'done-line').getAttribute('aria-pressed'), 'false',
      'the delivered line is a row too — a line needs its knobs set before it holds a cell, and after')
    const labels = [...pop.querySelectorAll('.superworker-lens-group')].map((one) => one.textContent)
    assert.deepEqual(labels, ['在办', '已归档'], 'two readings stand in one list, so both groups are labelled')
    assert.equal(rows[0].getAttribute('aria-pressed'), 'true', 'the line the page reads is where the reader is')

    /* A row's press picks its line: the pill renames, the line is re-read, the list folds. */
    await press(mounted, rows[2])
    assert.equal(section.querySelector('.superworker-lens-pop'), null, 'the list closed with the pick')
    assert.ok(section.querySelector('.superworker-lens-pill').textContent.includes('AI 模型娘桌面打工小屋主线工程'),
      'the pill names the line now in hand')
    assert.deepEqual(lineReads, ['live-line', 'done-line'], 'the newly picked line was read')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

/* ── The route row: the host's live catalogue, drawn as a grouped picker ─────────────────────── */

const routeReading = (value, layer = 'project') => ({
  workspaceRoot: 'C:\\workspace-for-the-render-check',
  ok: true,
  text: '',
  refusal: null,
  routes: [
    { provider: 'zai', model: 'glm-5.4', name: 'GLM-5.4', providerName: 'Z.ai' },
    { provider: 'google', model: 'flash', name: 'Flash-Lite Latest (free tier)', providerName: 'Google' },
  ],
  entries: { model: { value, layer, layers: ['cycle', 'project'] } },
})

test('the project route row offers the host catalogue, grouped by provider, and writes the route back', { skip: bundleSkip }, async () => {
  const mounted = await mountBuiltPanel({ record: configRecord(), settingsForm: fakeSettingsForm({}) })
  const writes = []
  try {
    mounted.port.readConfig = async () => routeReading('-')
    mounted.port.readLineConfig = async () => lineReading('2')
    mounted.port.setConfig = async (_session, _root, key, value) => {
      writes.push([key, value])
      return { ok: true, text: '' }
    }
    await mounted.openView('pane-config')
    await mounted.settle()
    const row = mounted.container.querySelector('#pane-config .superworker-cfgrow[data-key="model"]')
    assert.notEqual(row, null, 'the route is a row on the project page: the project layer can state it')
    const select = row.querySelector('select')
    assert.notEqual(select, null, 'the route draws as a picker, so no route has to be typed')

    /* The one choice that is not a route: on this layer it means the host's own default model. */
    assert.equal(select.value, '', 'an unstated reading stands on the empty choice, and on nothing else')
    const groups = [...select.querySelectorAll('optgroup')]
    assert.deepEqual(groups.map((group) => group.getAttribute('label')), ['Z.ai', 'Google'],
      'one group per provider, in the host\'s order')
    const options = [...select.querySelectorAll('option')].map((option) => [option.value, option.textContent])
    assert.deepEqual(options, [
      ['', '跟随 DSH 默认模型'],
      ['zai/glm-5.4', 'GLM-5.4'],
      ['google/flash', 'Flash-Lite Latest (free tier)'],
    ], 'the value is the route the engine carries; the label is the provider\'s own name for the model')

    await mounted.act(async () => {
      select.value = 'zai/glm-5.4'
      select.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(writes, [['model', 'zai/glm-5.4']], 'the pick writes the route, and nothing else')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a route the host no longer advertises keeps its own option, and choosing the empty one takes the entry off', { skip: bundleSkip }, async () => {
  const mounted = await mountBuiltPanel({ record: configRecord(), settingsForm: fakeSettingsForm({}) })
  const unset = []
  try {
    mounted.port.readConfig = async () => routeReading('open-design/retired-model')
    mounted.port.readLineConfig = async () => lineReading('2')
    mounted.port.unsetConfig = async (_session, _root, key) => {
      unset.push(key)
      return { ok: true, text: '' }
    }
    await mounted.openView('pane-config')
    await mounted.settle()
    const select = mounted.container.querySelector('#pane-config .superworker-cfgrow[data-key="model"] select')
    assert.equal(select.value, 'open-design/retired-model', 'the record is the truth, so the route in force selects itself')
    const extra = [...select.querySelectorAll('option')].find((option) => option.value === 'open-design/retired-model')
    assert.notEqual(extra, undefined, 'a route the catalogue dropped becomes an option of its own, never a silent snap')
    assert.equal(extra.textContent, 'open-design/retired-model', 'with no name to show, the route stands as it is spelled')

    await mounted.act(async () => {
      select.value = ''
      select.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(unset, ['model'], 'the empty choice is the one road off this layer')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a record with only work lines: the list stands unlabelled — one reading needs no header', { skip: bundleSkip }, async () => {
  /* The delivered line leaves the record: its cell goes adrift (no other line owns it), and the
   * two survivors are both in play. */
  const trimmed = configRecord()
  const state = JSON.parse(trimmed['.superworker/state.json'])
  state.cycles = state.cycles.filter((one) => one.id !== 'done-line')
  trimmed['.superworker/state.json'] = json(state)
  const mounted = await mountBuiltPanel({ record: trimmed, settingsForm: fakeSettingsForm({}) })
  try {
    mounted.port.readConfig = async () => wideReading()
    mounted.port.readLineConfig = async () => lineReading('2')
    await mounted.openView('pane-config')
    await mounted.settle()
    const section = mounted.container.querySelector('#pane-config .superworker-cfgsec[data-cat="line"]')
    await press(mounted, section.querySelector('.superworker-lens-pill'))
    const pop = section.querySelector('.superworker-lens-pop')
    assert.equal(pop.querySelectorAll('.superworker-lens-group').length, 0,
      'a lone group is the list\'s own shape; a header over it would say what the list already shows')
    assert.equal(pop.querySelectorAll('.superworker-lens-item').length, 2, 'every line still a row')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})
