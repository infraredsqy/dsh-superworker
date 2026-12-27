/* The 当前页's cockpit: the idle-stage judgment, the celebration burst's finiteness, the stage's
 * sentences, and the shape of the wiring the components hold.
 *
 * What is locked here are the invariants a wrong implementation would break, not the look: a line
 * being worked or at a person's gate never fronts the cockpit; a record's odd corners fall back to
 * the older empty sentence rather than into a cockpit that would lie; the burst is bounded in count
 * and dies on its own deadline; the drawer carries the explicit start press and no line door; the
 * celebration owns the stage while it stands and the drawer stands down with it.
 *
 *   node --test tests/client-overview-cockpit.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cockpitKindOf } from '../src/client/views/panel-frame.ts'
import { BURST_COUNT_MAX, BURST_DELAY_MAX, BURST_LIFE_MAX, BURST_TOTAL, burstAt, burstPlan } from '../src/client/views/overview-finish-burst.ts'
import { emphasizeNumbers, finishWords, lastDoneName, readyPlanSaid } from '../src/client/shared/words.ts'
import { zh } from '../src/client/locales/zh.ts'

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const drawerText = readFileSync(join(repoRoot, 'src', 'client', 'views', 'overview-launch.tsx'), 'utf8')
const finishText = readFileSync(join(repoRoot, 'src', 'client', 'views', 'overview-finish.tsx'), 'utf8')
const panelText = readFileSync(join(repoRoot, 'src', 'client', 'views', 'panel.tsx'), 'utf8')
/* The overview's styles are a family of sheets under `styles/overview/`; the viewport-units ban
 * ranges over the family whole, in the manifest's cascade order. */
const overviewSheets = ['overview/stage.css', 'overview/windows.css', 'overview/cockpit.css', 'overview/drawer.css', 'overview/celebration.css']
const sheetText = overviewSheets.map((one) => readFileSync(join(repoRoot, 'src', 'client', 'styles', one), 'utf8')).join('\n')

/** The translator the words tests read through: the bundled table, with placeholders filled. */
const t = (key, params) => String(zh[key]).replace(/\{(\w+)\}/gu, (_, name) => String(params?.[name] ?? `{${name}}`))

/* ---- the cockpit judgment ---- */

const judged = (over) => cockpitKindOf({
  noRecord: false,
  inFlight: false,
  readyCount: 0,
  runnable: false,
  finished: false,
  ...over,
})

test('the cockpit: no record is the welcome, a live line is no cockpit at all', () => {
  assert.equal(judged({ noRecord: true }), 'uninit', 'a workspace with no record fronts the welcome')
  assert.equal(judged({ inFlight: true, readyCount: 2 }), null, 'a line being worked fronts the windows, not the cockpit')
  assert.equal(judged({ inFlight: true, readyCount: 0, finished: true }), null, 'a line at a gate fronts the windows too')
})

test('the cockpit: ready beats done, and the turned-over stage needs a delivered line', () => {
  assert.equal(judged({ readyCount: 1, finished: true }), 'ready', 'lines waiting to launch outrank the turned-over stage')
  assert.equal(judged({ readyCount: 1, runnable: true }), 'ready', 'the ready stage does not wait on anything else')
  assert.equal(judged({ runnable: false, finished: true }), 'done', 'everything delivered and nothing waiting is the turned-over stage')
  assert.equal(judged({ runnable: true, finished: false }), null, 'undelivered cells with no line to launch are no cockpit')
  assert.equal(judged({ runnable: false, finished: false }), null, 'nothing delivered and nothing waiting is the older empty sentence')
})

/* ---- the burst's finiteness ---- */

/** A deterministic stand-in for Math.random, so a plan is repeatable. */
function seeded(seed) {
  let held = seed
  return () => {
    held = (held * 1103515245 + 12345) % 2147483648
    return held / 2147483648
  }
}

test('the burst plan is bounded: the count has a ceiling and every life has both ends', () => {
  for (const width of [200, 640, 1200, 4000]) {
    const parts = burstPlan(width, 400, seeded(width))
    assert.ok(parts.length <= BURST_COUNT_MAX, `a ${width}px stage planned ${parts.length} particles`)
    for (const part of parts) {
      assert.ok(part.delay >= 0 && part.delay <= BURST_DELAY_MAX, 'a particle appears after the deadline')
      assert.ok(part.life > 0 && part.life <= BURST_LIFE_MAX, 'a particle lives past the budget')
      assert.ok(Number.isFinite(part.size) && part.size > 0, 'a particle has no drawn size')
    }
  }
  assert.equal(burstPlan(1200, 400).length, burstPlan(1200, 400).length, 'the same stage plans the same burst')
})

test('the burst dies on its own deadline: nothing is drawn before its delay or after the total', () => {
  const parts = burstPlan(800, 400, seeded(7))
  assert.deepEqual(burstAt(parts, 0, 800, 400), [], 'nothing is drawn at the burst\u2019s first instant')
  for (const age of [100, 600, BURST_DELAY_MAX, 1200]) {
    for (const spot of burstAt(parts, age, 800, 400)) {
      assert.ok(Number.isFinite(spot.x) && Number.isFinite(spot.y), `a particle at ${age}ms stands nowhere`)
      assert.ok(spot.alpha >= 0 && spot.alpha <= 1, `a particle at ${age}ms glows outside its own ink`)
    }
  }
  assert.deepEqual(burstAt(parts, BURST_TOTAL, 800, 400), [], 'the deadline leaves nothing drawn')
  assert.deepEqual(burstAt(parts, BURST_TOTAL + 60_000, 800, 400), [], 'long after, still nothing')
})

test('the burst thins toward the copy, and the drawing carries a stop and a cleanup', () => {
  const parts = burstPlan(1200, 400, seeded(11))
  const mid = burstAt(parts, 1200, 1200, 400)
  for (const spot of mid) {
    const off = Math.abs(spot.x - 600)
    if (off < 120) assert.equal(spot.alpha, 0, 'the copy band sits under confetti')
  }
  /* The loop ends on the deadline, not on luck, and unmounts its frame: the two lines a stuck
   * celebration would not have. */
  assert.ok(finishText.includes('age < BURST_TOTAL'), 'the draw loop runs past its own deadline')
  assert.ok(finishText.includes('cancelAnimationFrame(raf)'), 'the burst leaves its frame callback behind')
})

/* ---- the sentences ---- */

test('the ready plan says the wave, the whole, and the gate in one sentence', () => {
  const said = readyPlanSaid(t, { firstWave: 2, totalNodes: 6, checkpoints: 1 })
  assert.equal(said, '首轮会同时开启 2 个任务，共 6 个节点，中途有 1 处需要你确认。')
  assert.equal(
    readyPlanSaid(t, { firstWave: 1, totalNodes: 3, checkpoints: 0 }),
    '将从第 1 个任务开始推进，共 3 个节点，全程自动推进，完成后提醒你验收。',
  )
  assert.equal(
    readyPlanSaid(t, { firstWave: 1, totalNodes: 1, checkpoints: 0 }),
    '共 1 个节点，启动后立即开始推进',
    'a one-node line says its short sentence instead of a plan',
  )
})

test('the finished line is named by its last cell, then its title, then its id', () => {
  assert.equal(lastDoneName({ cycleId: 'c1', title: 'a line', lastNodeId: 'n1', lastNodeTitle: 'the cell' }), 'the cell')
  assert.equal(lastDoneName({ cycleId: 'c1', title: 'a line', lastNodeId: null }), 'a line')
  assert.equal(lastDoneName({ cycleId: 'c1' }), 'c1', 'a record that named neither still says who it is')
})

test('the celebration sentence drops what the record did not measure', () => {
  const done = { cycleId: 'c1', title: 'UI 主题重构', endedAt: new Date(0), completedCount: 4, elapsedSeconds: 862 }
  assert.equal(
    finishWords(t, done, 4).detail,
    '用 14分22秒 顺利完成了 4 个节点，干得漂亮。',
  )
  assert.equal(finishWords(t, { ...done, elapsedSeconds: null }, 4).detail, '顺利完成了 4 个节点，干得漂亮。')
  assert.equal(finishWords(t, { ...done, elapsedSeconds: 862 }, null).detail, '用时 14分22秒，干得漂亮。')
  assert.equal(finishWords(t, { ...done, elapsedSeconds: null }, null).detail, '顺利完成，干得漂亮。')
  assert.equal(finishWords(t, done, 4).title, '「UI 主题重构」已完成！')
})

test('the digit runs of a sentence are the emphasis, and nothing else is', () => {
  const pieces = emphasizeNumbers('首轮会同时开启 2 个任务，共 6 个节点')
  assert.deepEqual(
    pieces.filter((one) => typeof one !== 'string').map((one) => one.n),
    ['2', '6'],
    'only the numbers are lifted',
  )
  assert.equal(emphasizeNumbers('没有数字的一句话').length, 1, 'a sentence with no numbers is one piece')
})

/* ---- the wiring's shape ---- */

test('the drawer carries the explicit start and the graph door, and no line door', () => {
  assert.ok(drawerText.includes('superworker-odrawer-handle'), 'the fold\u2019s handle is the drawer\u2019s standing face')
  assert.ok(drawerText.includes('aria-expanded'), 'the handle\u2019s word says which way the fold stands')
  assert.ok(drawerText.includes('superworker-odrawer-go'), 'the start press has no face of its own')
  assert.ok(drawerText.includes('ROUTE_SKILL'), 'the graph door wears its invocation')
  assert.ok(!drawerText.includes('CONDUCT_SKILL'), 'the drawer carries the line skill\u2019s door')
  assert.ok(!drawerText.includes('launch-corner'), 'the drawer is not the shared corner; the corner belongs to the two record-one views')
  const cornerText = readFileSync(join(repoRoot, 'src', 'client', 'views', 'launch-corner.tsx'), 'utf8')
  assert.ok(cornerText.includes('superworker-ofab-pin'), 'the shared corner itself is untouched for the pages that hang on it')
})

test('the celebration owns the stage: the drawer stands down while it stands, and plain draws no burst', () => {
  assert.ok(panelText.includes('hidden={celebration !== null}'), 'the drawer does not stand down on the celebration')
  assert.ok(panelText.includes("cockpitSurface ? ' is-cockpit' : ''"), 'the cockpit\u2019s ground is a page state, worn only while a cockpit or the celebration owns the page')
  assert.ok(panelText.includes("effectiveTab !== 'overview' ? null : (\n        <OverviewFinish"), 'the celebration lays over the page from its root, and only on the \u5f53\u524d\u9875\u2019s own tab')
  assert.ok(finishText.includes("plain ? <PlainMark /> : <Emblem />"), 'the two looks draw different marks')
  assert.ok(finishText.includes("{!plain ? <canvas className=\"superworker-ofin-canvas\" aria-hidden=\"true\" /> : null}"),
    'the plain skin mounts no canvas at all')
})

test('the panel hands the stage its style, its retry target, and the initialization move', () => {
  assert.ok(panelText.includes('mapStyle={stored.mapStyle}'), 'the windows draw in the reader\u2019s chosen look')
  assert.ok(panelText.includes('onRetry={readonlySeat || retry === null ? undefined : pressRetry}'), 'the floating retry draws only on a target a read seat may answer')
  assert.ok(panelText.includes('onPress: consultInit'), 'the welcome move is the initialization session')
  assert.ok(panelText.includes("glyph: 'init'"), 'the welcome press wears the initialization glyph')
})

test('the sheets keep the stage off the viewport units', () => {
  assert.ok(!/\d(?:\.\d+)?(?:vh|vw)\b/.test(sheetText), 'the overview sheet states a viewport-relative size')
})
