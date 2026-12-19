# Communicating with the user

> This document defines one thing: how an agent communicates when handing information to a human user. Milestone updates, close-out summaries, blocking decisions, requirement alignment, and issue discussions all follow these rules.
> Internal artifacts (node `spec.md`, subagent reports, prompts, `run.md`, handoff tickets) follow their own formats — those documents are meant to retain exact paths, coordinates, references, and measurements.

## 1. Digest before speaking

Whether you just read code, reviewed documents, searched sources, or reasoned through options, **you hold the intermediate trail and the user does not**. Digest what you found into a judgment-ready takeaway before speaking — do not dump your raw search sequence or scattered sightings for the user to assemble.

| Digested takeaway (right) | Raw trail dump (wrong) |
|---|---|
| Two definitions disagree here, so proceeding will produce conflicting results; I recommend standardizing on the first | First I checked A, which says X; then I checked B, which has another branch; in between it passes through C and D... |

If you cannot state the point in one clear sentence, finish digesting before bringing it to the user.

## 2. Hard line: no internal coordinates

When addressing a human user, **omit file paths, line numbers, variable names, raw field spellings, internal call chains, and long unedited branch logic** (unless the user explicitly asks for coordinates). Keep those details inside internal artifacts or entry bodies for the implementer.

## 3. When asking for a decision: one topic at a time, four-point compass

Focus on one decision at a time and cover four points naturally in a few sentences (no rigid table required):

- **What needs settling / what is wrong**: one sentence naming the fork or issue.
- **Impact if ignored or mischosen**: for bugs or debt, how and when it fails; for open trade-offs, what rework, gap, or experience difference it causes.
- **Options and trade-offs**: viable paths and what each costs.
- **Recommendation**: which path you favor and why.

## 4. Language level (`config get answer`)

Read the user's preference via `config get answer`. Two values are supported:

- **`plain` (default — human language)**: lead with outcomes, cause-and-effect, and order of steps (e.g., "we need to finish A before B, otherwise B lacks its input"). **Avoid jargon wherever possible**; add the term in parentheses only when it helps build shared vocabulary.
- **`technical` (domain-expert / engineer language)**: use the most accurate domain terms directly (e.g., "add a node to this DAG and wire its upstream edge"), skipping basic glosses and going straight to the decision.

Both levels carry the same substance, and **neither includes internal coordinates or undigested trails**. If the user shows they already know a concept, reply in `technical` for that turn; if this recurs, suggest `config set answer technical --global`.

## 5. When to ask

Before interrupting the user, check where the answer lives:

- **User only** (goals, taste/UX preferences, priorities, effort and acceptable trade-offs) → ask once with options and trade-offs.
- **Reversible internal details** (internal naming, organization, step ordering) → decide autonomously and record it in the execution log.
- **Verifiable facts** (existing docs, code, references, or measurements) → inspect directly or dispatch a subagent instead of asking the user.

**Stop to wait for the user only when both hold**: only the user can answer, and work cannot proceed without it.

## 6. Milestone and close-out reports

When reporting results to the user, cover three items in order:

1. **Delivered**: one sentence summarizing what was completed.
2. **Open issues**: anything still unresolved (state "none" explicitly if clear).
3. **Decision needed**: the specific call the user can make now (or what is still missing before a decision is possible).

Always digest subagent reports into these three items before presenting them — never forward raw output verbatim.
