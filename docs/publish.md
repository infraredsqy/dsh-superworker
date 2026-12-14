# Publishing and Installation

> This document defines the **public package contract**, **installation routes**, **release policy**,
> **pre-release verification pass**, and **known constraints** for `dsh-superworker`.
>
> - **No version numbers**: neither this package's version nor specific DSH versions are copied here.
> - **No duplicate inventories**: exact `files`, plugin skill lists, and merge-driver command strings
>   live in `package.json`, each `plugin.json`, and
>   [packages/superworker-core/docs/merge.md](../packages/superworker-core/docs/merge.md).
> - **Public contract vs. maintainer automation**: this document states *what* must hold and *why*;
>   maintainer-side release choreography and local environment workarounds live in local automation,
>   not here.

## Delivery Model & Package Surface

End users never run build steps. All shipped artifacts are prebuilt once in this repository through a
single authoritative chain in `package.json`: `build:products` (engine build -> types -> host half ->
browser half -> standalone export). `prepack` invokes `build:products`; `npm test` walks the same five
steps through `tools/test-all.mjs`, split so the engine suite starts as soon as the engine build lands.

The chain ends in a second delivery form beside the DSH plugin: the **standalone export** — the same
panel with a React runtime inside, bundled as one IIFE under `lib/standalone-ui/` with the joined
sheets beside it as a stylesheet file. It serves a browser host that is not DSH: the host links the
stylesheet and calls the bundle's mount hand instead of loading a DSH plugin. The sheets are the same
files in the same cascade order as the DSH artifact's, and every sheet that ships passes the same
layer ruler, so the two products cannot disagree about what the panel looks like.

```sh
pnpm install --frozen-lockfile
npm run build:products
```

The package manifest (`files`) ships only what runtime and downstream tooling require: both runtime
entries, the standalone pair under `lib/standalone-ui/**/*`, `lib/types/**/*.d.ts`, `locale/*.json`,
`cordis.patch.yml`, the built engine artifacts under `packages/superworker-core/dist/**/*`, and the
full plugin trees under
`packages/superworker-core/plugins/**/*`. Plugin folders ship whole so bundled skills stay paired
with their sibling reference files and match the exact engine build. Intermediate client build
artifacts (such as `lib/client-body.js`) are removed after bundling and never enter the tarball.
The engine package carries its own manifest `files` admitting only `dist`: packing
`packages/superworker-core` alone yields the dist-only tarball an external harness inlines (the
Antigravity sidecar vendors the engine under its sidecar).

### Entrypoints & Exports

| Export | Target | Consumer |
|---|---|---|
| `.` (`main`) | `lib/host/index.js` | Host half: registers `ctx.superworker` and exposes gateway endpoints |
| `./client` | `lib/client.js` | Browser half (`dsh.client.platform: "web"`): loaded by the DSH web shell |
| `./standalone-ui/superworker-ui.js` | `lib/standalone-ui/superworker-ui.js` | Standalone browser bundle (IIFE global `SuperworkerUI`): the panel's mount hand and word tables for a host that is not DSH |
| `./standalone-ui/superworker-ui.css` | `lib/standalone-ui/superworker-ui.css` | The standalone bundle's stylesheet, linked by the same host's page |
| `./locale/*.json` | `locale/{zh,en}.json` | DSH plugin inventory metadata (separate from the panel's internal locale bundle) |

### Key Manifest Invariants

All structural invariants below are enforced by `tests/package-surface.test.mjs` (`npm test`):

- **Profile mount (`dsh.bundle.patch`)**: points to `./cordis.patch.yml` (an `insert` entry with id
  `superworker`). `dsh plugin add` merges this layer into the profile's `dsh.profile.bundles`, and a
  profile's own `cordis.patch.yml` can still disable or override it by id.
- **Client load dependencies (`dsh.client.inject`)**: declares both
  `@deepseek-ai/dsh-client-connection` and `@deepseek-ai/dsh-client-locale`. **Neither may be
  removed**: without `connection`, the panel mounts before the data seam is ready and cannot read
  records (even while host endpoints work); without `locale`, the panel still renders with its
  built-in fallback language, but stops following DSH's locale setting.
- **Host compatibility (`engines.dsh`)**: the lower bound sits at the DSH version that introduced
  per-agent tool sets (`ctx.tools.include` + `set(agent, names)`), which is the seam the wake needs;
  the upper bound tracks DSH's breaking line as `<0.4.0-0` rather than pinning an individual rc. The
  trailing `-0` is intentional: DSH evaluates ranges with
  `semver.satisfies(runtime, range, { includePrerelease: true })`, so `<0.4.0` alone would mistakenly
  admit `0.4.0-alpha.1`.
- **No CLI binary; one spawned helper**: `package.json` declares no `bin` entry. Both agent tool
  calls and panel actions execute in-process through the engine's `answer()` layer. The only file
  spawned as a child process is the git merge driver at
  `<install-dir>/packages/superworker-core/dist/merge-ledger.mjs`; its registration, arguments, and
  exit codes are specified in
  [packages/superworker-core/docs/merge.md](../packages/superworker-core/docs/merge.md).

## Packing Locally

```sh
npm pack --pack-destination .tmp/pack
```

`npm pack` requires no authentication and leaves the repository clean (`.tmp/` is gitignored).
Inspect tarball contents with `tar -tzf <path>` (on Windows with GNU tar, pass `--force-local`
before short flags when using drive-letter paths).

`npm pack` normalizes archive mtimes so identical inputs produce a stable SHA-256 hash. Note that
incremental `tsc -b` does not remove stale `.d.ts` files left by deleted sources — delete `lib/` and
re-pack before comparing a local tarball's hash against a clean CI build.

## Installation Routes

All routes go through DSH's plugin installer (`dsh plugin --profile <name> add <target>`):

### 1. From npm (recommended)

```sh
dsh plugin --profile <name> add dsh-superworker
```

`package.json` sets `publishConfig.tag` to `latest` so prerelease versions (which npm refuses to
publish without an explicit dist-tag) still resolve cleanly from the bare package name and transition
naturally when stable versions ship.

### 2. From a GitHub Release tarball (offline / fallback)

Download the `.tgz` attached to the GitHub Release and install it directly:

```sh
dsh plugin --profile <name> add ./dsh-superworker-<version>.tgz
```

This installs the exact same prebuilt artifact as npm and runs no build scripts.

### 3. From git (contributors / development)

```sh
dsh plugin --profile <name> add github:<owner>/<repo>
```

A git checkout contains source only, and pnpm >=10 blocks dependency build scripts by default. The
first `add` fails and prints the key to authorize in that profile's `pnpm-workspace.yaml`:

```yaml
allowBuilds:
  dsh-superworker: true
```

Authorizing `allowBuilds` permits code execution during install — only enable it for trusted sources
and pin a specific commit. Because this repo wires its build into `prepack` rather than `prepare`, a
git install also requires either prebuilt artifacts or a self-contained `prepare` script.

## Verifying and Removing an Install

```sh
dsh --profile <name> --dump-config                  # print merged config tree without booting
dsh plugin --profile <name> remove dsh-superworker  # uninstall plugin and remove its bundle layer
```

In `--dump-config`, locate the `# == dsh-superworker` section: its first top-level entry is
`- id: superworker`, pointing to this package with both host and client artifacts present on disk.

Config layer precedence is: profile `dsh.profile.bundles` (in manifest order) -> profile
`cordis.patch.yml` -> `$DSH_HOME/cordis.patch.yml` -> CLI `--patch` flags. Later layers override
earlier ones by entry `id`, replacing the entry's entire `config` object rather than merging keys.

**Bundled skills**: the plugin writes no skill files into the DSH home. When the plugin line loads,
it registers a native DSH skill provider that serves the bundled plugin skills straight from the
shipped plugin folders, per workspace: a lookup's workspace decides which plugins' skills are in
force there — filtered by the host's `disabledPlugins`, each plugin's `requires` chain, and the
workspace-resolved `code` setting (a workspace that states nothing of its own — or a lookup that
names none — falls back to the machine-level reading). Language selection and each skill's
frontmatter invocation policy are preserved, and a skill's relative references resolve against its
shipped skill folder. A `disabledPlugins` change or a landed `config set` / `config unset` of
`code` — from the panel or the agent tool — refreshes the catalog without restarting the host; a
host that offers no skill-provider registration loads the line as before and serves no catalog. The
one disk action is the take-back of the skills an earlier file placement recorded in
`$DSH_HOME/superworker/skills.json` (falling back to `~/.dsh` when `DSH_HOME` is unset): its
recorded files under `$DSH_HOME/skills` are removed once and the manifest goes with them, an
unreadable manifest removes nothing, and anything unrecorded — third-party skills included —
stays. Uninstalling unregisters the provider, so the catalog entries go with the line and no skill
files are left behind.

## Release Policy & OIDC Publishing

> **Explicit maintainer approval is required before every release.** Being able to publish is not
> permission to publish. Never cut a release just to test CI or OIDC configuration; verify config
> changes on the next genuine release. Changes that do not affect the shipped package (`docs/`,
> comments, tests, CI config) are not a reason to release.

Releases use **npm OIDC Trusted Publishing** via `.github/workflows/publish.yml`:

- **Triggers**: pushing a `v*` tag (from the release branch) or manual `workflow_dispatch`.
- **Permissions**: strictly `id-token: write` and `contents: read`. **Never add long-lived npm
  tokens or secrets to the workflow** — eliminating stored credentials is the entire point of OIDC.
- **CI build**: the workflow runs `npm test` and `node tools/css-check.mjs` on Linux before
  `npm publish` (which runs `prepack` -> `build:products` in a clean environment).

### Post-Release Verification Criteria

Do not stop at a zero exit code from `git push`. Every release is complete only when all of the
following are verified:

1. **Workflow succeeded on CI**: the triggered `publish.yml` run passes both `npm test` and
   `node tools/css-check.mjs` on the Linux runner.
2. **OIDC authentication succeeded**: if CI fails with `ENEEDAUTH`, verify that the npmjs.com Trusted
   Publisher entry matches `package.json`'s `repository.url` and workflow filename verbatim, and
   explicitly permits `npm publish` (not just `npm stage publish`). Note that a newly created,
   unverified Trusted Publisher configuration expires after 48 hours if unused.
3. **Registry metadata matches**: the new version appears on `https://registry.npmjs.org` (npm may
   briefly return 404 while processing — wait and retry rather than re-publishing), `dist-tags.latest`
   points to it, and `dist.shasum` matches the CI publish log.
4. **Provenance attestation is present**: the published version carries npm provenance attestation
   (generated automatically for public repos + public packages published via OIDC).

## Pre-Release Verification

### Automated Checks

Run all four before cutting a release:

- `npm test` — builds all artifacts and runs the fast lane of both the plugin and engine unit suites
  (including rendering the browser half against in-memory records with zero console errors). The
  build is pipelined: the engine suite starts as soon as the engine build lands, while the plugin
  half's build runs beside it and gates the plugin suite.
- `SW_SLOW=1 npm test` — the full tier of those same two commands: also the cases that lay down real
  `git` worktrees, wait on the real clock, mount the whole panel or bundle the engine.
- `node tools/css-check.mjs` — validates stylesheet scoping, token usage, theme contrast floors, the
  order between marks that must lead one another, and that a guarded name is never truncated.
- `tools/testbed/testbed.ps1` (`up` / `check` / `down`) — boots an isolated DSH instance and verifies
  installation, startup manifest registration, and host gateway responses.

**The CI gates run the fast tier only**: `publish.yml` and `tools/wsl-check.ps1` both run bare
`npm test`; the full tier is a separate pass, under the same `SW_SLOW` switch the engine package's
own suite already reads (the convention is in [tests/AGENTS.md](../tests/AGENTS.md)).

**Always verify the packed `.tgz`, not just a linked checkout**: pack with
`npm pack --pack-destination .tmp/pack` and pass `-Plugin <.tgz>` to `testbed.ps1 up`. Without
`-Plugin`, the testbed links the working directory directly instead of testing the packaged artifact.

### Manual UI Pass

Unit tests deliberately avoid pinning panel copy and fine-grained layout because they iterate
frequently; the real-record visual checks below are verified by hand in a profile pointed at a
workspace with a live `.superworker/` record (this repository has one):

- **Live record across all views**: every view renders cleanly — Overview windows and rows,
  Map/Graph cards and edges, Achievements entries (one per delivered line, the latest delivery
  first), Issue Pool readings, Spark Pool cards (a lone idea stands as one centred card; promoted
  and dropped sparks return to the grid only with the spark pane's own lean/full switch, which
  stands only while the pool holds closed history), and Instruction cards (one sentence per card in
  a centred column; the archived sentences return to the column only with the instruction pane's own
  lean/full switch, which stands only while the record holds archived sentences; recording happens
  from the pane's corner disc, whose scope picker offers global and per-line only — no per-node
  option). None of the three list filters carries a row on the Settings view.
- **Header and the settings door**: the header stands in two rows — the brand mark and the workspace
  selector above, the row of views below — with the gear at the header's right end, outside that
  row. The gear opens the Settings view, and a second press returns to the view it was pressed from
  (the row's own first stop when the screen has not been anywhere yet). No word for the settings
  page stands in the row itself.
- **Settings page**: the band over the rows carries the scope switch — project defaults and one
  pipeline, standing only while the record holds a line, with the picked line's pill and its state
  word beside it in the line scope — and the file each scope writes at the band's right end. The
  rows stand in five blocks: the frequent ones, then the code kit together — its own switch
  leading, its knobs and the three plugins that declare it their parent behind it, grayed under
  the dependency word while the kit switch reads off — then the per-node review rounds in a group
  of their own, apart from the drained-line acceptance, then the acceptance review's switch, the
  one inspection that stands alone (a line folds every group into the last block, each under its
  own subhead), then the advanced block folded until asked — what a project sets once, then the
  enabled plugins' thresholds, a switch that is off hiding its limit row. Above the project
  page's rows stands the starter preset's standing, when there is one to say: a project whose
  explicit preset fields differ from the machine's starter preset gets one quiet line — the
  project's own settings govern — and a project that states no explicit kit setting gets that
  line instead, with the one press that writes the current starter preset's fields onto the
  project layer through the host's own backfill road (one call, so a field naming a plugin this
  machine has not installed still lands). The three inspections that spend the reader's own tokens — the
  acceptance review, the file split and the test audit — start uninstalled, so the folded block's
  head counts `已启用 3 / 6` on a fresh machine and one press there installs one of them everywhere
  at once (the panel's disabled list is the machine's, not a workspace's); the two still being
  changed lead their own name with a framed blue `实验性` mark (`experimental` in English), which says
  how settled the feature is and never whether it starts installed. The folded drawer leads with
  the machine's own defaults — the per-node review's two knobs and then the kit's switch, each
  drawn only while the machine's reading holds its knob; the kit's switch is the one switch that
  is not an installation toggle, and a dependent plugin's toggle stands grayed under the
  dependency word while it reads off. A value set on the scope in hand wears the override ink on
  its label and leaves the way off this layer as plain text set before the control — reset on the
  project, inherit again on a line — and the folded block wears that ink on its own head while a
  value inside was set here. The four inspections state their own thresholds (1500 lines, 1 review
  round, weight 40, 60 seconds), so a fresh project reads a number in force;
  a line page asks every printed plugin, the way the project page does. A number box takes whole
  numbers only, at the row's own floor, and puts the
  reading back on a refusal; the review round cap's emptied box writes the engine's own
  "unlimited" word on the project, a line's emptied limit hands back to the project's value, and a
  project's emptied limit hands back to the declaration's factory number.
- **Tab row and the More menu**: the row opens on its three anchors (Now / Board / Issues), and the
  remaining views wait under More — a door beside the row rather than one of its stops. Pinning a
  waiting view stands it at the row's end; a fold mark on a pinned view sends it back to the menu,
  which carries the pin move on each of its rows instead, and no anchor carries either mark. Once
  every view is pinned the trigger leaves the page entirely. While the current view waits under the
  trigger, the trigger wears that view's own word and the row's active underline. Dragging a stop
  draws the insertion line on the half of its target the pointer is over, and the drop lands on that
  side. The arrangement is remembered across reloads, and a hand-edited or stale `pinnedTabs` still
  opens a usable row rather than leaving the panel without one.
- **Achievements drawing**: the board's middle drawing answers what the past delivered, read as a
  chronicle: the project's own totals over one centred reading column — achievements, cells, and the
  measured time, each with its unit — then one entry per delivered line down a single axis, latest
  delivery first. An entry carries the day it landed, the line's title, how many cells it stands for
  and what their work measured, and opens in place to those cells, whose rows open their sessions; a
  delivery big enough to stand apart marks its dot and its count. A time covering only part of the
  counted cells says so in its own unit, and a record that measured nothing draws no time at all
  rather than a zero. Each entry's head carries a second press — view topology — which lands the
  board on its map with that line in scope, drawn whole whatever its state; the press is its own
  target and never folds the entry. With nothing delivered the pane is one sentence.
- **Map spotlight and adrift frames**: pointing at a card's line tag, or focusing the card by
  keyboard travel, holds the map's spotlight on that line: its cards and wires take ink, the rest
  steps back, nothing moves. A pointer's press on a card takes the spotlight off rather than
  locking the map into that line's ink; only the keyboard's travel holds it by focus. A card no line
  claims and none holds, not yet delivered, wears a dashed frame; the four state colours stay the
  states' alone. On every layer a line's cards stand as one run of rows — runs in the lines' own id
  order, unclaimed cards tailing — and the same record draws the same map on every open.
- **Map lens**: the field's top-left pill names the lens the drawing stands on — recent, all, or the
  picked line's own name — and opens into the base-lens switch over the list of lines, the live ones
  first, the delivered newest-first, each row with its cell count. `Recent` (the default) draws the
  work still in play — every line not archived, plus the adrift cells that still owe something — and
  once everything has delivered it walks back through the delivered lines, newest first, taking each
  line whole until about thirty cards stand on the page. `All` draws the record whole. Picking a
  line — a row in the list, or the tag on one of its cards — stands the drawing on that line alone,
  whatever its state, and the × beside the pill's picked name hands the page back to the base lens.
  The base lens survives a reload (persisted as `mapLens`, not offered on the Settings view); the
  pick does not. The open list keeps its wheel and presses to itself — the camera under it never
  moves — and `Esc`, a press on the drawing, or an answer closes it.
- **Board band**: the three-way drawing switch holds the band's left end and the count of what is in
  hand its right, and neither moves as the drawings change; the count pills (`waiting` / `running` /
  `ready`) read the in-hand buckets rather than the list's sections, follow the line a jump scopes
  the page to, and omit empty segments rather than printing zeros.
- **Detail drawing**: the board's second drawing is the record's complete list, one section per line
  — the lines still in play first, in the record's own order and open; the delivered lines after,
  latest delivery first, folded until asked; and one trailing section for the cells no line owns,
  open while something in it is still owed, folded once nothing is. A folded head counts the cells
  it still holds, and an archived line's head names its last delivery. A line with no cell draws no
  section, a cell two lines claim stands in each of them, and within a section the cells stand in
  the triage order — a person's wait first, then what a line is on, what may start, what still owes
  a prerequisite, and the settled last. Each line's head carries a second press — view map — which
  lands the board on its map with that line in scope, drawn whole whatever its state; the press is
  its own target and never folds the section. The rows keep their readings and their two presses —
  the session a cell was born in, and a fresh session for a cell that may start — and under a scope
  the page holds the one section the reader asked for.
- **Overview windows**: primary nameplate extends cleanly to the left without clipping; child window
  titles stay on one line inside the frame; overflowing rows fade at the top with no scrollbar; all
  four animations fire at the right moments (window enter, window exit, new row arrival, waiting
  border pulse).
- **No-record workspace**: with neither current nor legacy record directories present, the panel
  states there is no record and renders no views.
- **Unreadable record**: with `.superworker/` present but files unreadable, the panel reports that
  the record cannot be read.
- **Partial workspace**: with only an issue pool or only a pipeline present, the absent view
  collapses to a single-line notice.
- **Spark pane actions**: parking a spark happens in the pane's corner disc, and the write lands
  and clears the form, folding the corner back, only once it landed — a refused write keeps the
  reader's words, and a write still in flight holds the form; a parked card carries the set-aside
  action, a promoted card carries what the record says the idea became, and a dropped card carries
  none; a promoted spark's association is a press that lands the board on its map — scoped to its
  line, or focused on its cell, whatever the line's state; a word this record cannot seat stays
  plain text; the pane's lean/full switch is the only control for the pool's filter — it holds no row
  on the Settings view, and the answer survives a reload.
- **Interactive actions**: pan and zoom the graph, switch the board's three drawings, switch the
  map's lens and pick a line in it, press through every view in the row and every view waiting
  under More, switch locale, add/archive/delete an instruction, modify a setting to confirm disk
  persistence, and trigger the unassigned-cells agent consult button when unassigned nodes exist.
- **Overview Full / Compact toggle**: switching to Compact collapses each window to one row per step
  with active-step phrasing and a title no smaller than its step rows; the selection survives
  toggling back and reloading the page (persisted as `overviewMode`, not duplicated on the Settings
  view).

## Known Constraints

- **Official registry required for publishing**: if a local `~/.npmrc` points at a read-only mirror,
  any direct npm registry query or manual publish must pass `--registry=https://registry.npmjs.org`.
- **No bypass-2FA token automation**: direct publishing via bypass-2FA tokens is being phased out in
  favor of OIDC trusted publishing and staged 2FA approval. All automated releases must use OIDC.
- **No package-manager cache in CI**: `publish.yml` sets `package-manager-cache: false` to follow
  official clean release-build guidance.
- **Manual GitHub Release attachment**: uploading the `.tgz` from `npm pack` to a GitHub Release is a
  separate manual step alongside the npm release.
- **`engines.dsh` compatibility gates**: hosts outside the declared range receive
  `incompatible-version` along with an opt-in `allow-version` command stored in the profile's
  `compatibility.json` (exemptions do not carry across plugin or DSH upgrades).
- **Git installs require script opt-in**: installing from git requires `allowBuilds` in the profile;
  prefer the prebuilt npm or `.tgz` routes.
- **Per-workspace skills shadow plugin skills**: same-name skills in a workspace's own roots
  (`<project>/.dsh/skills` and `<project>/.agents/skills`) outrank the entries the plugin serves —
  DSH's own per-workspace override. When shadowed, the host logs a diagnostic line without
  modifying files on disk. Same-name copies in the user roots (`$DSH_HOME/skills`,
  `<agentsHome>/skills`) rank below the served entries and cannot shadow them.
