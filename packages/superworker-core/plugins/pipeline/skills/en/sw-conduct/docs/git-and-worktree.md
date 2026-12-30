# Git Sync, Record Repository, and Worktree Runbook

> When to read this: read when `config describe` returns this file in its `guides:` block (`worktree_mode != off`), when resuming/closing out an existing registered worktree after `worktree_mode` was switched to `off`, or when handling git sync conflicts or record-repository commits.

## 1. `.superworker/` Sync and Conflict Handling

The records belong to the machine that runs the pipeline: they never enter the project repository (`init` writes `/.superworker/` into the repository's `info/exclude`). Unless they have a repository of their own (`.superworker/.git` exists) — then history, remotes, and merging are that repository's business. Records kept on this machine alone are lost on a machine switch, a re-clone, or `git clean -xdf`.

### Prepare Step 0: Pull Sync

**Always run both commands from the project root** (never run `git -C .superworker` from inside a worktree):
- Records (when `.superworker/.git` exists and has a remote): `git -C .superworker pull --rebase` (independent of the project main tree and unaffected by its uncommitted edits)
- Code (when a remote exists): run `git fetch` first to update remote-tracking refs; run `git pull --rebase` **only when the main tree has no uncommitted tracked changes and no in-progress git operation**. When the main tree has unrelated uncommitted changes, **never force `git pull --rebase` and never auto-stash/reset/checkout**—record the actual baseline `HEAD` SHA and how many commits behind upstream (if any) honestly in `run.md` under "Facts checked" and proceed from that committed `HEAD` (`fetch` does not integrate remote commits).
- Skip pull/push for any repository with no `git remote`.

### Conflict Handling

- Record JSONs under `.superworker/` use the custom merge driver (graph, cycle, instructions, and handoff slips merge by domain rules; other collection JSONs with per-entry `id` fields such as `.superworker/issues/issues.json` union by entry).
- `config.json` opts out of the merge driver; concurrent edits conflict and keep local bytes for human resolution.
- **On merge-driver failure or code conflict**: never hand-merge. If mid-rebase, run `git rebase --abort` (or `git -C .superworker rebase --abort` for the ledger repo) to restore clean state, then escalate to the user.
- If blocked by uncommitted local changes (often a previous session's unlanded commit), retry once; if it still fails, stop and ask the user.

### Close Step 7: Commit Close Records

Node code and docs were already committed as `feat:` in Step 3. Step 7 commits only the graph, cycle, and handoff records written by Step 6 (shared across the workspace; a parallel node may have already committed them):

- **With a record repository (`.superworker/.git`)**: commit alongside this node's `run.md` and report set into that repository:
  ```pwsh
  git -C .superworker status
  git -C .superworker add -A
  git -C .superworker commit -m "chore: record node <node id> close (slip, cycle state)"
  git -C .superworker push        # only if this repo has a remote
  ```
- **Without one**: skip this step; records stay on this machine's disk.

If `git push` is rejected (non-fast-forward), run `git pull --rebase` and push again **only when the main tree has no uncommitted tracked changes and no in-progress git operation** (escalate conflicts to the user). On a dirty main tree, **never force `pull --rebase` or auto-stash**—stop and report the local commit SHA and that `settle` is already done (no need to re-settle), so the user can sync/push and resume with `advance --cycle <cycle>`.

### When the project's git tracks the records

An older workspace may have committed `.superworker/` into the project repository; the records do not belong there, and `init` refuses to land a byte in that state. The repair is the agent's own two commands:

```pwsh
git rm -r --cached .superworker      # index only: neither the files on disk nor the history move
git commit -m "chore: untrack the superworker ledger"
```

Then run `init` once to plant the `info/exclude` line, and `doctor`'s `record-tracked` cell turns green. From then on `git add .` no longer sweeps `.superworker/` in.

---

## 2. `worktree_mode` and Fork / Merge-Back Runbook

`worktree_mode` options (inspect via `config describe --node <id>`; inherits `cycle > project > global > default`; update via `config set worktree_mode <value> [--cycle <cycle>]`):

| Mode | Behavior |
|---|---|
| `off` | Work directly in the main tree; no fork or merge-back. Multiple cycles or `parallel > 1` touching **disjoint paths** may run concurrently using the path-scoped commit discipline in `SKILL.md` (`git add -N` + `git commit --only`); **overlapping shared files** should be serialized with dependency edges within a cycle, or use `fork` across cycles |
| `fork` (default) | Fresh worktree per node, fast-forward squash-merged back and removed at close |
| `reuse` | Not yet supported by the tool: stop and ask the user to change the mode; **never improvise with `git worktree add`** |

The steps below apply to **`fork` mode** (and to closing out an in-flight node whose valid registered worktree still exists after `worktree_mode` was switched to `off`).

### 1. Fork (Prepare Step 4)

Forking from a main tree that has unrelated uncommitted changes is **allowed** (`git worktree add` reads only committed `HEAD` and does not touch the main working tree or index). Still run all three checks before creating the worktree and branch (**never skip them**):

```pwsh
# 1. Confirm no in-progress git operation in the main repo and HEAD is not detached
#    (resolve paths with git rev-parse --git-path for linked-worktree safety; do not treat stale SQUASH_MSG alone as an active merge)
foreach ($p in 'MERGE_HEAD','REBASE_HEAD','rebase-merge','rebase-apply','CHERRY_PICK_HEAD','REVERT_HEAD','BISECT_LOG') {
  $resolved = git rev-parse --git-path $p
  if (Test-Path -LiteralPath $resolved) { throw "git op in progress: $p ($resolved)" }
}
git ls-files -u                                         # must be empty (no unmerged index entries)
git symbolic-ref -q HEAD                                # must succeed (not detached HEAD)
# 2. Check checkout directory and worktree registry are free
Test-Path -LiteralPath .superworker/worktrees/<node short id>
git worktree list --porcelain
# 3. Check branch name is free
git rev-parse --verify --quiet refs/heads/sw/<node short id>
# 4. Create from committed HEAD only if all three pass
git worktree add .superworker/worktrees/<node short id> -b sw/<node short id>
```

- **Check 1 detects an in-progress git op, unmerged entries, or detached HEAD**: stop and escalate to the user; never force-create, abort, or reset automatically.
- **Check 2 or 3 taken**: create nothing, stop, escalate to the user, and output the matching message verbatim:
  > .superworker/worktrees/<node short id> already exists -- the short id '<node short id>' is taken (by node <node id> itself, or the last fork was never cleaned up). Nothing was forked.
  >
  > branch sw/<node short id> already exists -- the short id '<node short id>' is taken. Nothing was forked.

Record under "Facts checked" in `run.md`: **actual execution mode (`fork`), absolute worktree path, exit branch (`git rev-parse --abbrev-ref HEAD`), and baseline SHA (`git rev-parse HEAD`)** (plus behind-upstream count if Prepare Step 0 only ran `fetch`).

### 2. Working Inside the Worktree

- Point Execute (and Review / Fix / Doc-sync when enabled) paths at the worktree's absolute path (same workdir for `light` nodes and checks).
- **`run.md` and report set**: always write in the **main tree's** `.superworker/nodes/<uuid>/` (a worktree carries no `.superworker/`).
- **`temp/` (probes and raw outputs)**: also in the **main tree's** `.superworker/nodes/<uuid>/temp/`.
- Pipeline commands work from inside the worktree cwd automatically—the tool resolves the main tree.
- Multiple parallel subagents within one node share the same worktree and merge back once at close.
- If concurrent git writes on the main tree hit `index.lock`, wait a few seconds and retry (escalate after 2–3 failures); **never delete lock files manually**.

### 3. Merge-Back and Cleanup (Close Steps 3–6)

Prerequisite: `run.md` (and Doc-sync when enabled) has landed. **Run all commands below from the main tree root.** **Never run a 3-way merge in a dirty main tree, and never scan ignored bulk local assets across the repo.**

1. **Commit inside the worktree and merge latest main tree**:
   ```pwsh
   git -C .superworker/worktrees/<node short id> add -A
   git -C .superworker/worktrees/<node short id> commit -m "feat: <what this node did>"
   git -C .superworker/worktrees/<node short id> merge <exit branch>
   ```
   Resolve any conflict inside the worktree: if `code = on`, re-run the fast lane; otherwise re-verify against `spec.md`'s done criteria.
2. **Main-tree read-only preflight + fast-forward squash & path-scoped commit**:
   - Confirm no in-progress git operation (same `git rev-parse --git-path` checks all absent and `git ls-files -u` empty).
   - Confirm the main tree is still on `<exit branch>` AND **`git merge-base --is-ancestor HEAD sw/<node short id>`** succeeds (exit 0). If the exit branch moved forward (another cycle committed), touch zero bytes on the main tree—return to Step 1 in the worktree (`git -C <wt> merge <exit branch>`, re-verify) and retry.
   - Export the binary NUL-delimited delivery path list directly via git `--output` (ensure `.superworker/nodes/<uuid>/temp/` exists first; `--no-renames` splits renames into old + new paths and avoids PowerShell UTF-8/space/NUL corruption):
     ```pwsh
     New-Item -ItemType Directory -Force -Path .superworker/nodes/<uuid>/temp | Out-Null
     git diff --no-renames --name-only -z --output=.superworker/nodes/<uuid>/temp/land-paths.nul HEAD..sw/<node short id>
     ```
     If `land-paths.nul` is empty (0 bytes, i.e. no net diff), skip `merge --squash` and `commit --only` below (nothing to land).
   - Run squash and path-scoped commit as **one chained command** (**never use a bare `git commit`**):
     ```pwsh
     git merge --squash --ff-only --no-overwrite-ignore sw/<node short id> && git --literal-pathspecs commit --only --pathspec-from-file=.superworker/nodes/<uuid>/temp/land-paths.nul --pathspec-file-nul -m "feat: <same message>"
     ```
     - **`--ff-only`**: aborts cleanly instead of falling into a 3-way merge if another line advances `HEAD` between `is-ancestor` and `merge --squash`, preventing conflict markers from landing in a shared dirty main tree.
     - **`--no-overwrite-ignore`**: git's C engine refuses—in O(k) on delivery paths only, without scanning the whole working tree—to overwrite dirty tracked files, untracked files, **gitignored local assets**, file/directory prefix collisions, or Windows case-folding collisions, leaving unrelated files untouched.
     - **`--literal-pathspecs` + `commit --only --pathspec-from-file`**: disables pathspec globbing (so `shot[1].txt` never matches `shot1.txt`) and guarantees concurrent cycles and external agents' staged files are never swept into this commit.
     - On refusal (non-fast-forward or dirty/untracked/ignored overlap) or unexpected conflict, **never stash/reset/checkout local files**—escalate with the exact colliding paths. On `index.lock` contention, wait a few seconds and retry 2–3 times. **If `merge --squash` already succeeded and only `commit --only` failed, retry only `git --literal-pathspecs commit --only ...`—do not re-run the whole `&&` chain.**
     - Note: a shared working tree cannot prevent an unrelated external process from concurrently editing the exact same path during merge-back; coordinate externally when another session touches the same file.
   - Verify afterwards that `git -c core.quotepath=false diff-tree --no-commit-id --no-renames --name-only -r HEAD` matches the delivery path list.
3. **Verify on the main tree**:
   - Verify this node's deliverables and module checks on the main tree (if `code = on`, follow node and project conventions; do not treat unrelated uncommitted edits in **other modules** of a shared dirty main tree as this node's failure). Before reporting numbers, confirm no other cycle overwrote the paths touched by this node.
4. **Clean up after `settle`** (close Step 6): settle succeeds, fails, or is stopped — the cleanup is the same, and `advance` must not run before it:
   ```pwsh
   git worktree remove .superworker/worktrees/<node short id>
   git branch -D sw/<node short id>
   ```
   > The cleanup has to come after `settle`: a close-time plugin only measures a node's changes while the node's own worktree still stands, and hands back nothing once it is gone — a missed patrol is cheaper than blaming this close for commits another cycle landed on the main tree. Leave no gap between the cleanup and committing records (Step 7).
