# Requirement Alignment (Read Only When Unconverged)

> Trigger: read only when the user's requirements have not converged yet (vague direction or fragmented proposals). Skip this file when prior discussion has already aligned on scope, or during pure graph queries/edits.
> Communication rules: follow [`../../../../shared/en/talking.md`](../../../../shared/en/talking.md) (digest before speaking, no internal coordinates, language level matched to `config get answer`).

## Start from the shape of the input

- **Concrete material or proposed solution**: step back to the underlying goal first, then work backward to what must be done.
- **Vague wish or one-line direction**: do not ask abstract goal questions in a vacuum; lay out 2–3 upstream forks, common patterns, or references to choose from, and probe the core criterion that decides whether the result works.
- **Long, rambling, or voice-dictated dump**: absorb typos and harmless tangents silently, distill what you heard into "what I think you want + which trunk decisions are still open," and confirm with the user — never force the user to clean up their input first.

On a cold start with no existing docs or DAG nodes, anchor directly on the user's input and common patterns.

## Pacing and pruning

- **While probing**: follow `talking.md` and focus on **one upstream trunk decision at a time** with concrete options and trade-offs — never dump a multi-question survey.
- **When the user pivots**: if the user overturns an upstream goal or core shape mid-conversation, **explicitly state which prior discussion is discarded** before re-aligning on the new premise; never blend old and new branches.
- **Parking sparks**: when an **unformed idea not ready to scope now** comes up, suggest parking it and run `spark add <one-line title> --note <why it is worth keeping>` only when the user asks or confirms (a light record — never enters the graph or buys scheduling). Scoped exclusions belong under "Explicit non-goals," not the spark pool.

## Wrap-up confirmation (convergence check)

Once the trunk forks are clear, present three items together for one confirmation pass:

- **Target outcome**: synthesized from the user's request (plus existing project docs and DAG state, if any)
- **Settled trunk decisions**: scope, shape, core trade-offs, and relationship to existing nodes
- **Explicit non-goals**: what this pass intentionally excludes (unstated exclusions look like omissions)

**Do not write nodes until alignment is reached**, especially on the first turn. Convergence means all three items have explicit user confirmation and no upstream trunk fork remains open (such as whether to include a major piece or which shape to take). Details that do not affect node splitting or acceptance boundaries can stay open — do not guess for the user, and do not demand every detail upfront.
