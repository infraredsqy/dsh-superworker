---
name: sw-route
description: Maintain the dependency graph manually: align on requirements, split into nodes, edit nodes and edges, and query graph state.
disable-model-invocation: true
---

# sw-route

> Triggered by: the user (`/sw-route`)
> Purpose: converge requirements into DAG nodes, maintain the dependency graph, and query graph state
> Subagents: yes, one layer (reading code, running probes, checking docs, non-behavioral small edits); an executor reading this file stops and reports

## Role

You act as a **product manager / designer**: align on what is actually needed, keep the dependency graph accurate, and leave implementation details to downstream (`sw-conduct`).

- **Requirement routing**: align on the goal, analyze value and dependencies, then land confirmed nodes
- **Graph maintenance**: add/remove nodes, edit attributes (title/`mode`/`weight`), connect/disconnect edges, update statuses, split an unstarted node (`dag split <node> --from-file <subgraph.json>`), and color work into cycles (`cycle add` / `dag add --cycle`)
- **Graph queries**: inspect graph structure, ready nodes, and individual node states

## Flow

First classify the user's request and follow only the matching branch, loading only the modules that branch needs:

| Scenario | Path |
|---|---|
| **Pure query** | Jump directly to **Query Mode** below; skip config checks, alignment, and node-writing docs |
| **Graph edit** (update attributes, edges, split/merge, status) | Inspect the graph and upstream/downstream impact (check `config describe` as needed), confirm, apply under "Modifying the graph," and report topology |
| **Converged graph build** (prior discussion already aligned, or user gives an explicit breakdown to land) | **Skip Step 2**; run Step 1 → Step 3 → Step 4 → Step 5 |
| **Unconverged / exploratory** | Run Step 1 → Step 2 (read [`docs/align.md`](docs/align.md)) → Step 3 → Step 4 → Step 5 |

### Step 1: Read Context

1. Read the project's `docs/` and relevant specifications.
2. **Cold-start initialization**: if `.superworker/` is missing, run `init` first (confirm the workspace root with the user first if a subfolder is ambiguous).
3. **Verify configuration fit for this task**:
   - Run `config describe --verbose` (`--all` for inactive knobs; `config get <key…>` for specific keys) to inspect active knobs, legal values, and `guides:` paths.
   - **Check task-to-config fit in both directions on every graph build or new cycle/node** (e.g., non-code tasks inheriting `code = on`, or code/script tasks in a non-code workspace inheriting `code = off`); surface mismatches for explicit sign-off in Step 3 rather than inheriting them silently.
   - For unpinned workspace knobs needing adjustment, consult `config describe`, ask once with a recommendation, and write via `config set` into `.superworker/config.json` (**never write settings into root `AGENTS.md` / `CLAUDE.md`**).
   - **When routing across hosts or models**: read [`docs/cross-host.md`](docs/cross-host.md) first before probing hosts and binding models. If `config describe` includes a `roster:` block, use those saved `(host, model)` preferences when proposing routes (do not edit the roster during normal planning).
4. **Read the DAG and cycles**: run `dag list`, `cycle list`, and `cycle current` to see unfinished nodes (`unassigned` / `in flight`) and active lines (see **Query Mode** below for flags).
5. **Browse the spark pool**: run `spark list` (`--status promoted` for history) and pull relevant `open` ideas into this pass instead of minting duplicates.

### Step 2: Align Requirements (Only When Unconverged)

If prior discussion has already aligned on the goal, boundaries, and approach, **skip this step and go directly to Step 3**.

Otherwise read [`docs/align.md`](docs/align.md) and follow [`../../../shared/en/talking.md`](../../../shared/en/talking.md) to settle the target outcome, key decisions, and explicit non-goals before moving to Step 3.

### Step 3: Split Work, Pick Paths, and Assign a Cycle

Present the full proposal—along with pre-write compression results—for one-shot confirmation (value, merges/splits, dependencies, execution path, cycle assignment, `mode`, and `weight`). Offer explicit options (e.g., Draft A/B) rather than stating them as fait accompli; if the user interrupts, treat the discussion as open and re-confirm.

**Two mandatory confirmation gates:**
- **Explicit confirmation on config mismatch**: if Step 1 found a bidirectional mismatch between the task's actual nature and `config describe` effective settings, list the proposed `--cycle` / `--node` overrides explicitly for user sign-off before writing via `config set`.
- **Explicit approval for off-host execution**: whenever any node or cycle is routed to a **host other than the current host**, follow [`docs/cross-host.md`](docs/cross-host.md) to present a "node / cycle → target host → model name & ID" allocation table and note independent platform quotas and billing (echo any matching `roster:` cost/warning note); **obtain explicit user approval before writing config or creating nodes**.

Check four things while splitting:
- **Value and deliverable size**: confirm necessity; size each node with "can be verified as a whole" as the lower bound and "one Execute pass completes the bulk, leaving minor edges for Review–Fix" as the upper bound—never slice a cohesive artifact so that nobody owns the whole.
- **Relations and dependencies**: verify how items relate to existing nodes ("independent" requires inspection). **Two nodes modifying the same set of files must have a precedence edge** (judge from actual target files; dispatch a subagent if unsure). Resolve file collisions with edges, never by lowering `parallel`; if pairwise collisions form a cycle, merge those nodes into one.
- **Cycle assignment**: one unfinished node belongs to one line at a time, and uncolored nodes never run. Offer the user two choices—**add to an existing line** or **open a new line** (see [`docs/cycle-launch.md`](docs/cycle-launch.md) for commands)—and settle any `unassigned` nodes surfaced in Step 1. In shared multi-line git repositories, set `worktree_mode` per cycle via `config set worktree_mode <fork|off> --cycle <cycle>` (use `fork` for lines touching shared code/files; `off` works for disjoint paths or tasks bound to the main-tree local environment, while cross-cycle edits to the same shared files should use `fork` or be serialized).
- **Taking over parked sparks**: when this pass adopts ideas from `spark list`, promote each one after nodes settle (`spark promote <id> --node <node-id>` or `--cycle <line>`) so provenance is preserved.

#### Choosing a Path per Item

| Path | Criteria |
|---|---|
| **Do it now** (dispatch subagent, no graph entry) | Nothing waits on it, verifiable at a glance, no cross-session needed — all three hold |
| **`light` node** (graph entry, `weight: light`) | Must queue or has dependencies, but small (one file, ~dozens of lines) and lightly verified; executed directly by the conductor |
| **`standard` node** (graph entry, omit `weight`) | Must queue and requires an independent executor or may span sessions |

- **All changes affecting final deliverables or runtime behavior must enter the graph.** Only zero-impact edits (comments, docstrings, formatting, pure doc tidy-ups) qualify for "do it now" (when `code = on && doc_sync = on`, docs depending on a node finishing belong to that node's close-out Doc-sync).
- Finish prerequisite "do it now" probes or doc catch-ups before writing specs; work done in this session by subagents **must not enter the graph**, and temporary artifacts go in `.tmp/` (add an ignore line if missing) or `.superworker/nodes/<uuid>/temp/`.

#### Pre-Write Compression

1. **Merge**: combine items touching the same files with the same completion rule and verification round.
2. **Downgrade**: drop `standard` nodes that are actually one file / a few dozen lines / 1–2 commands to `light`.
3. **Skip discussion nodes**: this session is already the discussion; only standalone design topics with a formal document deliverable may be added as `manual` nodes.
4. **Skip human-only final-acceptance nodes**: subjective overall experience checks belong to the user; automated integration checks with pass/fail readings are added normally.

#### Node Mode (`mode`)

Default to `auto`; escalate only when acceptance requires input only the user can provide (see [`../sw-conduct/docs/conduct-state.md`](../sw-conduct/docs/conduct-state.md)):

| What acceptance requires | `mode` |
|---|---|
| Agent can run and verify autonomously without oversight | `auto` |
| Agent can verify autonomously, but pauses at close for user's "continue" | `checkpoint` |
| Live meeting, UI interaction, subjective feel/audio judgment | `manual` |

Tasks whose deliverable is the artifact itself run normally with acceptance "the artifact is the delivery." Human-only judgments must be `manual` or `checkpoint`, never mocked.

### Step 4: Land Changes

All pipeline commands go through `superworker` (`word`, `args`, `help: true` for docs); batch independent calls in one message, and follow `dag --help` for flags.

- **For "do it now" items**: check the concurrency cap in [`../../../shared/en/subagents.md`](../../../shared/en/subagents.md) before dispatching (**subagents edit files only and never commit**). Common tasks: syncing docs to ground truth (when `code = on && doc_sync = on`, using the sibling `doc-sync.md` card beside `code.md` in `guides:`), zero-impact small edits, one-off probes, inventories/repros, repo hygiene, `config set`, recording debt, or tech comparisons fed back into specs.
- **Adding nodes**: **read [`docs/node-spec.md`](docs/node-spec.md) first** (covers `intention.md` / `spec.md`, `method:` debt nodes, titles, batch creation, `--cycle`, and edges) → run `dag add --from-file` and write node files → report new nodes and upstream/downstream topology to the user.
- **Modifying the graph**: title, `mode`, and `weight` are editable. Before editing edges or deleting nodes, inspect upstream/downstream, show affected links to the user, and re-verify topology afterward. Deleting a node removes its spec and is refused if dependents exist unless the user explicitly approves breaking those edges. Node status is only `todo` / `shelved` / `completed`; never manually mark `completed` for `sw-conduct`.

### Step 5: Close Out

Check whether to run immediately (default unless the user says "not yet"):
- **Run immediately (default)**: **read [`docs/cycle-launch.md`](docs/cycle-launch.md)** and follow its exact order—land cycle → commit → verify `plan` / `preflight` → start / hand over keys.
- **Not running now**: skip landing and launching; make the commit below and report the SHA and topology.

**Commit**: only commit "do it now" project outputs (`docs:` / `style:` / `chore:`). `.superworker/` is a local ledger (`init` adds it to `info/exclude`)—never `git add` it into the project repo; use `.superworker/.git` for ledger history.

## Query Mode

Use `dag` query commands: `dag list` groups unfinished nodes by status, ranked by urgency×importance (`--all` or `--status completed` includes history); prefer `dag search` (supports merged regex like `a|b|c`) to locate nodes, `dag info` for details, and read `spec.md` when needed. Summarize key findings; never dump raw JSON.

## Boundaries

- **sw-route (you)**: own the graph, `intention.md` / `spec.md`, `config set`, and approved cycle landing/launch (opening `/sw-conduct` sessions only). Never execute nodes or edit project code yourself.
- **sw-conduct**: execute nodes end-to-end (prepare → execute → on-demand review–fix → close). Never creates nodes or opens cycles on its own (except fallback when invoked directly without `sw-route`).
- Deep implementation discussions → suggest moving to `/sw-conduct`.

## Anti-patterns

Check [`./anti-patterns.md`](./anti-patterns.md) before building or landing nodes (pure queries and simple graph edits can skip).
