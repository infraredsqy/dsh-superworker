/* The V15 stage and its nameplate, held by relation rather than by a table of pixels:
 * - the narrow stage lifts the rail into a band above the scrolling frame, and the placement
 *   keeps the windows below that band while its field still fills at least the frame it was given;
 * - the stacked stage keeps the children under the main window and the wide one puts them beside it,
 *   with the pager outside the children column on the side the design puts it;
 * - only the children handed to one layout are boxed and roomed, while the pager counts the rest;
 * - the rail's visibility and its bar widths never follow the children, and its bar is one of two
 *   fixed lengths (the lit one longer) whatever rows a leg has;
 * - the nameplate meta is ordered host -> state -> readings -> fault, omits every fact it was not
 *   given, and never guesses a host. The DOM wiring that hands `hosts` in belongs to the shell.
 *
 *   node --test tests/client-overview-stage.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CHILD_MIN_W,
  CHILD_PAGE,
  CHILD_SHARE,
  GAP_X_MAX,
  GAP_X_MIN,
  GAP_X_SHARE,
  MAIN_MIN_W,
  NARROW_AT,
  RAIL_TOP_BAND,
  SCENE_INSET,
  SCENE_MAX_W,
  SOLO_MAX_W,
  STACK_AT,
  STACK_CHILD_INDENT,
  STACK_MAX_W,
  WIDE_PAD_X,
  layoutOverview,
  railBarWidth,
} from '../src/client/views/overview-geom.ts'
import { nameplateMetaOf } from '../src/client/views/overview-nameplate.ts'

const mainRows = 8
const rows = (n) => Array.from({ length: n }, () => 3)

/** Which break the given width stands in, all three answered from the same three facts. */
const at = (width, childRows, legCount, childTotal) =>
  layoutOverview({ stage: { width, height: 720 }, mainRows, childRows, legCount, childTotal })

test('the narrow stage lifts the rail into a band and starts its field below it', () => {
  const width = NARROW_AT
  const height = 760
  const two = layoutOverview({ stage: { width, height }, mainRows, childRows: rows(2), legCount: 3, childTotal: 5 })
  assert.equal(two.stack, true, 'the narrow stage did not stack')
  assert.equal(two.railTop, true, 'the narrow stage left its rail in the side lane')
  assert.equal(two.railVisible, true, 'a stage with three legs drew no rail')

  /* The band is reserved: nothing stands above it, the field fills the frame it leaves, and a page
   * that fits asks for no scroll of its own. */
  assert.ok(two.main.top >= RAIL_TOP_BAND, `the main window stands at ${two.main.top}, inside the ${RAIL_TOP_BAND}px rail band`)
  assert.ok(two.fieldHeight >= height - RAIL_TOP_BAND, `the field is ${two.fieldHeight}px, shorter than ${height - RAIL_TOP_BAND}px`)
  const short = layoutOverview({ stage: { width, height }, mainRows: 2, childRows: [], legCount: 2 })
  assert.equal(short.fieldHeight, height - RAIL_TOP_BAND, 'a page that fits still asked for a taller field than the frame below the band')
  assert.ok(short.main.top >= RAIL_TOP_BAND, 'a short page on the narrow stage stood its main window inside the rail band')

  /* The children stay under the main window, indented by one constant, never wider than it. */
  assert.equal(two.children.length, 2, `the layout boxed ${two.children.length} of the page's 2 children`)
  for (const child of two.children) {
    assert.equal(child.left, two.main.left + STACK_CHILD_INDENT, 'a child is not indented from the main window\'s left edge')
    assert.equal(child.width, two.main.width - STACK_CHILD_INDENT, 'a child is not the main window\'s width less the indent')
    assert.ok(child.top > two.main.top + two.main.height, 'a child on the narrow stage did not stand below the main window')
  }
  assert.ok(two.main.left >= 0 && two.main.left + two.main.width <= width, 'the narrow scene left the stage')
  assert.ok(two.children.every((child) => child.left + child.width <= width), 'a narrow child left the stage')
})

test('the stacked width keeps the rail in the side lane, and the wide width puts the children beside the main window', () => {
  const height = 720
  const stacked = layoutOverview({ stage: { width: STACK_AT, height }, mainRows, childRows: rows(2), legCount: 2, childTotal: 5 })
  assert.equal(stacked.stack, true, 'the stacked break did not stack')
  assert.equal(stacked.railTop, false, `the rail left its side lane at ${STACK_AT}px`)
  assert.equal(stacked.railVisible, true, 'the stacked stage lost its rail')
  assert.ok(stacked.main.width <= STACK_MAX_W, `the stacked main window is ${stacked.main.width}px, wider than ${STACK_MAX_W}px`)
  for (const child of stacked.children) {
    assert.equal(child.left, stacked.main.left + STACK_CHILD_INDENT, 'a stacked child is not indented from the main window')
    assert.equal(child.width, stacked.main.width - STACK_CHILD_INDENT, 'a stacked child is not the main window less the indent')
    assert.ok(child.top > stacked.main.top + stacked.main.height, 'a stacked child did not stand below the main window')
  }

  /* Just over the break the page turns: same legs, same rows, a side-by-side scene whose children sit
   * to the right of the main window and that never leaves the stage. */
  const wide = layoutOverview({ stage: { width: STACK_AT + 1, height: 720 }, mainRows, childRows: rows(2), legCount: 2, childTotal: 5 })
  assert.equal(wide.stack, false, 'the first width over the stacked break still stacked')
  assert.equal(wide.railTop, false, 'the wide stage lifted its rail')
  assert.equal(wide.children.length, 2, 'the wide stage boxed the wrong number of children')
  const first = wide.children[0]
  const last = wide.children[1]
  assert.ok(first.left >= wide.main.left + wide.main.width + GAP_X_MIN, `the children column stands only ${first.left - (wide.main.left + wide.main.width)}px from the main window`)
  assert.equal(first.left, last.left, 'the two wide children do not share one column')
  assert.equal(first.width, last.width, 'the two wide children have different widths')
  assert.ok(wide.main.left >= 0 && last.left + last.width <= STACK_AT + 1, 'the wide scene left the stage')
  assert.ok(wide.main.width >= MAIN_MIN_W, `the wide main window is ${wide.main.width}px, under its ${MAIN_MIN_W}px floor`)
  assert.ok(last.width >= CHILD_MIN_W, `the wide child window is ${last.width}px, under its ${CHILD_MIN_W}px floor`)
})

test('the wide scene keeps its pair of floors and its child share across the widths it serves', () => {
  for (const width of [STACK_AT + 1, 900, 1024, 1280, 1440]) {
    const one = layoutOverview({ stage: { width, height: 720 }, mainRows, childRows: rows(2), legCount: 2, childTotal: 2 })
    const main = one.main
    const kid = one.children[0]
    const gap = kid.left - (main.left + main.width)
    assert.ok(main.width >= MAIN_MIN_W, `${width}px: the main window fell to ${main.width}px`)
    assert.ok(kid.width >= CHILD_MIN_W, `${width}px: the child column fell to ${kid.width}px`)
    assert.ok(gap >= GAP_X_MIN, `${width}px: the gap fell to ${gap}px`)
    assert.ok(main.left >= 0 && kid.left + kid.width <= width, `${width}px: the scene left the stage`)
    /* The child column is a share of the scene, not a fixed pixel width: the wider the scene, the
     * wider the children stand, up to the scene's own ceiling. */
    const scene = Math.min(width - WIDE_PAD_X * 2 - SCENE_INSET * 2, SCENE_MAX_W)
    assert.equal(kid.width, Math.max(CHILD_MIN_W, Math.round(scene * CHILD_SHARE)), `${width}px: the child column left its share of the scene`)
    assert.equal(gap, Math.max(GAP_X_MIN, Math.min(GAP_X_MAX, Math.round(scene * GAP_X_SHARE))), `${width}px: the gap left its share of the scene`)
  }
  const solo = layoutOverview({ stage: { width: 1200, height: 720 }, mainRows, childRows: [], legCount: 2 })
  assert.ok(solo.main.width <= SOLO_MAX_W, `a lone main window grew to ${solo.main.width}px, over ${SOLO_MAX_W}px`)
  assert.equal(solo.children.length, 0, 'a stage with no children boxed some')
  assert.equal(solo.pager, undefined, 'a stage with no children drew a pager')
})

test('only the children of one page are boxed and roomed; the pager counts the rest', () => {
  const height = 760
  const onePage = layoutOverview({ stage: { width: 1100, height }, mainRows, childRows: [1, 1], legCount: 2, childTotal: CHILD_PAGE })
  assert.equal(onePage.children.length, 2, 'two children were not both boxed')
  assert.equal(onePage.pager, undefined, 'two children need no pager')

  const many = layoutOverview({ stage: { width: 1100, height }, mainRows, childRows: [1, 1], legCount: 2, childTotal: 5 })
  assert.equal(many.children.length, 2, `a page of two children boxed ${many.children.length} windows`)
  assert.notEqual(many.pager, undefined, 'five children over two pages drew no pager')
  assert.equal(many.pager.left, many.children[0].left, 'the pager does not share the children column\'s left edge')
  assert.equal(many.pager.width, many.children[0].width, 'the pager is not the children column\'s width')
  assert.ok(many.pager.top > many.children[1].top + many.children[1].height, 'the wide pager did not stand under the children column')
  /* Turning the pager on holds the columns in place: the children keep their column and width, and
   * the main window, taller than the column either way, keeps its own box. */
  assert.deepEqual(
    many.children.map((one) => [one.left, one.width, one.height, one.rowsRoom]),
    onePage.children.map((one) => [one.left, one.width, one.height, one.rowsRoom]),
    'the pager moved or resized the children column',
  )
  assert.deepEqual(many.main, onePage.main, 'turning a pager on moved the main window on the wide stage')

  const taller = layoutOverview({ stage: { width: 1100, height }, mainRows, childRows: [4, 4], legCount: 2, childTotal: 5 })
  assert.ok(taller.children[0].rowsRoom > many.children[0].rowsRoom, 'a child with more rows was given no more room than one with fewer')
  assert.equal(taller.children[0].rowsRoom, 4, 'the child\'s room did not follow its own rows')

  /* On the stacked stage the pager stands above the children column, still counting all of them. */
  const stacked = layoutOverview({ stage: { width: 760, height }, mainRows, childRows: [1, 1], legCount: 2, childTotal: 5 })
  assert.equal(stacked.pager === undefined, false, 'the stacked stage drew no pager for five children')
  assert.ok(stacked.pager.top > stacked.main.top + stacked.main.height, 'the stacked pager stands over the main window')
  assert.ok(stacked.pager.top < stacked.children[0].top, 'the stacked pager did not stand above the children column')
  assert.equal(stacked.pager.left, stacked.children[0].left, 'the stacked pager is not aligned with its children')
  assert.equal(stacked.pager.width, stacked.children[0].width, 'the stacked pager is not the width of its children')

  /* A page whose own children are gone has no pager even when the reading once held more. */
  const none = layoutOverview({ stage: { width: 760, height }, mainRows, childRows: [], legCount: 2, childTotal: 5 })
  assert.equal(none.pager, undefined, 'an empty page drew a pager')
})

test('the rail does not follow the children: its visibility is the line\'s and its bar is one of two lengths', () => {
  assert.equal(railBarWidth(0, false), 14, 'an idle bar with no rows is not the idle length')
  for (const rowCount of [0, 1, 2, 5, 10, 40]) {
    assert.equal(railBarWidth(rowCount, false), 14, `an idle bar with ${rowCount} rows changed length`)
    assert.equal(railBarWidth(rowCount, true), 24, `a lit bar with ${rowCount} rows changed length`)
  }
  assert.ok(railBarWidth(1, true) > railBarWidth(1, false), 'the lit bar is not longer than the idle one')

  const width = 1100
  const zero = layoutOverview({ stage: { width, height: 720 }, mainRows, childRows: [], legCount: 3 })
  for (const [childRows, childTotal] of [[[1], 1], [[1, 1], 2], [[4, 4], 5], [[9, 9, 9], 9]]) {
    const here = layoutOverview({ stage: { width, height: 720 }, mainRows, childRows, legCount: 3, childTotal })
    assert.equal(here.railVisible, zero.railVisible, `the rail came or went when the children changed to ${childRows.join('/')}`)
    assert.equal(here.railTop, zero.railTop, `the rail moved lanes when the children changed to ${childRows.join('/')}`)
  }
  assert.equal(layoutOverview({ stage: { width, height: 720 }, mainRows, childRows: [], legCount: 0 }).railVisible, false, 'a line with no legs drew a rail')
  assert.equal(layoutOverview({ stage: { width, height: 720 }, mainRows, childRows: [], legCount: 1 }).railVisible, true, 'a line with one leg drew no rail')
  const narrow = layoutOverview({ stage: { width: NARROW_AT, height: 720 }, mainRows, childRows: [], legCount: 1 })
  assert.equal(narrow.railTop, true, 'the narrow lane did not lift for a single leg')
})

test('the nameplate meta orders host, state, readings and fault, and omits what it was not given', () => {
  const full = nameplateMetaOf({ host: 'dsh', stateWord: 'running', readings: 'standard · auto', faultWord: 'stopped' })
  assert.deepEqual(full.map((item) => item.kind), ['host', 'state', 'readings', 'fault'], 'the meta facts are not in host -> state -> readings -> fault order')
  assert.equal(full[0].text, 'DSH', 'the host fact carries the platform\'s own label')
  assert.equal(full[1].text, 'running', 'the state word is not the one given')
  assert.equal(full[2].text, 'standard · auto', 'the reading is not the one given')
  assert.equal(full[3].text, 'stopped', 'the fault word is not the one given')

  const stateOnly = nameplateMetaOf({ stateWord: 'done' })
  assert.deepEqual(stateOnly, [{ kind: 'state', text: 'done' }], 'a nameplate with only a state carried another fact')
  assert.deepEqual(nameplateMetaOf({}), [], 'a nameplate given no facts carried one')
  assert.deepEqual(nameplateMetaOf({ host: '   ', stateWord: null, readings: null, faultWord: undefined }), [], 'blank facts were still drawn')

  /* A missing host is not guessed: the host item is simply absent from every other meta line. */
  for (const host of [undefined, null, '', '   ']) {
    const items = nameplateMetaOf({ host, stateWord: 'running', readings: 'standard' })
    assert.equal(items.some((item) => item.kind === 'host'), false, `host ${JSON.stringify(host)} was guessed into the meta line`)
    assert.deepEqual(items.map((item) => item.kind), ['state', 'readings'], 'a missing host disturbed the order of the other facts')
  }

  /* A named host is spelled exactly as the host vocabulary spells it — known platforms get their
   * label, an unknown word stays its own word — and a change of host changes only the host fact. */
  const codex = nameplateMetaOf({ host: 'codex', stateWord: 'running' })
  assert.equal(codex[0].text, 'Codex', 'a known host was not spelled with its own label')
  const unknown = nameplateMetaOf({ host: ' some-other-host ', stateWord: 'running' })
  assert.equal(unknown[0].text, 'some-other-host', 'an unknown host was re-spelled or kept padded')
  const antigravity = nameplateMetaOf({ host: 'Antigravity', stateWord: 'running' })
  assert.equal(antigravity[0].text, 'Antigravity', 'a known host in mixed case was not recognised')
  const changed = nameplateMetaOf({ host: 'dsh', stateWord: 'running' })
  const moved = nameplateMetaOf({ host: 'codex', stateWord: 'running' })
  assert.equal(changed[0].text === moved[0].text, false, 'a change of host did not reach the nameplate')
  assert.deepEqual(changed.slice(1), moved.slice(1), 'a change of host disturbed the facts beside it')
})
