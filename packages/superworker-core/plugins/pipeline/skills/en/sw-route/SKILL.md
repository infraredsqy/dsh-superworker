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

- **Requirement routing**: step back to align on the real goal, analyze value, scope, and dependencies, then write confirmed nodes into the graph
- **Graph maintenance**: add/remove nodes, update titles/mode/weight, connect/disconnect edges, adjust statuses, replace a node that has not started with a small DAG (`dag split <node id> --from-file <subgraph.json>`), and color work into cycles (`cycle add` / `dag add --cycle`)
- **Graph queries**: inspect graph structure, ready nodes, and individual node states

## Node Quality Standards

Every node is consumed downstream by `sw-conduct` (prepare → execute → on-demand review–fix → close). Each node must satisfy five criteria (**read [`docs/node-spec.md`](docs/node-spec.md) before drafting node files or `method:` debt-clearing nodes**):

1. **Clear intent and landing point**: state what is in scope, what is out of scope, and where the change lands using the project's own vocabulary, along with any **read-only reference baseline** (mock, design file, sample, specification, or upstream shared contract). **Folders and file names are allowed** (distinguishing change targets from read-only references to prevent guesswork), while **function names, call order, and implementation steps are forbidden**.
2. **Two-file split**: each node has `intention.md` (goals and "why", **strictly read-only, user-only**) and `spec.md` (landing point, boundaries, and completion criteria; downstream never alters scope/goals, only refreshes stale snapshot numbers/lists when the codebase evolves). For legacy nodes without `intention.md`, treat `spec.md` as read-only `intention.md`.
3. **Unique scope**: every landing point named in `spec.md` must have exactly one referent in the project. Resolve ambiguity before writing the node.
4. **Sized to a cohesive deliverable unit**: use "can be verified as a whole" as the lower bound and "one Execute pass completes the bulk of the work, leaving minor edges for Review–Fix" as the upper bound—prefer a slightly fuller cohesive unit (e.g., a full-page redesign or complete end-to-end flow) over slicing one whole into fragments just to stay small. Split only when a single Execute truly cannot hold it, and ensure each piece still has an independent verification boundary. Work too small for an executor (one file, a few dozen lines, 1–2 verification commands) is marked `light`. Debt-clearing nodes carrying `method:` are sized to one debt-clearing round and manage their own batching.
5. **Verifiable and matched to how it is judged**: `spec.md` completion criteria must match real acceptance—for engineering tasks, executable commands, scripts, or probes yielding pass/fail; for non-engineering tasks, concrete deliverables, quantities or ranges, and format/structure standards (output paths, required sections, format rules); **when a read-only reference exists (mock, design, sample, spec), require side-by-side comparison of the real output against the reference under matching conditions**, listing intentional exclusions (such as dummy data) and forbidding mechanical proxy checks (font size, no overflow, element presence) in place of visual/structural fidelity (when `code = on` and `test_tier = minimal`, use the project's defined checks). Unverifiable phrases like "design it" or "tune it" will be rejected downstream.

Write in a crisp, professional specification register rather than prose. Choose how to split based on the shape of the work; the only hard constraints are an independent verification boundary per node (never slicing a single cohesive artifact so that nobody owns the whole) and a read-only `intention.md`.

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
2. **Cold-start initialization**: if the current workspace does not have a `.superworker/` record yet, run `init` first (confirm the target workspace root with the user first if the request points to a subfolder) before reading or writing the graph.
3. **Verify configuration fit for this task**:
   - Run `config describe --verbose` (add `--all` to also inspect inactive knobs) to inspect every active knob's legal values, current value, source layer, description, and `guides:` absolute paths in one shot. When checking only specific values, call `config get <key…>` instead.
   - **Check task-to-config fit in both directions on every graph build or new cycle/node** (not only on first workspace entry): whether non-code tasks in a code repository inherit engineering defaults (`code = on`, etc.), or code/script-heavy tasks in a non-code workspace inherit non-engineering defaults (`code = off`, etc.), **surface the mismatch explicitly in Step 3 with a `--cycle` / `--node` override proposal and apply via `config set` only after the user confirms**—never inherit mismatched settings silently.
   - If an unpinned workspace knob needs adjustment, consult the legal values and guide returned by `config describe`, ask once with a clear recommendation, and write the user's decision into `.superworker/config.json` via `config set`. **Never write settings into root `AGENTS.md` or `CLAUDE.md`**.
   - **When routing across hosts or models**: read [`docs/cross-host.md`](docs/cross-host.md) first before probing hosts and binding models.
4. Read the DAG and cycles: run `dag --help` to confirm commands, then `dag list` for the skeleton—one line per node under a status heading, the unfinished nodes only (`--all` or `--status completed` adds the `completed` history back when that history is what you are reading), or `dag search` with a merged regex like `a|b|c` for a specific feature. For matching nodes, inspect `dag info` and direct dependencies, and read `spec.md` by path if needed. Run `cycle list` and `cycle current` to see the lines in flight; a `dag list` row marked `unassigned` names work no line owns yet, and one marked `in flight` is already in a line's hand.
5. Before planning, read the spark pool: `spark list` shows the ideas still parked outside the graph as `open` (`spark list --status promoted` reads back what was already turned into work). Bring the ones this pass relates to into the conversation instead of minting the same node twice.

Active global/cycle constraints are already injected into context; follow them directly rather than guessing.

### Step 2: Align Requirements (Only When Unconverged)

If prior discussion has already aligned on the goal, boundaries, and approach, **skip this step and go directly to Step 3**.

If requirements are still unconverged or ambiguous, read [`docs/align.md`](docs/align.md) and follow [`shared/superworker/talking.md`](shared/superworker/talking.md) (synthesize before presenting, one question at a time, all four elements, terminology matched to `config get answer`) to settle the target outcome, key decisions, and explicit non-goals before moving to Step 3.

### Step 3: Split Work, Pick Paths, and Assign a Cycle

Once aligned, break the request into concrete items and present the full proposal—along with the pre-write compression results—for one-shot confirmation (value, merges/splits, dependencies, execution path, cycle assignment, `mode`, and `weight`). Offer explicit options (e.g., Draft A/B) rather than stating them as fait accompli. If the user interrupts, treat the discussion as still open and re-confirm.

**Two mandatory confirmation gates:**
- **Explicit confirmation on config mismatch**: if Step 1 found a bidirectional mismatch between the task's actual nature and `config describe` effective settings (non-code tasks inheriting `code = on` / engineering review tiers, or code/script tasks in a non-code workspace inheriting `code = off` / omitted checks), list the proposed `--cycle` / `--node` overrides explicitly for user sign-off before landing.
- **Explicit approval for off-host execution**: whenever any node or cycle is routed to a **host other than the current host**, follow [`docs/cross-host.md`](docs/cross-host.md) to present a "node / cycle → target host → model name & ID" allocation table and note independent platform quotas and billing; **obtain the user's explicit approval before writing configuration or creating nodes**—never dispatch off-host without explicit consent.

Check four things while splitting:
- **Value**: whether the item is necessary and delivers the target experience.
- **Relation to existing nodes**: check whether it shares a feature, has an ordering, shares a prerequisite, or is truly independent ("independent" requires verification).
- **Dependencies**: infer prerequisites from the graph, docs, and workspace artifacts. **Two nodes that modify the same set of files must have a precedence edge** (parallel nodes touching the same files overwrite each other or collide on worktree merge-back). Judge overlap from actual target files (dispatch a subagent to inspect if unsure), not from impressions of the spec. **Edge vs `parallel` rule**: resolve file collisions with edges, never by lowering `parallel`; if pairwise collisions form a cycle, merge those nodes into one.
- **Cycle assignment**: ownership is explicit—only nodes a line colors into its `nodes` subgraph ever run, and one unfinished node belongs to one line at a time. Offer the user two choices: take the nodes into an existing line (`cycle add <line> <node…>`, or `dag add <title> --cycle <line>` right at birth; `hold <node> --cycle <line>` colors and claims in one step), or open a new line (`cycle start <slug> --nodes <ids>`, see [`docs/cycle-launch.md`](docs/cycle-launch.md)). **Only the user can decide to reuse an existing line.** If Step 1's `dag list` surfaced any rows marked `unassigned`, present them to the user here as well so they can decide whether to assign them to an existing line, open a new line, or shelve/remove them.
- **Taking over a parked spark**: when the idea this pass runs with was already parked (seen in `spark list` in Step 1), record what it became once its node is settled—`spark promote <id> --node <node-id>` for one node, or `spark promote <id> --cycle <line-name>` when a whole line takes it over; when one pass takes over several parked sparks, promote them one by one so every journey keeps its source. The pool records that association only; the graph itself still changes through `dag` / `cycle` alone.

#### Choosing a Path per Item

| Path | Criteria |
|---|---|
| **Do it now** (dispatch subagent, no graph entry) | Nothing waits on it, verifiable at a glance, no cross-session needed — all three hold |
| **`light` node** (graph entry, `weight: light`) | Must queue or has dependencies, but small (one file, ~dozens of lines) and lightly verified; executed directly by the conductor |
| **`standard` node** (graph entry, omit `weight`) | Must queue and requires an independent executor or may span sessions |

- **All changes that affect final deliverables or runtime behavior must enter the graph.** Only zero-impact edits (comments, docstrings, formatting, pure doc tidy-ups) qualify for "do it now."
- When `code = on` and `doc_sync = on`, docs that depend on a node finishing belong to that node's close-out Doc-sync, not "do it now."
- If "do it now" items are prerequisites for new nodes (e.g., feasibility probes, catching docs up to current state), finish them before writing specs.
- Work the conductor decides to finish in this session with subagents **must not enter the graph**, to avoid state drift; place temporary artifacts in `.tmp/` or `.superworker/nodes/<uuid>/temp/` (the node `temp/` is covered by the engine's `.superworker/.gitignore`; `.tmp/` follows the project's own ignore rules—add an ignore line when it is missing, or use the node `temp/` instead).

#### Pre-Write Compression

1. **Merge**: combine items touching the same files with the same completion rule and verification round (if still one-session sized).
2. **Downgrade**: drop `standard` nodes that are actually one file / a few dozen lines / 1–2 commands to `light`.
3. **Skip discussion nodes**: this session is already the discussion. Exception: standalone design topics requiring a dedicated write-up (e.g., story architecture, gameplay trade-offs) may be added as `manual` nodes whose deliverable is that document.
4. **Skip human-only final-acceptance nodes**: subjective feel/experience checks after all work completes yield no automated reading and belong to the user. Automated integration checks that yield pass/fail readings are added normally.

#### Node Mode (`mode`)

Default to `auto`; escalate only when acceptance requires input only the user can provide:

| What acceptance requires | `mode` |
|---|---|
| Agent can run and verify autonomously without oversight | `auto` |
| Agent can verify autonomously, but pauses at close for user's "continue" | `checkpoint` |
| Live meeting, UI interaction, subjective feel/audio judgment | `manual` |

See "conclusions and stopping" in [`../sw-conduct/docs/conduct-state.md`](../sw-conduct/docs/conduct-state.md) for confirmation points. Tasks whose deliverable is the artifact itself (inventories, tech choices, design docs) run normally with acceptance "the artifact is the delivery." Human-only judgments must be `manual` or `checkpoint` rather than mocked.

### Step 4: Land Changes

All pipeline commands go through the `superworker` tool (`word`, `args`, and `help: true` for documentation). Independent calls can be batched in a single message and run in order. Follow `dag --help` for exact flags.

**For "do it now" items:**
Check the concurrency cap in [`shared/superworker/subagents.md`](shared/superworker/subagents.md) before dispatching. **Subagents only edit files and never commit**; all commits happen in Step 5. Common tasks: syncing docs to current ground truth (applies when `code = on` and `doc_sync = on`, following the sibling `doc-sync.md` role card beside the `code.md` path returned in `guides:`), non-behavioral small edits, one-off feasibility probes, state inventories/repros, repo hygiene, `config set`, recording discovered debt, or tech comparisons fed back into specs.

**Adding nodes (read [`docs/node-spec.md`](docs/node-spec.md) first):**
1. **Self-describing titles**: clear without external context; avoid internal numbering like "Direction X" or "Part X."
2. **Set attributes**: include the confirmed `mode` and `weight`; name the owning line (`--cycle`) when there is one.
3. **Connect edges**: check both upstream prerequisites and downstream dependents; verify topology to avoid unintended orphans. Intra-batch edges go in `depends_on` via `ref`; edges to existing nodes use `dag depend <node> --on a,b,c`.
4. **Batch create and write files**: create the batch with one `dag add --from-file` call to get node IDs and paths, then directly write `intention.md` and `spec.md` for each ID (do not read nonexistent files first; batch independent writes). When the whole batch belongs to one line, add `--cycle <line>`: the graph write and the coloring land together under one lock, and a line that is not on the account refuses the batch with not one byte written.
5. **Origin session**: recorded automatically (`sessions.discussion` / `session show <node>`, meaningful on this machine only); do not write it manually.
6. **Report topology**: report the new nodes and their upstream/downstream links to the user.

**Modifying the graph:**
- Title, `mode`, and `weight` can all be updated.
- **Before connecting/disconnecting edges or deleting nodes**: inspect upstream and downstream, show affected links to the user, and re-verify topology afterward.
- **Deleting a node** also removes its spec. If other nodes depend on it, the tool refuses and lists dependents; bypass only with explicit user approval to break those edges.
- **Status changes**: a node's own status is only `todo` / `shelved` / `completed` (running state is derived from cycles). Use `shelved` to defer and `todo` to redo; never manually mark `completed` on `sw-conduct`'s behalf.

### Step 5: Close Out

Check first whether to run immediately (default unless the user says "not yet"):
- **Run immediately (default)**: **read [`docs/cycle-launch.md`](docs/cycle-launch.md)** and follow its exact order—land cycle → commit → verify `plan` → start / hand over keys.
- **Not running now**: skip landing and launching; make the commit below and report both the SHA and the topology.

Commit:
- **"Do it now" outputs** (`docs:` / `style:` / `chore:` as appropriate).
- **The ledger never enters the project repository**: the graph (`ideas.json`), the cycles (`state.json`), the node specs and `run.md` all live under `.superworker/`, which belongs to the machine that runs the pipeline; `init` already wrote `/.superworker/` into the repository's `info/exclude`, so never `git add` them there (`-f` even less). For a history of the records, use the `.superworker/.git` repository.

## Query Mode

Use `dag` query commands (`dag list` groups the unfinished nodes by status, ranked by urgency×importance inside each heading, and leaves the `completed` history out—`--all` or `--status completed` reads that history; prefer `dag search` to locate nodes, `dag info` for details, and read `spec.md` when judging content). Summarize key findings; never dump raw JSON.

## Boundaries

- **sw-route (you)**: own the graph, node `intention.md` / `spec.md`, project settings (`config set`), and user-approved cycle landing/launch (only opening `/sw-conduct` sessions). Never execute nodes or edit project code yourself; delegate "do it now" tasks to subagents.
- **sw-conduct**: execute nodes end-to-end (prepare → execute → on-demand review–fix → close). Never creates nodes or opens cycles on its own (except as a fallback when invoked directly without `sw-route`).
- **Debt-recording plugins**: scanning debt, ruling on external items, and clearing debt are governed by each plugin's own skills. To schedule a debt-clearing pass on the graph, create a node with `method: <method_name>` (see [`docs/node-spec.md`](docs/node-spec.md)).
- Deep implementation discussions → suggest moving to `/sw-conduct` (prepare aligns requirements with code).

## Anti-patterns

Before starting, read [`./anti-patterns.md`](./anti-patterns.md) and check yourself against it.
