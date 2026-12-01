/* Which rows a window draws: how each event folds, what a row carries, how many the window keeps,
 * and the dispatch anchors that chain a child to the call that named it.
 *
 *   node --test tests/model-overview/rows.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readOverview } from '../../src/model/index.ts'
import { MAIN, snapshot, mainRow, childRow, said, call, result, catalog, dispatched, anchorOf } from './helpers.mjs'
/* ---- which rows ---------------------------------------------------------- */

test('a failed tool call folds into a fail row, the reason whole', () => {
  const reading = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN) }),
    events: {
      'c-1': [
        call(1, 'call-1', 'bash', { command: 'npx vitest run superworker-core' }),
        result(2, 'call-1', '', { name: 'ToolFailure', code: 'tests-failed', reason: '2 个用例：覆盖后默认值丢了' }),
      ],
    },
  })
  const kinds = reading.children[0].rows.map((r) => r.kind)
  assert.deepEqual(kinds, ['run', 'fail'])
  const failed = reading.children[0].rows[1]
  assert.equal(failed.text, '2 个用例：覆盖后默认值丢了')
  assert.equal(failed.full, '2 个用例：覆盖后默认值丢了')
})

test('each row carries what it is, the one body, and the whole content', () => {
  const reading = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN) }),
    events: {
      'c-1': [
        said(1, '先看先例', '条目级合并要认出插件自己声明的域。覆盖和缺省分开存。'),
        call(2, 'call-1', 'read', { file_path: 'src/model/contract.ts' }),
        call(3, 'call-2', 'edit', { file_path: 'packages/superworker-core/merge.ts' }),
        call(4, 'call-3', 'subagent', { description: '同步 merge 一节', prompt: '…' }),
      ],
    },
  })
  const rows = reading.children[0].rows
  assert.deepEqual(rows.map((r) => r.kind), ['think', 'output', 'read', 'write', 'dispatch'])
  assert.equal(rows[0].text, '先看先例')
  assert.equal(rows[1].text, '条目级合并要认出插件自己声明的域。')
  assert.equal(rows[1].full, '条目级合并要认出插件自己声明的域。覆盖和缺省分开存。')
  assert.equal(rows[2].text, 'src/model/contract.ts')
  assert.equal(rows[3].text, 'packages/superworker-core/merge.ts')
  assert.equal(rows[4].text, '同步 merge 一节')
})

test('one tool table: the feed files a name the way the concise drawing files it', () => {
  /* The feed's row kind is a projection of DSH's own tool categories, so a name outside the row
   * vocabulary the fold once spelled by hand stays in step with the concise line above it: a command
   * DSH files under `commands` (or `code`) draws as a run, and a name DSH does not know — the retired
   * `str_replace_editor` — draws as the neutral tool, named as itself rather than as a write. */
  const reading = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN) }),
    events: {
      'c-1': [
        call(1, 'call-1', 'exec_command', { command: 'npx vitest run superworker-core' }),
        call(2, 'call-2', 'run_code', { code: 'print(1)' }),
        call(3, 'call-3', 'str_replace_editor', { file_path: 'packages/superworker-core/merge.ts' }),
        call(4, 'call-4', 'grep', { pattern: 'merge' }),
      ],
    },
  })
  const rows = reading.children[0].rows
  assert.deepEqual(rows.map((r) => r.kind), ['run', 'run', 'tool', 'tool'], `the feed filed ${rows.map((r) => r.kind)}`)
  assert.equal(rows[0].text, 'npx vitest run superworker-core', 'a command DSH knows drew its command, not its tool name')
  assert.equal(rows[2].text, 'str_replace_editor', 'a name DSH does not know was named as something else')
})

test("a run's output folds a second run row after the command; other tools' results fold to nothing", () => {
  const reading = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN) }),
    events: {
      'c-1': [
        call(1, 'call-1', 'bash', { command: 'npx vitest run superworker-core' }),
        result(2, 'call-1', '14 个用例通过，0 失败'),
        call(3, 'call-2', 'read', { file_path: 'src/model/contract.ts' }),
        result(4, 'call-2', 'one long file the feed does not repeat'),
      ],
    },
  })
  const rows = reading.children[0].rows
  assert.deepEqual(rows.map((r) => r.kind), ['run', 'run', 'read'])
  assert.equal(rows[0].text, 'npx vitest run superworker-core')
  /* A comma is no sentence end: the short output is the body whole, as the demo's row is. */
  assert.equal(rows[1].text, '14 个用例通过，0 失败')
  assert.equal(rows[1].full, '14 个用例通过，0 失败')
})

test("a command opening on a line break draws no wordless row, yet its result still answers", () => {
  const reading = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN) }),
    events: {
      'c-1': [
        call(1, 'call-1', 'bash', { command: '\n npx vitest run superworker-core' }),
        result(2, 'call-1', '14 个用例通过'),
      ],
    },
  })
  const rows = reading.children[0].rows
  assert.deepEqual(rows.map((r) => r.kind), ['run'], 'the result lost its answer for want of the call id')
  assert.equal(rows[0].text, '14 个用例通过')
})

test('a person\'s prompt folds into the one `input` row above the reply', () => {
  /* The feed is read as the conversation's own transcript, and a reply with nothing above it is a
   * fragment: the prompt it was handed is the one row the conversation did not say. DSH writes it as
   * a `user/message`, whose own blocks are `data.content` — the event *is* the surface message here,
   * where an assistant's wraps one under `data.message`. */
  const reading = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN) }),
    events: {
      'c-1': [
        { type: 'user/message', time: 1, data: { content: [{ type: 'text', text: '继续' }], source: { kind: 'user' }, role: 'user' } },
        said(2, undefined, '接着做。'),
      ],
    },
  })
  assert.deepEqual(reading.children[0].rows.map((row) => [row.kind, row.text]), [['input', '继续'], ['output', '接着做。']])
})

test('the context the harness injects is not the conversation\'s prompt: its own producer says so', () => {
  /* Every user-role message arrives as this same event, and `source.kind` is the one thing that tells
   * a person's word from the machinery delivering it. Drawn, the runtime snapshot, the instruction
   * file and the skill catalog would bury the prompt they arrive beside. */
  const reading = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN) }),
    events: {
      'c-1': [
        { type: 'user/message', time: 1, data: { content: [{ type: 'text', text: 'Instructions from: ~/.dsh/AGENTS.md' }], source: { kind: 'agent-instructions', form: 'instructions' } } },
        { type: 'user/message', time: 2, data: { content: [{ type: 'text', text: 'Current working directory: ...' }], source: { kind: 'runtime-context', form: 'snapshot' } } },
        { type: 'user/message', time: 3, data: { content: [{ type: 'text', text: 'child settled' }], source: { kind: 'subagent-settled', form: 'notice' } } },
        /* No readable `source` at all: the kind is required, so this is not read as a person either. */
        { type: 'user/message', time: 4, data: { content: [{ type: 'text', text: '无主的一句话' }] } },
      ],
    },
  })
  assert.deepEqual(reading.children[0].rows, [])
})

test("arguments nothing can be read off leave the tool's own name, nothing invented", () => {
  const reading = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN) }),
    events: { 'c-1': [call(1, 'call-1', 'read', { unreadable: true })] },
  })
  const row = reading.children[0].rows[0]
  assert.equal(row.kind, 'read')
  assert.equal(row.text, 'read')
  assert.equal(row.full, 'read')
})

test('a window draws only the most recent rows it has room for, in the order they happened', () => {
  const events = [1, 2, 3, 4, 5].map((at) => said(at, undefined, `sentence ${at}`))
  const reading = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN) }),
    events: { 'c-1': events },
    capacity: 3,
  })
  assert.deepEqual(reading.children[0].rows.map((r) => r.text), ['sentence 3', 'sentence 4', 'sentence 5'])
  const uncapped = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN) }),
    events: { 'c-1': events },
  })
  assert.equal(uncapped.children[0].rows.length, 5)
})

test('v3: the activation name and the catalog name are the chain, and the sentence is never read', () => {
  const reading = dispatched(
    [
      call(1, 'call-1', 'subagent', { description: '复审节点', prompt: '…', name: 'review-45567ffa' }),
      catalog(2, {
        version: 3,
        childId: 'c-1',
        childCreatedAt: 2,
        mode: 'continuable',
        label: '复审节点 45567ffa 第 1 轮',
        name: 'review-45567ffa',
      }),
      /* The sentence says nothing about the child: only the activation's own name does. */
      result(3, 'call-1', 'the words a v0 log would have spelled are absent here', undefined, {
        meta: { kind: 'activation', name: 'review-45567ffa' },
      }),
    ],
    ['c-1'],
  )
  assert.equal(reading.main.rows[0].callId, 'call-1')
  assert.equal(anchorOf(reading, 'c-1'), 'call-1')
})

test('three concurrent dispatches: every window keeps the call that named it, not the catalogue beside it', () => {
  /* The log's real interleaving: the three calls come back to back, and each catalogue and
   * its result lands after some later call — the entry next to a call belongs to another one. */
  const reading = dispatched(
    [
      call(10, 'call-a', 'subagent', { description: 'A 调研', prompt: '…' }),
      call(11, 'call-b', 'subagent', { description: 'B 调研', prompt: '…' }),
      call(12, 'call-c', 'subagent', { description: 'C 调研', prompt: '…' }),
      catalog(13, { version: 0, childId: 'c-b', childCreatedAt: 13, mode: 'continuable', label: 'B 调研' }),
      result(14, 'call-c', 'started subagent c-c'),
      catalog(15, { version: 0, childId: 'c-c', childCreatedAt: 15, mode: 'continuable', label: 'C 调研' }),
      result(16, 'call-a', 'started subagent c-a'),
      catalog(17, { version: 0, childId: 'c-a', childCreatedAt: 17, mode: 'continuable', label: 'A 调研' }),
      result(18, 'call-b', 'started subagent c-b'),
    ],
    ['c-a', 'c-b', 'c-c'],
  )
  assert.equal(anchorOf(reading, 'c-a'), 'call-a')
  assert.equal(anchorOf(reading, 'c-b'), 'call-b')
  assert.equal(anchorOf(reading, 'c-c'), 'call-c')
})

test('a continuation that opens a fresh child anchors that child, not the session its arguments name', () => {
  /* The log's real shape: the arguments name the session to continue (`c-old`), while the answer and
   * the catalogue it wrote at that moment name the child the continuation opened (`c-new`). */
  const reading = dispatched(
    [
      call(1, 'call-9', 'subagent_continue', { description: 'Recover M1 requirement context', sessionId: 'c-old' }),
      catalog(2, {
        version: 0,
        childId: 'c-new',
        childCreatedAt: 2,
        mode: 'continuable',
        label: 'Recover M1 requirement context',
      }),
      result(3, 'call-9', 'started continued subagent c-new'),
    ],
    ['c-old', 'c-new'],
  )
  assert.equal(anchorOf(reading, 'c-new'), 'call-9')
  assert.equal('dispatchCallId' in reading.children.find((w) => w.id === 'c-old'), false)
})

test('an unreadable dispatch anchors nothing: still in flight, or answered by a failure', () => {
  const inFlight = dispatched(
    [
      call(1, 'call-1', 'subagent', { description: '派出去还没回来', prompt: '…' }),
      catalog(2, { version: 0, childId: 'c-1', childCreatedAt: 2, mode: 'continuable', label: '派出去还没回来' }),
    ],
    ['c-1'],
  )
  assert.equal('dispatchCallId' in inFlight.children[0], false)

  const failed = dispatched(
    [
      call(1, 'call-1', 'subagent', { description: '派出去了但失败了', prompt: '…' }),
      catalog(2, { version: 0, childId: 'c-1', childCreatedAt: 2, mode: 'continuable', label: '派出去了但失败了' }),
      result(3, 'call-1', '', { name: 'ToolFailure', code: 'dispatch-failed', reason: '子代理起不来' }),
    ],
    ['c-1'],
  )
  assert.equal('dispatchCallId' in failed.children[0], false)

  const isError = dispatched(
    [
      call(1, 'call-1', 'subagent', { description: '结果是错的', prompt: '…' }),
      catalog(2, { version: 0, childId: 'c-1', childCreatedAt: 2, mode: 'continuable', label: '结果是错的' }),
      result(3, 'call-1', 'started subagent c-1', undefined, { isError: true }),
    ],
    ['c-1'],
  )
  assert.equal('dispatchCallId' in isError.children[0], false)
})
