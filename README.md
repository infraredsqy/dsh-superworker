# dsh-superworker

English | [中文](README.zh.md)

`dsh-superworker` is a [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) plugin
that renders a `.superworker/` pipeline record as a panel in the DSH Web UI.

The host half reads the record (`.superworker/`) of the current session's workspace and serves it behind a
gateway; the browser half draws it as the **Superworker** panel in the sidebar. Everything on screen —
instructions, node details, the map of who owes whom, the issue pool, the spark pool — comes from that
record, and writes from the panel go back to the same place.

In a session the pipeline is also reachable as the agent-facing `superworker` tool: it answers the
pipeline's words in place. The tool is registered once for the whole host, and the registry asks one
condition on every step, so a session whose workspace holds a `.superworker/` record sees the tool
from its first request. What rides into a step as runtime context is decided by the session's
position in the record: a session the opener dispatched onto a node carries that line's instructions
plus the project's globals — the listing `instruction list --node <node>` prints there, which for a
git worktree is its main tree's listing; a session the record cannot place (a consult, a hand-opened
one) stands on no line, carries the globals alone, and only from the step after it has run a
pipeline word of its own — help pages are not an arrival. Anywhere else the tool appears when one of
the `sw-*` skills is loaded, or when a user invokes one: an `/sw-*` invocation is seen before that
step is sent, so the request carrying the skill's instructions already carries the tool. Until then
that session's request header stays exactly as it would be without this plugin. The record is read
on every step, not once: a workspace that gains one mid-session carries the tool from the next
step, and a session that leaves the workspace stops carrying it.

## Status

Early, and tied to the DSH developer preview. The manifest declares an `engines.dsh` range, and DSH
refuses to install or boot the plugin outside that range (`incompatible-version`, with an opt-in
exemption command). The range follows DSH's breaking line and starts where this line's own mechanism
does: **0.2.2** is the first DSH whose tool registry asks a registration whether a given step should
see it, and that answer is what keeps the tool out of every session without a pipeline. An older
host honors no condition at all, so the tool would simply never appear there — those hosts are
refused up front. Inside 0.2.x any later rc is admitted, and the range moves when DSH moves to 0.3.

The `.superworker/` record it draws is at the same stage: still being worked out, with plenty left
to refine, and it will keep moving as the design settles. Each change follows what running a real
pipeline teaches, so the shape converges on what a pipeline actually needs — and feedback from a
live pipeline is what steers the next one.

## Install

Prerequisites: a DSH install with a profile to install into. The panel's writes are answered in place by
its host half (the engine's own words layer), so there is no command to install and no `PATH` entry to
arrange. The panel reads the workspace of the session you have selected; with no session selected it
says so.

Download the `.tgz` from this repo's [Releases](https://github.com/infraredsqy/dsh-superworker/releases)
and point DSH at the file:

```sh
dsh plugin --profile <name> add ./dsh-superworker-<version>.tgz
dsh plugin --profile <name> add dsh-superworker                  # the same artifact, by name (npm)
```

The package ships prebuilt — installing runs no build steps. pnpm may print a few `missing peer`
warnings: those packages are provided by DSH itself and resolve at runtime, so the warnings can be
ignored. The version policy and the third route (installing from git) live in
[docs/publish.md](docs/publish.md).

## Quick Start

1. Open your workspace in DSH and select the **Superworker** panel in the sidebar (use the `?` button in
   the header anytime to reopen the Quick Start guide).
2. Start with `/sw-route <your goal>` — or click **Quick start with /sw-route** / the bottom-right `+`
   button in the panel. On a brand-new workspace, `/sw-route` initializes `.superworker/` automatically
   and turns your goal into planned steps.
3. Run `/sw-conduct` (or launch it from the bottom-right `+` menu) to drive steps forward and review
   results; track live progress and any decisions waiting on you in the panel.

## What you get

- a **Superworker** entry in the Web UI sidebar: views over the record — the overview, the board (the
  map or the list of details), achievements (one card per archived line, opening to its delivered
  nodes and their sessions), instructions, the issue pool, and the spark pool — plus the panel's own
  settings. The tab row opens on three of them (now / board / issues) and keeps the rest under
  **More**, where a view can be pinned into the row, folded back, or dragged into place; a gear at the
  header's right end opens the settings, whose pane carries the project's knobs and a **Pipelines**
  section: pick one line and read, write, and clear that line's own policies, its kind, and its
  line-layer overrides
- a **Superworker settings** section in the DSH settings: whether archived instructions show,
  whether closed issues show, whether promoted and dropped sparks show, whether an archived line
  stands on the map as one milestone card (which opens to the cells it holds), whether a settled line
  opens its next round by itself, whether the instructions in force are carried into the session
  context, and the machine-wide terminology level (whether a term's name carries one plain sentence
  when reporting to a person)
- to verify an install: `dsh --profile <name> --dump-config`, and look for the
  `# == dsh-superworker` section

## Development

```sh
pnpm install --frozen-lockfile
npm test                  # unit tests: builds both products, then runs both suites
node tools/css-check.mjs  # the style-layer rules
npm pack                  # the distributable
```

`npm test` builds both products and runs both suites, the plugin's and the engine package's. What
each file pins, and what is walked by hand instead, is in [tests/AGENTS.md](tests/AGENTS.md);
[docs/publish.md](docs/publish.md) carries the hand pass, and `tools/testbed/` boots an isolated
DSH instance for it.

The repository map and ground rules live in [AGENTS.md](AGENTS.md). Read
[docs/design-principles.md](docs/design-principles.md) before touching the UI, and
[docs/publish.md](docs/publish.md) before shipping a version.

## Contact

Support for running this in your own pipeline, feedback on how it went, and commercial questions
go to [infraredsaw@gmail.com](mailto:infraredsaw@gmail.com). Bugs and feature requests are better
filed as [issues](https://github.com/infraredsqy/dsh-superworker/issues) — that way the next person
who hits the same wall finds them.

## License

[MIT](LICENSE)
