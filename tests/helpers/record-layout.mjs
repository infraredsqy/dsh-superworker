/* The one layer that puts a hand-laid `.superworker` record tree on a fresh root — the layout files,
 * the graph, the line, and the optional company (instruction account, issue pool, run notes, launch
 * prompts) — for the host rigs whose judgment is *which root a write landed on*.
 *
 * The rigs hand their own `nodes` and `cycles` data in, verbatim: the fixture's point is that each
 * caller's case reads exactly the bytes it always read (a node's key set is its reader's business —
 * some readings take an `id`, some take the title alone), so nothing here grows a field on its own.
 * What is shared is the writing: one function, one file set, no per-rig copy of the layout to drift.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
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
