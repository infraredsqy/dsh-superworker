# Requirement Alignment (Read Only When Unconverged)

> Trigger: read only when the user's requirements have not converged yet (vague direction or fragmented proposals). Skip this file when prior discussion has already aligned on scope, or during pure graph queries/edits.
> Communication rules: during alignment, follow [`../shared/superworker/talking.md`](../shared/superworker/talking.md) (synthesize before presenting, one question at a time, all four elements, terminology matched to `config get answer`).

## Step Back and Align

The user's first message is raw input—often a proposed solution rather than the goal itself. Step back to the underlying goal first, then work backward to what must be done.

Present three things together for confirmation:
- **Target outcome**: synthesized from the user's request, project goal docs, existing DAG nodes, and current state
- **Decisions to settle now**: scope, trade-offs, boundaries, and relationship to existing nodes
- **Explicit non-goals**: what this pass intentionally excludes (unstated exclusions look like omissions)

**Do not write nodes until alignment is reached**, especially on the first turn. Leave unsettled details open rather than guessing.

## Parking Sparks

If an **unformed idea not ready to scope now** comes up during discussion, you may suggest parking it, and run `spark add <one-line title> --note <why it is worth keeping>` only when the user asks or confirms (a light record—never enters the graph or buys scheduling). Scoped exclusions belong under "Explicit non-goals," not the spark pool.
