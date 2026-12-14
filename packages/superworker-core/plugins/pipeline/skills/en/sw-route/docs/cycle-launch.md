# Landing a Cycle, Verification, and Launch

> When to read this: during Step 5 close-out when the user wants to **run immediately** (default unless they say "not yet"). Skip if only building/editing/querying the graph.

Landing and launching are two distinct steps: **landing writes records without opening sessions; launching opens the `/sw-conduct` sessions**. Any decision to reuse an existing cycle or create a new one must already be approved by the user in Step 3—here you only execute it.

## 1. Land the Cycle

- **Reuse an existing cycle**: no reactivation command is needed—color the new nodes into its subgraph first (`cycle add <line> <node…>`; `hold <node> --cycle <line>` colors and claims in one step), keep the cycle id, and advance in Step 4 (`advance --cycle <line>`; if stopped on a checkpoint or shelved node, run `dag approve <node>` or `dag revive <node>` first; an archived line un-archives the moment unfinished work is colored in).
- **Open a new cycle (standard, one step: create, color, pin the ready ones)**:
  ```pwsh
  cycle start <slug> --title "<user's exact words>" --nodes <id1,id2,…>
  ```
  The ready nodes among `--nodes` become the opening cells (`--parallel` defaults to 1).
- **Open a new cycle (no pinning yet)**:
  ```pwsh
  cycle create <slug> --title "<user's exact words>"
  ```
  Then color the subgraph in with `cycle add <slug> <node…>`, leaving Step 4's `hold` to pin the named node.

`cycle start` also writes the default-line pointer (`current`), so later calls without `--cycle` land on this line. The `Node:` lines in `cycle current` and `STARTED:` from `cycle start` record which nodes the cycle holds; sessions do not open until Step 4.

## 2. Commit

Make the commit from Step 5 of `SKILL.md` (the "do it now" outputs). The records stay on this machine (or go into the `.superworker/.git` repository), never into the project repository, and launching does not wait for them.

## 3. Verify Readiness

Run:
```pwsh
plan --cycle <line> --json
cycle preflight <line> --json
```
(Omit `--cycle` and `<line>` when only one cycle is currently running.)

- `plan` output must point to a dispatchable node.
- If no node is ready, go back and fix the graph; if blocked by a gate, the pause bit, or the derived archive, report the `reason` verbatim (a pause lifts with `cycle resume <line>`; an archived line runs again once `cycle add` colors unfinished work back in)—**never hand over a command that cannot run**.
- If the user named a specific node, also check `dag info <node_id>`: it must be `todo` with every dependency `completed`. Otherwise report its current state and wait until it is ready.
- **Check host & workspace readiness with `cycle preflight`**:
  - Any `block` item (e.g., target host offline, workspace never opened in Antigravity, unknown host name): **stop before launching** and report the blocking findings and remediation steps to the user instead of dispatching or handing over keys.
  - Any `warn` item (e.g., non-unattended execution policy, cross-host `model` format mismatch): surface it clearly to the user alongside the launch or handoff report.

## 4. Launch

- **No specific node named (default)**:
  ```pwsh
  advance --json
  ```
  Pins nodes for open slots, writes their prompts (`/sw-conduct <node_id> [pipeline]`), and hands them to the executor to open sessions.
- **User named a specific node** ("start this node", "run it now"):
  ```pwsh
  hold <node_id> --cycle <line>
  dispatch <line>
  ```
  Pins and dispatches that exact node without ranking selection.
- **Cycle already holds another node** (`Node:` in `cycle current` is non-empty): **do not `hold` a second node** (`dispatch` launches every held node together). Present this to the user and let them choose which runs first.
- **`spawn_error` in output**: this process has no native opener, so no session opened and the node remains waiting. Fall back to Step 5 and report it as waiting.

## 5. Hand Over Keys (Only When Step 4 Opened No Session)

End your report with a single copy-pasteable command:
- For a specific node: `/sw-conduct <node_id> [pipeline]`
- When the running cycle auto-picks next nodes: `/sw-conduct`

**Never omit `[pipeline]`**—without it, the session runs only that single node and stops without close-out, commit/push, or advancing to the next node. If the cycle is waiting on a checkpoint or no ready node exists, do not give a launch command; state the current status instead.
