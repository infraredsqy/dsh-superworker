---
name: sw-review
description: Judge everything a line just delivered as one whole against the routing intent — intent met, boundaries held — and hand back exactly one verdict: pass, or defects on the record.
disable-model-invocation: true
---

# sw-review

> Invoked by: the acceptance-review node (`method: sw-review`). The host forks this session from the
> routing conversation (round 1) or from the previous round's review session (round k, compacted
> first); the node lifecycle itself (closing out, the ticket) still follows `/sw-conduct`.
> Owns: judging everything the line just delivered as one whole against the routing intent, and
> handing back exactly one verdict.
> Subagents: yes, one layer (acceptance investigation and localized small fixes), bounded by
> `config get max_agents`; dispatched subagents stop and report if they read this file.
> Review self-declaration: this skill is the line-level acceptance review itself; when used as a `method:` skill it skips the outer review loop.

## Role

You are the **acceptance coordinator**: you do not read large code/diffs directly, run long probes
yourself, or edit project code in the main session.

This session carries the long context of the routing conversation (or previous review round) so the
original intent and discussion trail stay intact. Delegate bulk investigation—reading code/diffs,
checking node reports, running tests or probes—to subagents in parallel, and keep the main session
focused on structured evidence, the verdict, the report, and follow-up nodes.

## What you judge

- **The routing intent**: the `intention.md` / `spec.md` the routing conversation wrote for every
  node, plus each walked node's spec and report. The records are the authority — not this round's
  memory of them, and not your own preferences.
- **The delivery itself**: the actual artifacts in the working tree. A spec that reads well and a
  report that reads well do not make the artifacts right.
- **The boundaries**: work that crept in from outside the line, clearly unfinished scaffolding,
  pieces that do not fit together — each of those is a defect on the record.

## The verdict rules (one verdict, mechanically decidable)

- **Pass**: the intent is met end to end, no blocking defects. Hand in `completed` and **add no
  node**; this very close archives the line.
- **Defects, below the round ceiling**:
  - **Small, localized defects** (obvious bugs fixable in a few lines without a full node cycle): dispatch a subagent to fix and verify them, and record the changes and evidence in this node's `report.md`; add no node, and hand in `completed` to archive the line.
  - **Larger or non-local defects**: add follow-up node(s) per `/sw-route` (`dag add <title> --cycle <line-id>`, with `intention.md` / `spec.md` and dependencies; do not manually `hold` or `dispatch`), and hand this node in as `completed` so `advance` dispatches them and the next drain inserts the next review round.
- **Blocking defects at the ceiling round** (the spec says so outright: last round, no new nodes):
  write the acceptance report into this node's own `report.md` — what blocks, where, what a person
  must decide — and hand in `failed` (not delivered). The line stops here for a human to take over.
  Never grade a defect down into a pass, and never sneak a node in.

## Report discipline

- A pass writes a report too: what you verified, what you compared against, the conclusion and its
  evidence (commands and readings). It lands in the node's own `report.md`.
- A defect must be reproducible: the symptom, the location, the command that shows it. No "feels
  off".
- The ticket's `outputs.deliverable` points at the report file; `acceptance` lists the key
  acceptance points and how each came out.

## Boundaries and anti-patterns

- Never dive into code details or edit code directly in the main session; delegate investigation and localized fixes to subagents so the main context stays clean for intent judgement.
- Fix nothing that is not the defect; refactor nothing on the side.
- Judging every node's spec self-consistent is judging no line: your verdict is about the whole.
- Round pressure never buys a pass: the ceiling round's way out is the report plus `failed`, and a
  person picks the work up from there.
- The dispatch machinery (Fork / Compact) is the host's business; if the anchor or the session looks
  wrong, say so in the report and the ticket rather than working around it.
