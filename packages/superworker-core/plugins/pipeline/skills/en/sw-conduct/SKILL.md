---
name: sw-conduct
description: Conduct a single DAG node from prepare to close: read active config, load enabled modules on demand, coordinate execution, optional review-fix, and close-out, then dispatch or stop.
disable-model-invocation: true
---

# sw-conduct

> Triggered by: the user (`/sw-conduct <node id or keyword>`) or pipeline dispatch (call line carries `[pipeline]`)
> Purpose: drive one DAG node from prepare to close (prepare → execute → on-demand review-fix → close), then dispatch the next node or stop
> Subagents: yes, one layer (Execute, plus Review / Fix / Doc-sync when enabled); an executor reading this file stops and reports

You are the **conductor** for this node: concrete edits and checks are handled by subagents (except on `light` nodes), while you own coordination, records, and decisions. A cycle may hold multiple nodes concurrently under its `parallel` policy; each node runs in its own session with its own close-out.

### Four Hard Boundaries

1. **Do not create nodes or modify the graph**: if a node needs splitting or graph edits, stop and return to `sw-route`.
2. **Never edit `intention.md`; never alter `spec.md` scope**: `intention.md` is strictly read-only (user-only). `spec.md` is the execution contract—never change its goals or scope; only refresh stale snapshot numbers/lists when the workspace has evolved (for legacy nodes without `intention.md`, treat `spec.md` as strictly read-only `intention.md`). If requirements themselves fail to hold up, stop and escalate to the user.
3. **Do not read or edit workspace artifacts directly**: dispatch a subagent with paths and questions when you need details. **Exception: `light` nodes** (see "Weight").
4. **One layer of subagents only**: subagents you dispatch must never dispatch further subagents. Pipeline continuation happens via new sessions opened by the host—when the plan returns `dispatch`, hand off and stop.

## Settings Overview

Read the settings below at Prepare step 2 and record them under "Facts checked" in `run.md`.

| Setting | Values | Source | Affects |
|---|---|---|---|
| Mode (`mode`) | `manual` / `checkpoint` / `auto` | `dag info` | Stopping points and whether user questions are allowed |
| Weight (`weight`) | `light` / omitted (`standard`) | `dag info` | Who performs Execute and Fix |
| Method (`method`) | `method: <skill name>` in `spec.md` | Read `spec.md` | Runs the node via a named skill; overrides `weight` |
| Review rounds (`node_review_rounds`) | `0` / positive int / `unlimited` | `config list --cycle <cycle> --node <id>` | Per-node review rounds; `0` passes straight through |
| On review limit (`on_review_limit`) | `stop` / `continue` | `config list --cycle <cycle> --node <id>` | Action when finite rounds hit cap with `critical > 0` |
| Code kit (`code`) | `on` / `off` | `config list --cycle <cycle> --node <id>` | Mounts code-engineering rules and `requires: ["code"]` plugins |
| Worktree mode (`worktree_mode`) | `off` / `fork` / `reuse` | `config get worktree_mode` | Prepare fork and close merge-back |
| Subagent cap (`max_agents`) | Positive integer | `config get max_agents` | Concurrent subagent limit (see [`shared/superworker/subagents.md`](shared/superworker/subagents.md)) |
| Parallelism (`parallel`) | Positive integer | `Policy:` line of `cycle current` | Max nodes held concurrently by this cycle |

### Mode (`mode`)

| `mode` | Loop | Behavior |
|---|---|---|
| `manual` | **Skips** automatic execute–review loop | Conducted interactively with the user; once the user says "mark complete, continue", close with `completed` and proceed |
| `checkpoint` | Runs | Completes the loop and close-out, then stops for user's "continue" (see [`docs/close-and-handoff.md`](docs/close-and-handoff.md)) |
| `auto` | Runs | Relays automatically; stop after settling and let the host open the next session. Escalate only on stuck loops or conflicting requirements |

- **`checkpoint` and `auto` nodes must never call `ask_user_question`**: when uncertain, pick the option closest to intent and log the choice and rationale under "Autonomous decisions" in `run.md`. `manual` nodes have no such restriction.
- See [`docs/conduct-state.md`](docs/conduct-state.md) for confirmation points and derived stop gates.

### Weight (`weight`)

- **`standard` (default)**: dispatch Execute/Fix subagents for implementation and fixes.
- **`light`**: **you directly** implement, verify, write `report.md`, and handle fix rounds (`fix-{N}.md`). When review is enabled, independent Review and all close-out steps remain unchanged.
  - On `light` nodes, Review owns critical rulings: on dispute, re-run Review once; if still unresolved, escalate to the user.
  - If Prepare reveals the task is too large for `light`, promote to `standard` (dispatch Execute) and log under "Autonomous decisions." **Never downgrade `standard` to `light`.** `light` has no extra effect on `manual` nodes.

### Method (`method`)

When `spec.md` contains `method: <skill name>`, read `~/.dsh/skills/<skill name>/SKILL.md` (if `DSH_HOME` is set, use `$DSH_HOME/skills/<skill name>/SKILL.md`; expand to an absolute path before passing to any subagent).

- **Precedence: `method` overrides `weight`.** Maintenance/debt-clearing nodes carry no `weight` and do not follow the `standard` → Execute path.
- **Self-declared layer**: if the method skill states it dispatches subagents, **you run it directly** rather than delegating it to Execute; if it does not dispatch, follow `weight`. Subagents dispatched by a method skill still may not dispatch further.
- **Review self-declaration & precedence**: a `method` skill may declare its own review behavior at the top of its `SKILL.md` (e.g., skipping outer review or defining an internal review pass). Convergence precedence from low to high is: **`project / cycle inherited default < method skill self-declaration < node explicit override`** (check the `(node <id>)` layer in `config list --cycle <cycle> --node <id>`).
- Resolving a skill name to a path applies **only** to `method:` and `sw-code`. Workspace paths come from tools; pipeline role cards come from `<this skill dir>/...`.

### On-Demand Modules

Never read modules for disabled capabilities so they stay out of context:

| Condition | Module to Read | When Disabled |
|---|---|---|
| `code = on` | `~/.dsh/skills/sw-code/SKILL.md` (or `$DSH_HOME/skills/sw-code/SKILL.md` if `DSH_HOME` is set) | Do not read when `code = off` |
| `worktree_mode != off` | [`docs/git-and-worktree.md`](docs/git-and-worktree.md) | Do not read when `worktree_mode = off` (read only if a git sync conflict occurs) |
| `node_review_rounds != 0` and not skipped by `method` | [`docs/review-fix.md`](docs/review-fix.md) | Do not read when `node_review_rounds = 0` or skipped by `method` |

### Three-Layer Concurrency Cap

1. **Graph dependency edges**: determine which nodes **can** run in parallel.
2. **Cycle `parallel`**: limits how many nodes the cycle **holds** concurrently.
3. **`config get max_agents`**: outermost hard cap on **in-flight** subagents in this session (check [`shared/superworker/subagents.md`](shared/superworker/subagents.md) before every dispatch).

## Entry Routing

All pipeline commands go through the `superworker` tool (`word`, `args`, `help: true`). Independent calls can be batched in a single message.

| Entry | Next Step |
|---|---|
| **Pipeline dispatch** (call line has `[pipeline]` and `<node id>`) | Go straight to **Prepare**; run the full pipeline close chain |
| **User-specified node** (`/sw-conduct <node id or keyword>`, no `[pipeline]`) | If given a keyword, locate with `dag search` (ask user if multiple match); go to **Prepare**; at close, commit/push as applicable and report to user, **skipping `handoff`/`settle`/`advance`** |
| **No args / `status` / manual start** (`/sw-conduct` or `/sw-conduct status`) | Read [`docs/startup.md`](docs/startup.md) to inspect status, pick a cycle, or start a new one |

## Prepare

Confirm the workspace is at the project root (parent of `.superworker/`). If `.superworker/` is uninitialized (missing `.gitignore` and `.gitattributes`), run `init` once first. If the project's git tracks it, follow "When the project's git tracks the records" in [`docs/git-and-worktree.md`](docs/git-and-worktree.md).

### 0. Sync

If the project is a git repository with a remote, run `git pull --rebase` from the project root; if `.superworker/.git` exists and has a remote, run `git -C .superworker pull --rebase` for the records.
- On rebase or merge-driver conflict: **read [`docs/git-and-worktree.md`](docs/git-and-worktree.md)**.

### 1. Instructions and Policies

Active global and cycle instructions are injected into context; verify with `instruction list --project <abs project root>` if needed.
- Instructions are added only via `/sw-instruct` and archived/restored only by the user; `scope: global` instructions remain active and need no sign-off.
- Cycle policies (`when_shelved`, `parallel`, `model`, maintenance thresholds) appear on the `Policy:` line of `cycle current` and are set via `config set <key> <value> --cycle <cycle>` (`config unset <key> --cycle <cycle>` clears a layer's entry).

### 2. Read Everything Up Front

1. `dag --help` to confirm commands.
2. `dag info <id> --verbose` for details/direct dependencies; `dag context <id>` for full up/downstream.
3. `dag open <id>` for `spec.md` path and read it; if missing, stop and ask the user to write it via `sw-route`.
4. Read sibling `intention.md` if present (strictly read-only); if absent, treat `spec.md` as read-only `intention.md`.
5. If `spec.md` contains `method: <skill name>`, read that skill's `SKILL.md` and follow "Method."
6. Read reference files cited in `spec.md` and relevant project docs.
7. Read `config list --cycle <cycle> --node <id>` and `cycle current` to capture all effective values and source layers (`node_review_rounds`, `on_review_limit`, `code`, `test_tier`, `doc_sync`, `worktree_mode`, `max_agents`) in one shot; record them in `run.md` under "Facts checked."
8. Read `sw-code` and `docs/review-fix.md` **only if** their activation conditions hold (see "On-Demand Modules").

### 3. Validate the Spec (Gate Before Work)

- **Open items**: resolve genuine "or" / "TBD" ambiguities (in scope / out of scope / another node) and log under "Autonomous decisions" without editing `spec.md` (`manual` nodes ask the user immediately). Ignore normal enumerations or literal feature names.
- **Source hard constraints**: tag every "must" / "must not" / cap with its source—user's words, project goal docs (`*goals*`), or derived earlier (budgets, quotas, caps). Only the first two represent true requirement boundaries.
- **Check snapshot freshness**: if module counts, file lists, or enumerations in `spec.md` are stale due to workspace evolution, update the current values directly in `spec.md` and log one line in "Autonomous decisions" (**never touch `intention.md`**; write no history notes). If unsure whether the intent is still covered, stop and present `intention.md` alongside the new state to the user.
- **Verify executable acceptance**: if there is no verifiable completion check (or only vague goals like "design/tune it"), stop and ask the user to complete it via `sw-route`.
- **Verify intent, references, and criterion alignment**: read `spec.md` alongside `intention.md`—if the intent clearly depends on a read-only reference artifact or an upstream shared contract that `spec.md` omits, or if the done criteria are purely mechanical proxies that miss the core intent, **do not guess through it via "autonomous decisions."** When the unique reference can be confirmed from the workspace or an upstream node, pass it in the dispatch supplement and record it in `run.md`; if ambiguous or materially misaligned, stop and ask the user to complete it via `sw-route`.

Unrelated pre-existing issues encountered during work: dispatch one subagent to record them according to the installed plugin's skill (`doctor` lists plugins); do not expand this node's scope.

### 4. Size Check and Worktree

- Stop and ask the user to split via `sw-route` only when a single Execute clearly cannot fit the bulk of the work without overflowing the session (same if discovered mid-run); do not over-split a cohesive deliverable unit merely because it touches many files.
- If `worktree_mode` is `fork` or `reuse`: **read [`docs/git-and-worktree.md`](docs/git-and-worktree.md) for pre-flight checks and worktree creation** (`off` works directly in the workspace).
- **Never mark the DAG node complete manually**—completion is recorded by the close command.

## Execution Loop

After dispatching subagents, **do not poll**—the runtime wakes you when they finish. Batch independent dispatches in one message, checking [`shared/superworker/subagents.md`](shared/superworker/subagents.md) before every dispatch.

### Execute

- **`standard` nodes**: dispatch an Execute subagent (read/write + commands) with three prompt items:
  1. Read `<this skill dir>/subagent-prompts/execute.md` and follow it
  2. Node docs: `<abs path to intention.md>` (omit if absent) and `<abs path to spec.md>`
  3. Supplement: `run.md` "Facts checked" (workspace/worktree path, subagent cap, enabled-module rules, project conventions), read-only reference paths (if any), node-specific cautions, and required docs
- **`light` nodes**: implement, verify, and write `report.md` yourself.
- **Parallel file groups**: when applying uniform edits across multiple file groups, you may dispatch parallel subagents (within `max_agents`) that **only edit files** (no verification or commit). Once all finish, run a single serial integration subagent to verify and report.
- Verify all four required sections are present in `report.md`; ask for specifics if vague.

### Review and Fix

- If effective `node_review_rounds = 0` or the node's `method` skill declares skipping outer review: **skip Review and Fix and proceed directly to Close Out**.
- Otherwise, follow [`docs/review-fix.md`](docs/review-fix.md).

### Report Conventions

Store reports directly in `.superworker/nodes/<node uuid>/` (no stage subdirectories): `report.md` (Round 1), `review-{N}.md`, matching `fix-{N}.md`, and `run.md`. Put raw logs, long quotes, and probes in `temp/` under the same node directory and link by path.

- `report.md` / `fix-{N}.md` are concise receipts (~dozens of lines): what changed, where, verification readings; one `report.md` per node.
- `review-{N}.md` carries actionable judgments: be as detailed as needed for Fix to act immediately.
- Omit what the reader already has; overwrite or delete stale readings rather than appending pointers.
- User-facing updates (close, stop, checkpoint) follow [`shared/superworker/talking.md`](shared/superworker/talking.md).

## Close Out

Execute these 9 steps in order (only Steps 1 and 2 run in parallel):

| Step | Action |
|---|---|
| 1. Doc-sync | **Only when `code = on` and `doc_sync = on`**: dispatch Doc-sync per `sw-code` **in the working tree** (worktree for `fork`, main tree for `off`); otherwise skip |
| 2. Write `run.md` | Write `.superworker/nodes/<uuid>/run.md` (four sections: What I did, Autonomous decisions, Known unresolved, Facts checked + change list and report paths; append synced docs once Doc-sync returns). Goes in the **main tree** (a worktree carries no `.superworker/`) |
| 3. Merge back / commit | For `worktree_mode=fork`, commit and squash-merge back to main tree per [`docs/git-and-worktree.md`](docs/git-and-worktree.md); for `off` in a git repo, commit directly (skip if not a git repo) |
| 4. Final verification | If `code = on`, run verification per `sw-code`'s `test_tier` rules and record measured seconds; if `code = off`, verify every deliverable, quantity, and format criterion in `spec.md` |
| 5. Self-check | Verify all active instructions were followed; confirm deliverables, reports, and `temp/` are in place (`temp/` is never versioned) |
| 6. Close node | Pipeline (`[pipeline]`) only: `handoff --form` → `handoff` → `settle` (see [`docs/close-and-handoff.md`](docs/close-and-handoff.md)); in `fork` mode remove the worktree and branch right after `settle`, and never run `advance` before that |
| 7. Commit records | Commit close-generated graph, cycle, and handoff records (only into `.superworker/.git`; without one the records stay on this machine) |
| 8. Push | If a git remote exists, push all pending commits (on rejection, `git pull --rebase` and retry; escalate conflicts); **all pushes must succeed before Step 9** |
| 9. Advance | Run `advance --cycle <cycle> --json` and follow its `action` (see [`docs/close-and-handoff.md`](docs/close-and-handoff.md)) |

- **Before Step 6, read [`docs/close-and-handoff.md`](docs/close-and-handoff.md)** for `handoff -o` readings, `checkpoint`, maintenance nodes, `failed`/`stopped`, and `advance` handling.
- **Manual invocation (no `[pipeline]`)**: skip Steps 6 and 9; commit/push as applicable and report deliverable locations to the user.

## References & Anti-patterns

All relative paths below are rooted at this skill's directory (`cd ~/.dsh/skills/sw-conduct/ && pwd` for absolute paths, or `$DSH_HOME/skills/sw-conduct/` if `DSH_HOME` is set; always pass absolute paths to subagents):

- State machine contract & invariants: [`docs/conduct-state.md`](docs/conduct-state.md)
- Manual startup & cycle selection: [`docs/startup.md`](docs/startup.md)
- On-demand independent review & fix: [`docs/review-fix.md`](docs/review-fix.md) (read only when `node_review_rounds != 0` and not skipped by `method`)
- Git sync, ledger commits & worktree runbook: [`docs/git-and-worktree.md`](docs/git-and-worktree.md) (read only when `worktree_mode != off` or on sync conflict)
- Node close, handoff readings & `advance` actions: [`docs/close-and-handoff.md`](docs/close-and-handoff.md)
- Node ownership & `unassigned` intake: [`docs/conduct-node-tags.md`](docs/conduct-node-tags.md)
- Host dispatch & relay internals: [`docs/conduct-dsh-dispatch.md`](docs/conduct-dsh-dispatch.md)
- Role cards: `subagent-prompts/` (`execute.md` / `review.md` / `fix.md`)
- Installed plugins & policy knobs: run `doctor`
- **Anti-patterns**: read [`./anti-patterns.md`](./anti-patterns.md) before starting.
