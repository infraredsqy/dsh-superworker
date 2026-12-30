---
name: sw-conduct
description: Conduct a single DAG node from prepare to close: query active settings and guides via config describe, coordinate execution, follow active guides, and settle or hand off.
disable-model-invocation: true
---

# sw-conduct

> Triggered by: the user (`/sw-conduct <node id or keyword>`) or pipeline dispatch (call line carries `[pipeline]`)
> Purpose: drive one DAG node from prepare to close (prepare → execute → any stages in active guides → close), then dispatch the next node or stop
> Subagents: yes, one layer (Execute, plus any roles or stages required by active guides); an executor reading this file stops and reports

You are the **conductor** for this node: concrete edits and checks are handled by subagents (except on `light` nodes), while you own coordination, records, and decisions. A cycle may hold multiple nodes concurrently under its `parallel` policy; each node runs in its own session with its own close-out.

### Four Hard Boundaries

1. **Do not create nodes or modify the graph**: if a node needs splitting or graph edits, stop and return to `sw-route`.
2. **Never edit `intention.md`; never alter `spec.md` scope**: `intention.md` is strictly read-only (user-only). `spec.md` is the execution contract—never change its goals or scope; only refresh stale snapshot numbers/lists when the workspace has evolved (for legacy nodes without `intention.md`, treat `spec.md` as strictly read-only `intention.md`). If requirements themselves fail to hold up, stop and escalate to the user.
3. **Do not read or edit workspace artifacts directly**: dispatch a subagent with paths and questions when you need details. **Exception: `light` nodes** (see "Weight").
4. **One layer of subagents only**: subagents you dispatch must never dispatch further subagents. Pipeline continuation happens via new sessions opened by the host—when the plan returns `dispatch`, hand off and stop.

### Mode (`mode`)

| `mode` | Loop | Behavior |
|---|---|---|
| `manual` | **Skips** automatic execution loop | Conducted interactively with the user; once the user says "mark complete, continue", close with `completed` and proceed |
| `checkpoint` | Runs | Completes the loop and close-out, then stops for user's "continue" (see [`docs/close-and-handoff.md`](docs/close-and-handoff.md)) |
| `auto` | Runs | Relays automatically; stop after settling and let the host open the next session. Escalate only on stuck loops or conflicting requirements |

- **`checkpoint` and `auto` nodes must never call interactive user-question tools (do not pause to ask the user)**: when uncertain, pick the option closest to intent and log the choice and rationale under "Autonomous decisions" in `run.md`. `manual` nodes have no such restriction.
- See [`docs/conduct-state.md`](docs/conduct-state.md) for confirmation points and derived stop gates.

### Weight (`weight`)

- **`standard` (default)**: dispatch Execute subagents for implementation and verification.
- **`light`**: **you directly** implement, verify, write `report.md`, and handle any follow-up rounds required by active guides. Independent stages and all close-out steps remain unchanged.
  - If Prepare reveals the task is too large for `light`, promote to `standard` (dispatch Execute) and log under "Autonomous decisions." **Never downgrade `standard` to `light`.** `light` has no extra effect on `manual` nodes.

### Method (`method`)

When `spec.md` contains `method: <skill name>`, locate that skill's `SKILL.md` from the host's skill catalog (served directly by the native skill provider; always pass an absolute path to subagents).

- **Precedence: `method` overrides `weight`.** Maintenance/debt-clearing nodes carry no `weight` and do not follow the `standard` → Execute path.
- **Self-declared layer**: if the method skill states it dispatches subagents, **you run it directly** rather than delegating it to Execute; if it does not dispatch, follow `weight`. Subagents dispatched by a method skill still may not dispatch further.
- **Review self-declaration & precedence**: a `method` skill may declare its own review behavior at the top of its `SKILL.md` (e.g., skipping outer review or defining an internal review pass). Convergence precedence from low to high is: **`project / cycle inherited default < method skill self-declaration < node explicit override`** (check the node-layer source in `config describe --node <id>`).
- Resolving a skill name via the catalog applies **only** to `method:`. Workspace paths come from tools; active guide paths come from `config describe`'s `guides:` block; this skill's own docs and role cards resolve relative to this `SKILL.md`'s directory.

### Three-Layer Concurrency Cap

1. **Graph dependency edges**: determine which nodes **can** run in parallel.
2. **Cycle `parallel`**: limits how many nodes the cycle **holds** concurrently.
3. **`max_agents`** (read via `config get max_agents`): outermost hard cap on **in-flight** subagents in this session (check [`../../../shared/en/subagents.md`](../../../shared/en/subagents.md) before every dispatch).

## Entry Routing

All pipeline commands go through the `superworker` tool (`word`, `args`, `help: true`). Independent calls can be batched in a single message.

| Entry | Next Step |
|---|---|
| **Pipeline dispatch** (call line has `[pipeline]` and `<node id>`) | Go straight to **Prepare**; run the full pipeline close chain |
| **User-specified node** (`/sw-conduct <node id or keyword>`, no `[pipeline]`) | If given a keyword, locate with `dag search` (ask user if multiple match); go to **Prepare**; at close, commit/push as applicable and report to user, **skipping `handoff`/`settle`/`advance`** |
| **No args / `status` / manual start** (`/sw-conduct` or `/sw-conduct status`) | Read [`docs/startup.md`](docs/startup.md) to inspect status, pick a cycle, or start a new one |

## Prepare

Confirm the workspace is at the project root (parent of `.superworker/`). If `.superworker/` is uninitialized (missing `.gitignore` and `.gitattributes`), run `init` once first.

### 0. Sync

- If `.superworker/.git` exists and has a remote, run `git -C .superworker pull --rebase` as usual (the record repo is independent of the main tree).
- If the project itself is a git repo with a remote: run `git fetch` first to update remote-tracking refs. Run `git pull --rebase` **only when the main tree has no uncommitted tracked changes and no in-progress git operation**. When the main tree has unrelated uncommitted tracked changes, **never force `git pull --rebase` and never auto-stash/reset/checkout**—record the actual baseline `HEAD` SHA (and how many commits behind upstream, if any) honestly in `run.md` under "Facts checked" and proceed from that committed `HEAD`.
- On merge-driver failure or conflict, never hand-merge: if mid-rebase, run `git rebase --abort` (or `git -C .superworker rebase --abort` for the ledger repo) to restore a clean state, then escalate to the user. Skip for non-git workspaces.

### 1. Instructions and Policies

If the host injects active global and cycle instructions into context, follow them directly (verify with `instruction list --project <abs project root>` if needed); on hosts without automatic context injection, run `instruction list --project <abs project root>` once up front to load active constraints.
- Instructions are added only via `/sw-instruct` and archived/restored only by the user; `scope: global` instructions remain active and need no sign-off.
- Cycle policies appear on the `Policy:` line of `cycle current` and are updated via `config set <key> <value> --cycle <cycle>` (`config unset <key> --cycle <cycle>` clears a layer's entry).

### 2. Read Everything Up Front

1. Batch independent lookups in one message:

   | What you need | Command | What it returns |
   |---|---|---|
   | Node facts | `dag info <id> --verbose` | title, mode, weight, dependencies |
   | Neighbors | `dag context <id>` | direct upstream and downstream |
   | Spec path | `dag open <id>` | absolute path to `spec.md` |
   | Cycle policy | `cycle current` | `Policy:` line (`parallel` / `when_shelved` / `worktree_mode` / `model`) |
   | Node settings | `config describe --node <id> code test_tier doc_sync node_review_rounds on_review_limit worktree_mode` | 6 effective values, source layers, and active guides |
   | Session settings | `config get max_agents` | effective value, one line |

   Name only the settings this node needs so `config describe` returns just those values, their source layers, and active guides (calling it without keys dumps every knob in the workspace, which is for `sw-route`). Full knob semantics are documented in the active guides loaded in step 6.
2. Read `spec.md` (if missing, stop and ask the user to write it via `sw-route`).
3. Read sibling `intention.md` if present (strictly read-only); if absent, treat `spec.md` as read-only `intention.md`.
4. If `spec.md` contains `method: <skill name>`, read that skill's `SKILL.md` from the host catalog and follow "Method."
5. Read reference files cited in `spec.md` and relevant project docs.
6. If `config describe` returns a `guides:` block, read every listed file by its absolute path and follow it throughout the run (`guides:` lists only runbooks for this session, excluding subagent role cards). Any guide not listed is inactive—proceed along the core flow. Record only run-specific facts in `run.md` under "Facts checked" (worktree path, exit branch, verification readings, project conventions, and loaded guide paths); **do not copy settings into `run.md`**, as `config` is the live source of truth.

### 3. Validate the Spec (Gate Before Work)

- **Open items**: resolve genuine "or" / "TBD" ambiguities (in scope / out of scope / another node) and log under "Autonomous decisions" without editing `spec.md` (`manual` nodes ask the user immediately). Ignore normal enumerations or literal feature names.
- **Source hard constraints**: tag every "must" / "must not" / cap with its source—user's words, project goal docs (`*goals*`), or derived earlier (budgets, quotas, caps). Only the first two represent true requirement boundaries.
- **Check snapshot freshness**: if module counts, file lists, or enumerations in `spec.md` are stale due to workspace evolution, update the current values directly in `spec.md` and log one line in "Autonomous decisions" (**never touch `intention.md`**; write no history notes). If unsure whether the intent is still covered, stop and present `intention.md` alongside the new state to the user.
- **Verify executable acceptance**: if there is no verifiable completion check (or only vague goals like "design/tune it"), stop and ask the user to complete it via `sw-route`.
- **Verify intent, references, and criterion alignment**: read `spec.md` alongside `intention.md`—if the intent clearly depends on a read-only reference artifact or an upstream shared contract that `spec.md` omits, or if the done criteria are purely mechanical proxies that miss the core intent, **do not guess through it via "autonomous decisions."** When the unique reference can be confirmed from the workspace or an upstream node, pass it in the dispatch supplement and record it in `run.md`; if ambiguous or materially misaligned, stop and ask the user to complete it via `sw-route`.

Unrelated pre-existing issues encountered during work: dispatch one subagent to record them according to the installed plugin's skill (`doctor` lists plugins); do not expand this node's scope.

### 4. Size Check, Execution Mode & Recovery

- Stop and ask the user to split via `sw-route` only when a single Execute clearly cannot fit the bulk of the work without overflowing the session (same if discovered mid-run); do not over-split a cohesive deliverable unit merely because it touches many files.
- **Execution mode & mid-run/retry recovery (always applies regardless of `worktree_mode`)**: in a git repository, inspect `git worktree list --porcelain` and `refs/heads/sw/<node short id>` to determine actual workspace state (never rely solely on whether a directory exists or on a stale `run.md`):
  1. **Fresh unstarted node** (no valid registered worktree at `.superworker/worktrees/<node short id>` on `sw/<node short id>`, and `run.md` "Facts checked" does not record this active round as already started in `off` mode): follow the latest effective `worktree_mode` from `config describe --node <id>`. If `fork`, set up the worktree per [`docs/git-and-worktree.md`](docs/git-and-worktree.md). Record the **actual execution mode used by this round** in `run.md` under "Facts checked" (overwriting any prior attempt's stale line on retry; distinguish actual runtime mode from the live setting in `cycle current`).
  2. **Interrupted in-flight node resumed after mode change**:
     - **`fork → off`**: if `git worktree list --porcelain` shows a valid registered worktree for this node (`.superworker/worktrees/<node short id>` on `sw/<node short id>`), **continue and close out using that worktree (merge-back + post-`settle` cleanup) even if `worktree_mode` was switched to `off` mid-run**. If `config describe` no longer returns `git-and-worktree.md`, proactively read [`docs/git-and-worktree.md`](docs/git-and-worktree.md) directly from this skill's directory to finish close-out.
     - **`off → fork`**: if no registered worktree exists but `run.md` "Facts checked" already records this active round as started in `off` mode (with in-progress edits in the main tree), **do not silently fork a fresh worktree from `HEAD` and strand half-finished main-tree edits**—continue and close out in `off` mode, or stop and ask the user to confirm.
  3. **Stale residue / orphan directory on retry**: if the current setting is `off` while a leftover directory or `sw/<node short id>` branch remains from a previous attempt, or the directory is not registered as a valid git worktree, **do not silently reuse or delete it**—stop and report the residue path/branch to the user to confirm whether to continue in it or clean it first.
- **Never mark the DAG node complete manually**—completion is recorded by the close command.

## Execution Loop

After dispatching subagents, **do not poll**—the runtime wakes you when they finish. Batch independent dispatches in one message, checking [`../../../shared/en/subagents.md`](../../../shared/en/subagents.md) before every dispatch.

### Execute

- **`standard` nodes**: dispatch an Execute subagent (read/write + commands) with three prompt items:
  1. Read `<this skill dir>/subagent-prompts/execute.md` and follow it
  2. Node docs: `<abs path to intention.md>` (omit if absent) and `<abs path to spec.md>`
  3. Supplement: `run.md` "Facts checked" (absolute working directory path, loaded guide rules, project conventions), current `max_agents` cap (read via `config get max_agents`), read-only reference paths (if any), node-specific cautions, and required docs
- **`light` nodes**: implement, verify, and write `report.md` yourself.
- **Parallel file groups**: when applying uniform edits across multiple file groups, you may dispatch parallel subagents (within `max_agents`) that **only edit files** (no verification or commit). Once all finish, run a single serial integration subagent to verify and report.
- Verify all four required sections are present in `report.md`; ask for specifics if vague.

### Additional Stages

- If active guides returned by `config describe` require post-execution stages, run them as directed by those guides; if no such guide is active or the `method` skill skips them, proceed directly to Close Out.

### Report Conventions

Store reports directly in `.superworker/nodes/<node uuid>/` (no stage subdirectories): `report.md` (Round 1), `run.md`, and any stage reports required by active guides. Put raw logs, long quotes, and probes in `temp/` under the same node directory and link by path.

- Execution receipts like `report.md` stay concise (~dozens of lines): what changed, where, verification readings; one `report.md` per node.
- Omit what the reader already has; overwrite or delete stale readings rather than appending pointers.

## Close Out

Execute these 9 steps in order (only Steps 1 and 2 run in parallel):

| Step | Action |
|---|---|
| 1. Pre-close guide actions | If loaded guides declare pre-close actions, run them per the guides; otherwise skip |
| 2. Write `run.md` | Write `.superworker/nodes/<uuid>/run.md` in the main tree (four sections: What I did, Autonomous decisions, Known unresolved, Facts checked + change list and report paths; append Step 1 outputs if any). "Facts checked" records run-specific facts only (worktree path, exit branch, verification readings, project conventions, loaded guide paths)—do not copy `config` settings |
| 3. Commit / integrate | **Follow the actual execution mode used by this round** (not a re-read of `worktree_mode`): if a worktree was created, merge back per [`docs/git-and-worktree.md`](docs/git-and-worktree.md); if working directly in a git main tree (`off` mode), strictly follow the "`off`-mode path-scoped commit discipline" below; skip for non-git workspaces |
| 4. Final verification | Verify deliverables, command readings, and format criteria per active guides and `spec.md` |
| 5. Self-check | Verify all active instructions were followed; confirm deliverables, reports, and `temp/` are in place (`temp/` is never versioned) |
| 6. Close node | Pipeline (`[pipeline]`) only: `handoff --form` → `handoff` → `settle` (see [`docs/close-and-handoff.md`](docs/close-and-handoff.md)); complete any post-`settle` cleanup required by active guides before running `advance` |
| 7. Commit records | If `.superworker/.git` exists, commit close-generated graph, cycle, and handoff records (otherwise records stay on this machine) |
| 8. Push | If in a git repo with a remote, push all pending commits. If rejected (non-fast-forward), run `git pull --rebase` and retry **only when the main tree has no uncommitted tracked changes and no in-progress git operation**; on a dirty main tree, never force `pull --rebase` or auto-stash—stop and report the local commit SHA and that `settle` is already done (resume with `advance --cycle <cycle>` once pushed). **All pushes must succeed before Step 9** |
| 9. Advance | Run `advance --cycle <cycle> --json` and follow its `action` (see [`docs/close-and-handoff.md`](docs/close-and-handoff.md)) |

- **`off`-mode (direct main-tree) path-scoped commit discipline** (always applies in `off` mode inside a git repo, whether or not `git-and-worktree.md` is loaded):
  - **NEVER** run `git add -A`, `git add .`, or `git commit -a`; **NEVER** stash, reset, checkout, overwrite, or sweep in unrelated uncommitted changes from the user or sibling agents.
  - Before starting or committing in `off` mode, if any target file of this node already has unrelated uncommitted edits in the main tree (shared-file collision), stop and escalate rather than overwriting or mixing edits.
  - Before committing, check via `git rev-parse --git-path <name>` that no git operation is in progress (`MERGE_HEAD`, `REBASE_HEAD`, `rebase-merge`, `rebase-apply`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `BISECT_LOG` all absent) and `git ls-files -u` is empty.
  - For newly created untracked files of this node only, run `git --literal-pathspecs add -N -- <new_files>` (intent-to-add: registers path without staging content so another agent's plain `git commit` will not sweep them in; `--literal-pathspecs` prevents bracketed names like `shot[1].txt` from being treated as globs).
  - Commit **strictly path-scoped**: `git --literal-pathspecs commit --only -m "feat: <what this node did>" -- <all node-touched paths>` (modified, deleted, both old and new paths of renames, and `-N` new files; use `--pathspec-from-file=<nul-list> --pathspec-file-nul` when paths are many or contain spaces/non-ASCII). If commit fails and any `<new_files>` were added with `-N`, run `git --literal-pathspecs reset -- <new_files>` to clear those entries (never run bare `git reset --`; working-tree bytes stay untouched).
  - Verify afterwards that `git -c core.quotepath=false diff-tree --no-commit-id --no-renames --name-only -r HEAD` matches this node's intended file set.
- **Before Step 6, read [`docs/close-and-handoff.md`](docs/close-and-handoff.md)** for `handoff -o` readings, `checkpoint`, maintenance nodes, `failed`/`stopped`, and `advance` handling.
- **Manual invocation (no `[pipeline]`)**: skip Steps 6 and 9; commit/push as applicable and report deliverable locations to the user.
- **User-facing stop communication**: read and follow [`../../../shared/en/talking.md`](../../../shared/en/talking.md) **only when human input or decision is required** (`manual` mode dialogue, `checkpoint` pause, or `auto` escalation on stuck loops/conflicting requirements). In `auto` mode, waiting for dispatched subagents or completing a normal close-out does not require reading `talking.md`.

## References & Anti-patterns

This skill is served directly by the host's native skill provider: relative paths below resolve from this `SKILL.md`'s directory (always expand to absolute paths for subagents). Active on-demand guide paths are returned directly in `config describe`'s `guides:` block:

- State machine contract & invariants: [`docs/conduct-state.md`](docs/conduct-state.md)
- Manual startup & cycle selection: [`docs/startup.md`](docs/startup.md)
- Node close, handoff readings & `advance` actions: [`docs/close-and-handoff.md`](docs/close-and-handoff.md)
- Node ownership & `unassigned` intake: [`docs/conduct-node-tags.md`](docs/conduct-node-tags.md)
- Host dispatch & relay internals: [`docs/conduct-dsh-dispatch.md`](docs/conduct-dsh-dispatch.md)
- Role card: `subagent-prompts/execute.md`
- Active settings & guides: run `config describe`; installed plugins & diagnostics: run `doctor`
- **Anti-patterns**: read [`./anti-patterns.md`](./anti-patterns.md) before starting.
