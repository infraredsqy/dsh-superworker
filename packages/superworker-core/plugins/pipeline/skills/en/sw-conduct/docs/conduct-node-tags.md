# Conduct: Node Ownership and `unassigned` Intake

> Design reference for **explicit subgraph coloring**: how a cycle owns work (`nodes`), the exclusivity rule, the line's `kind`, and how an `unassigned` node is taken in.
> For state and advancement contracts, see [`./conduct-state.md`](./conduct-state.md); for dispatch, see [`./conduct-dsh-dispatch.md`](./conduct-dsh-dispatch.md); for instruction scope visibility across concurrent cycles, see the context-injection section in `conduct-state.md` (instructions exist at two levels only: `global` and `cycle`).
>
> Core rule in one sentence: **Only nodes a line colors into its `nodes` subgraph are ever scheduled; ownership is exclusive per unfinished node; work no line owns reads as `unassigned` and never runs by itself.**

## 0. Motivation

When a single DAG holds copywriting, code, and art tasks together, filter-based picking cannot answer the questions that matter: which line owns which work, what remains unclaimed, and whether two lines might grab the same node.

Explicit coloring answers all three: each cycle carries a `nodes` set (its subgraph), and only nodes in that set are ever picked, by DAG dependency order. A node outside every line's subgraph is `unassigned`—visible in `dag list`, scheduled by nothing, waiting for a line to take it in.

## 1. The Line's `kind`

Each line declares one work kind: `code` (default), `art`, `doc`, or `none`. Plugins that subscribe by type declare `applies_to` in their `plugin.json` (e.g. `["code"]`); the host asks such a plugin only on lines whose `kind` matches.

- `none` is pure execution: no type-subscribed plugin is asked at all.
- A declaration without `applies_to` is not type-subscribed and is asked on every line.
- There is deliberately no `all` kind: a plugin applying to several kinds names them (`applies_to: ["art", "doc"]`).

## 2. Ownership and Its Doors

- **`cycle start <slug> --nodes <ids>`**: creates the line, colors the named nodes in, and pins the ready ones (the default-line pointer `current` is written too).
- **`cycle add <line> <node…>`**: colors nodes into the line without claiming them—the way an `unassigned` node is taken in.
- **`dag add <title> --cycle <line>`**: a fresh node joins the subgraph at birth; without the flag it stays `unassigned`.
- **`hold <node> --cycle <line>`**: colors and claims in one step.
- **Exclusivity**: one unfinished node belongs to one line at a time, by subgraph and by claim alike. `cycle add`, `hold`, and `dag add --cycle` all gate on it—a node colored into (or held by) another line is refused, naming that line.

## 3. What Coloring Does and Does Not Touch

- **In-flight nodes are unaffected**: once a line claims a node, it finishes and closes normally, whatever else changes.
- **Dependencies and statuses are untouched**: being outside a line's subgraph is distinct from having unmet dependencies or being shelved. An `unassigned` node keeps its status (`todo`), its edges, and its readiness reading—only no line will pick it.
- **Ranking is computed once**: scores are still computed over the entire unfinished subgraph; scoping only drops rows outside the line's own subgraph. The top node within a subgraph follows the exact same ranking as the full graph.

## 4. `unassigned`

A node is `unassigned` while it is unfinished and no line colors it in and no line holds it. `dag list` and `dag info` mark such rows with `unassigned: true`; the conductor reads it as "this work is waiting for someone to take it in."

Taking it in is one command: `cycle add <line> <node…>` (or `dag add <title> --cycle <line>` at birth). The engine never auto-schedules `unassigned` work—there is no background collector line.

## 5. Stopping When the Subgraph Has Nothing Ready

If the line's own subgraph has ready nodes, it picks the top-ranked one. When it has none, the stop reason says which case this is:

- **Waiting on dependencies**: the subgraph still holds unfinished nodes whose dependencies have not delivered—the reason names them.
- **Held elsewhere**: a ready node of this subgraph is in another line's hand (a hand-built or legacy state; live coloring gates prevent it)—the reason names that line.
- **Archived (milestone)**: the whole subgraph is delivered and the hand is empty. Archived lines refuse new work until nodes are colored back in; coloring is the explicit un-archive.

Stopping returns the decision to the user: this line's work is done, and whether or when to feed it more is a human decision.
