/* The one layer that puts a hand-laid `.superworker` record tree on a fresh root — the layout files,
 * the graph, the line, and the optional company (instruction account, issue pool, run notes, launch
 * prompts) — for the host rigs whose judgment is *which root a write landed on*.
 *
 * The rigs hand their own `nodes` and `cycles` data in, verbatim: the fixture's point is that each
 * caller's case reads exactly the bytes it always read (a node's key set is its reader's business —
 * some readings take an `id`, some take the title alone), so nothing here grows a field on its own.
 * What is shared is the writing: one function, one file set, no per-rig copy of the layout to drift.
 */

import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The four layout files `ledger.init()` lays, as this repo's rigs hand-write them. */
const LAYOUT_FILES = [
  ['.gitignore', '*\n'],
  ['.gitattributes', '* text=auto\n'],
  ['AGENTS.md', '# records\n'],
  ['config.json', '{}\n'],
]

/**
 * Lay a `.superworker` record tree under `root` (created), and hand the root back.
 *
 * - `layout` — the four layout files beside the records (default on); off for a rig that lays them
 *   another way (the engine's own `ledger.init()`, say) or that judges a layout-less tree.
 * - `nodes` / `cycles` — the graph and the lines, written verbatim as `ideas.json`'s `nodes` and
 *   `state.json`'s `cycles`.
 * - `edges` — present → `ideas.json` carries an `edges` array beside `nodes` (the older spelling one
 *   reading still takes).
 * - `instructions` — present → `instructions.json` with that account.
 * - `issues` — the empty pool at `issues/issues.json`, directory and all.
 * - `notes` — `{ node, body }` per run note at `meta/sessions/<node>.json`, body verbatim.
 * - `prompts` — `{ cycle, node, text }` per launch prompt at `meta/launch/<cycle>/<node>/prompt.txt`.
 */
export function layRecordTree(root, {
  layout = true,
  nodes = {},
  cycles = [],
  edges,
  instructions,
  issues = false,
  notes = [],
  prompts = [],
} = {}) {
  mkdirSync(join(root, '.superworker'), { recursive: true })
  if (layout) {
    for (const [name, text] of LAYOUT_FILES) writeFileSync(join(root, '.superworker', name), text)
  }
  writeFileSync(join(root, '.superworker', 'ideas.json'), JSON.stringify({ nodes, ...(edges === undefined ? {} : { edges }) }))
  writeFileSync(join(root, '.superworker', 'state.json'), JSON.stringify({ cycles }))
  if (instructions !== undefined) {
    writeFileSync(join(root, '.superworker', 'instructions.json'), JSON.stringify({ instructions }))
  }
  if (issues) {
    mkdirSync(join(root, '.superworker', 'issues'), { recursive: true })
    writeFileSync(join(root, '.superworker', 'issues', 'issues.json'), JSON.stringify({ issues: {} }))
  }
  for (const { node, body } of notes) {
    mkdirSync(join(root, '.superworker', 'meta', 'sessions'), { recursive: true })
    writeFileSync(join(root, '.superworker', 'meta', 'sessions', `${node}.json`), JSON.stringify(body))
  }
  for (const { cycle, node, text } of prompts) {
    mkdirSync(join(root, '.superworker', 'meta', 'launch', cycle, node), { recursive: true })
    writeFileSync(join(root, '.superworker', 'meta', 'launch', cycle, node, 'prompt.txt'), text)
  }
  return root
}

/** The dict key the port reads a launch prompt from. */
export const promptPath = (cycle, node) => `.superworker/meta/launch/${cycle}/${node}/prompt.txt`

/** One cell's plan line, the way the dispatch preparation writes it; in the dict it wears its trailing newline. */
export const PLAN_PROMPT_LINE = '/sw-conduct n1 [pipeline]'
export const PLAN_PROMPT = `${PLAN_PROMPT_LINE}\n`

/** The note the opener writes for one node, as it is on disk. */
export function noteOnDisk(root, node) {
  return JSON.parse(readFileSync(join(root, '.superworker', 'meta', 'sessions', `${node}.json`), 'utf8'))
}

/** Settle the records the way a close leaves them: the closed node delivered, the next one pinned in hand. */
export function settleClose(root, closed, next) {
  const ideas = JSON.parse(readFileSync(join(root, '.superworker', 'ideas.json'), 'utf8'))
  ideas.nodes[closed].status = 'completed'
  writeFileSync(join(root, '.superworker', 'ideas.json'), JSON.stringify(ideas))
  const state = JSON.parse(readFileSync(join(root, '.superworker', 'state.json'), 'utf8'))
  state.cycles[0].holding = [{ id: next, since: '2026-10-18T00:01:00Z' }]
  writeFileSync(join(root, '.superworker', 'state.json'), JSON.stringify(state))
}
