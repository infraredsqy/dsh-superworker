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
single authoritative chain in `package.json`: `build:products`. `prepack` invokes it; `npm test` walks
the same chain through `tools/test-all.mjs`, split so the engine suite starts as soon as the engine
build lands.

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

What ships is the `files` inventory of `package.json` — its one authoritative copy — taken to what
runtime and downstream tooling require, and each choice carries its reason: plugin folders ship whole
so bundled skills stay paired with their sibling reference files and match the exact engine build.
Intermediate client build artifacts (such as `lib/client-body.js`) are removed after bundling and
never enter the tarball. The engine package's own manifest `files` admits only `dist`: packing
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
- **Host compatibility (`engines.dsh`)**: the lower bound sits at `0.4.0-rc.1`, whose workspace-file
  service takes explicit host root bindings and absolute locations — the shape the record reader
  adapts to. The upper bound tracks DSH's next breaking line as `<0.5.0-0` rather than pinning an
  individual rc. The trailing `-0` is intentional: DSH evaluates ranges with
  `semver.satisfies(runtime, range, { includePrerelease: true })`, so `<0.5.0` alone would mistakenly
  admit `0.5.0-alpha.1`.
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

**Bundled skills**: The plugin writes no skill files into `$DSH_HOME/skills`; instead, it registers a native DSH skill provider that serves bundled plugin skills directly from the shipped plugin folders, filtered per workspace by `disabledPlugins`, `requires`, and the workspace-resolved `code` setting (with live refresh on changes and fallback to machine-level readings). On startup, any legacy files recorded in `$DSH_HOME/superworker/skills.json` are cleaned up once (leaving unrecorded and third-party skills untouched); uninstalling removes the provider so no skill files remain.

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
frequently; run a quick visual smoke pass against a live `.superworker/` workspace before releasing:

- **Themes, contrast & layout**: light and dark themes render cleanly with readable contrast, no clipped nameplates or overflowing row titles, and intact responsive layout.
- **Two-row header**: the first row carries the brand, workspace selector, the pipeline picker while the Pipeline page reads a record with lines to name, and the header doors; the second carries the row views and the toolbox for the page in front — on Pipeline, the in-hand counts and the Map/Detail switch. No page keeps a third row. On narrow rows the first row's two name fields yield in order — the workspace narrows to its mark before the line's name clips under an ellipsis — and each keeps its whole name on its hover and in its open list; the pipeline picker's open list stays inside the panel's own room.
- **Navigation & localization**: the row views (Now, Pipeline, Wins, Issues, Instructions, Sparks), the `More` trigger folding the drawn tail by measured width and holding the folded and unpinned views — its room reserved on the row whenever a view waits pinned nowhere so it never sits over the tools beside the row, and a pin action offered only for a view pinned nowhere, never for a pinned view merely folded — pin/unpin/reorder surviving reload (the anchor views Now, Pipeline and Wins are never removed), the Settings gear, and `zh`/`en` locale switching all work without console errors; a pick, pin or unpin leaves the keyboard on the view's new tab, else its menu item, else the `More` trigger, and a trigger that takes focus and then retires as the row grows hands it to the view now shown.
- **Workspace selector**: the header trigger names the picked workspace — on the narrowest rows only its mark stands — and keeps its full path reachable when the nameplate clips it — the clipped field hands the whole path to its hover, and the trigger and the header tools hold separate press boxes on the narrowest rows so one press never fires the other; the open list keeps DSH's own order — the ungrouped bucket last, the picked row checked — and a term filters over names and paths, a no-match notice carrying its own way back until clearing restores the list; the keyboard walks the rows and wraps, Enter picks and hands the focus back to the trigger, Escape folds without picking, and an IME candidate confirm never picks; the list stays inside the page's own room on narrow fields and under a soft keyboard, and switching between workspaces — including the ungrouped bucket — re-reads the record leaving nothing of the one read before.
- **Model & effort picker**: every model row — project and line scopes, plugin model rows, the node panel, and the machine settings' default row — reads through one drill-down trigger that names the effective model with its bound effort, or the follow/inherit word when the chain states nothing, and clips a long name under an ellipsis that hands the full reading to its hover; the open layer always shows both rows — model and effort — and the effort row stays visible in every state: adjustable for a bound model with efforts (set here or inherited from above), grayed "unsupported" beside a model without efforts, grayed "follow default" while no concrete model stands on the chain; the model list keeps the follow/inherit clear-out entries on top, groups the catalogue by provider, filters on a term, and keeps an out-of-catalogue handwritten value's own row — picking lands the model at its own default effort and folds; the effort list puts the model default first with the active effort checked, and a pick writes model and effort as one bound entry — on an inherited model the narrow layer takes the effort alone without losing the model, and a follow pick clears this host's entry alone so another host's machine-layer row survives; same-name effort variants fold into one entry while the full model identifier still lands on disk; the keyboard starts on the standing value and walks the rows, Escape closes the layer first and never takes the node panel down, a press outside or focus leaving folds, and an IME candidate confirm never picks; the open layer stays inside its page's own room at narrow and short fields, in both themes.
- **Global settings & mode panel**: the settings page presents two selectable preset modes (**General** and **Code**) with no third custom card; when effective preset-controlled fields diverge from the basis, a **Custom** badge and dashed comparison-basis card appear alongside an expandable adjustment list separating preset deviations from independent overrides with per-item revert (reverting the default model clears only the current host); independent non-preset overrides neither trigger **Custom** nor add overwrite cost. Switching with an overwrite cost opens an inline preview of field changes and kept independent overrides, cancelled by **Cancel** or `Escape` without writing; preset write failures surface an inline alert inside the mode block without duplicating the footer status. An expandable relative-usage meter sits inside the mode panel, showing qualitative level words, contributing factor tags, a limited-data hint when core keys are absent, and before/after level transitions during preview — never percentages, prices, or bills. The machine default model row notes out-of-catalogue stored values and catalogless manual entry inline; unreadable or failed global config loads offer **Retry**. Read-only seats show a concise notice and retain only the Appearance group; when embedded inside the panel, the settings page follows the panel's live locale.
- **Project & pipeline settings**: the settings page's **Project** and **Pipeline** scopes read the real hierarchy — each row stating its source (**Custom**, **Preset**, **Default**, **From global**, **From project**) — a failed field write keeps the typed draft in its row with **Not saved**, what remains active, **Discard** and **Retry**, a failed starter-preset backfill raises its own inline alert beside the kept entry, and switching target and back loses no failed draft; rows group in reading order under collapsible heads (execution & collaboration, review & acceptance, code engineering, issue pool, test audit, file splitting, **Other settings** for uncatalogued keys) carrying each group's count and overridden count, plugin pairs stay whole in their group, a term matches keys, names, descriptions and option words, **Custom only** keeps rows stated on the edited layer, a filter forces matching groups open, and an empty result offers **Show all**. The pipeline page picks its line from a searchable list (in-play lines ahead of archived, each stating its state), shows a relative-usage meter, locates only that line's own nodes through a search and lists those with their own configuration, jumping a pick to the map's inspector without a second node editor or any preset write entry. The project page's **Project work mode** block offers the **General** and **Code** cards, shows **Custom** beside a comparison-basis card when the effective combination diverges, and expands an adjustments list separating preset deviations from independent project overrides, each revertible in place (reverting an inherited value clears only the project's own entry); choosing another preset previews the effective field changes, the kept overrides and the projected usage reading, and **Apply to this project** writes only the preset-controlled keys on the project layer — clearing a value the preset leaves to inheritance so `auto` answers again — while **Cancel** or `Escape` folds the preview without a write; each target keeps its own search, **Custom only**, group folds and expanded readouts across target switches, but an unapplied preset preview does not.
- **Now, Pipeline & Wins drawings**: while a line is being worked or stands at a human gate, Now draws the session's windows on a stage that answers its width in three tiers — the main conversation beside a column of its subagent conversations on a wide stage, the subagents stacked under the main one at the narrower width, and the narrowest lifting the line's rail into a row above the stage's own scrolling frame — and switches between Full and Brief (persisted across reload) with smooth row animations; the rail stands from the first step on the table, puts steps waiting on a person ahead of the rest, keeps each bar at a fixed length — the lit one a step longer — so a subagent arriving, leaving or paging moves none, and scrolls in place when the steps outrun it; the subagents page two at a time with a range reading and previous/next steps, the pager appearing only when there is a page to turn, clamping as the subagents shrink, and returning to the first page when another main conversation is chosen; a nameplate reads the state word, the reading and the fault word in that order, never a fact it does not hold, and keeps an opaque ground so no line behind it shows through; Pipeline switches cleanly between Map (pan/zoom, lens switching, line spotlight & scoping; a press selects a card and its focused frame says so, a press on the ground lets it go, a press on the selected card does nothing, a held press — one turn of the card's ink ring — opens that card's session, the keyboard's activation on the card in hand goes there too, and a double press is never a way in; the near card's quick config entry below its state column is the only visible node-configuration entry — it shows for the selected card, a resting desk pointer, the keyboard's focus and any card stating a real local policy beyond its host (and wears the configured state for that policy), a touch selects the card first, and it opens the node inspector, beside the drawing on a wide field and docked at the field's foot on a narrow one — leaving selection where it stands and moving the camera only as far as it takes to keep the selected card whole in the room the panel leaves; another card's entry selects and focuses that card in the same room, and pressing another card while the panel stands moves the panel with the selection; the zoom and fit hands and a drag never close or rewrite it, and fit fits the drawing into the room the panel leaves; the head names the platform the node's latest round ran on — the last run on a cell yet to run — and, on a multi-line record, the lines that own the node, each only when the record holds it and with no empty block otherwise; closing it with Escape moves no camera and returns the keyboard to the entry that opened it, or to the selected card's own entry when the panel has followed the selection to another card, with the card kept — while a draft typed but not committed dies with its own subject — switching the panel's node, or the workspace it reads, never lands those words on another node's row; a field's name itself is the help entry — a dotted underline its one mark — that the keyboard walks to and Enter or Space opens, unfolding the field's own sentence in place; the node panel's dispatch-host row takes its name from when the host takes effect — the planned dispatch, the next dispatch, or the dispatch settings — and carries that name to its input for assistive technology; one sentence stands open at a time, taken down by the entry pressed again, by a press outside the opened row, or by Escape — the sentence goes first and the panel stays for the next press, with the focus left on the entry; opening one is never a write, a read-only panel's entries open the same zero-write way, and switching the panel's subject or filtering a row away takes any open sentence down with it; the zoom strip at the field's foot-right corner steps the scale in the percents it prints — the centred percent reading itself is the way back to 100%, keeping the selected card in view without letting it go, hands resting on their bound stand down, and the fit hand speaks of the overview or of the focus, whichever a press leads to; keyboard travel to a card or its quick config entry keeps that seat and the selected card in view together, stepping the camera back when both cannot stand at the current scale, and the camera reads the field's own current box, so a host width change re-aims a focused frame without a window resize; with the inspector open it works in the room the panel leaves, and a reading's own size tick leaves the camera where it stands; the field clips its drawing rather than scrolling it, leaving the legend and strip in their corners; a press or a wheel on the strip must not move the map, and a drag or scroll on the line legend — at the foot-left corner, stopping short of the strip — must not move the map either; a narrow field docks the open panel at its foot, with the zoom strip standing down while it is open, and a short field folds the panel's head to one line, its facts standing down with the folded head, so the form's first control needs no scroll — the title truncates there with its whole name on the hover while the filter and the close stay pressable whole), and Detail list — the map and the list sharing the picked line, base lens, and active node selection, where picking a base lens clears the picked line and switching workspaces clears stale selection; Detail groups by line (including legacy path-only archived cycles when scoped, keeping shared nodes in each owning line and unassigned nodes in a trailing group with no map button), unfolds and scrolls the selected row into view, marks platforms through the same rule as the map, opens only held sessions on row press, and offers separate locate-on-map (focusing without forcing the inspector open) and node-configuration (focusing and opening the inspector) controls without triggering the row's session; replaying an archived line shows a conditional return bar whenever open work remains or Wins is enabled, placing **Back to current pipeline** ahead of **Back to achievements**; Wins reads the delivered past whole under a centered summary framed by quiet decorative traces (stating coverage when only some delivered cells carry measured time, omitting time when none do, and giving a single delivery its own poise), expanded rows name external run hosts (omitting the viewer's own) and offer locate-on-map scoped to that line without forcing the inspector open, and each line's separate topology ask previews that line's real cells and dependency wires (with no invented edges on a single-node delivery) and lands on the map scoped to that line without folding the entry.
- **Now idle cockpit**: an idle record fronts a frameless stage instead of windows — the uninitialized welcome with its one **Initialize the workshop** move, the ready stage naming the featured ready line with a one-sentence plan summary and a single **Start it** press (a **Switch plan** companion appears only while more than one line waits), and the turned-over end state offering **Plan something new** alongside **See achievements** when the Wins view is enabled. In-flight opening and launching actions guard against repeat presses and surface busy wording while opening or dispatching, and the ready and turned-over stages carry the quiet jump back to what finished last at their foot. The resident right drawer keeps every other ready line reachable through its own explicit launch; a row's title hands that line to the stage while the ready stage fronts it, and the drawer is absent on the welcome page and while a celebration stands.
- **Completion celebration**: a delivered line celebrates once — a full-width band under Glow, a small dialog under Plain — until it is read: **Got it** files it away, and **See the result** opens the finished session on this machine or falls back to the finished line's map with a quiet notice when it is not (as does the **Last finished** jump). Narrow widths drop the decorative circuit, re-reading the same completion must not celebrate again, and the system reduced-motion preference holds the band complete and still.
- **Map style & ambient motion**: the settings page's Appearance group holds the panel's only style control — the **Map style** pick, **Glow** (the default) or **Plain** — and it dresses the map, Now's idle cockpit and its celebration alike. In both themes, Glow actually shows the dot-grid ground, the near running card's wash, halo and sweeping rim, and the travelling glints on the wires into running cells; the far tier drops the running card's sweep while its blue frame and tint remain; Plain drops the whole ambient layer while real state colours, platform marks and interactions stay intact. A switch applies in place, moving no camera, focus or gesture; the system reduced-motion preference stops the ambient motion entirely; and factory reset restores Glow.
- **Map tiers, platform marks & line numbers**: the map draws each card in three semantic tiers — far cards are state-tinted outlines carrying only a centred platform mark when one is named, mid cards add one line of title with the platform mark at the right, both on one horizontal axis, and near cards are whole: the state column, a title of up to two lines and the metadata row with the moment. The state's own drawing (ring, check, spinner) belongs to the near tier alone; no tier repeats it, and the far tier drops the running card's sweep while its blue frame and tint remain. The card's title text stays whole — the near card shortens it with CSS alone, and its accessible name keeps every word; no hover tooltip or corner plate repeats it. Platform marks read two separate facts, never mixed: work not started names its planned dispatch target, with a node-layer host override taking precedence over the chain — but a planned target is judged only once the node's own config is settled (confirmed to hold no config file, or read with an answer), so an unanswered, refused or unlistable own-config reading leaves the plan unjudged and draws no mark rather than borrowing the chain — while running, gated, shelved and delivered work names the host its latest round actually ran on. A missing host draws nothing, and the viewer's own platform is never named; an external platform about to be dispatched or currently running wears the purple accent, while history keeps the quiet secondary ink. The page's numbers and legend name only the lines that own at least one cell it draws, in their lens-list order: each card prints the numbers of the lines that own it, and a legend at the field's foot-left lists those lines, with a resting row spotlighting its cells and wires, a press picking that line, and the keyboard reaching the rows as buttons. When just one line owns the page's drawn cells, neither numbers nor legend are drawn, while an undelivered cell no line owns still says "unassigned". The lens control still lists every line with cells in the record, including those the current page leaves out, and its clear hand or a base-lens pick returns from a picked line to the unpicked base lens.
- **Map delivered end state**: when the record is non-empty and every node in it is delivered (completed with no unhandled gate; an empty record never qualifies), the map presents the completion end state — delivered cards quiet down, wires into cells fed by two or more distinct prerequisites are marked, and the latest-delivered cell takes the sole emphasis (Glow marks joins and the latest in its merge/finish hues; Plain uses its quieter delivery rules; a stranded card keeps its red frame ahead of either). The judgment reads the whole record regardless of lens or how many cards are drawn, is a pure projection with no setting or extra field, moves no camera, focus or session entry, and drops immediately when any node reopens.
- **Issues pool**: the second header row hosts the **Open / All** switch whenever records exist, remembering each scope's scroll position and selection across switches; empty states separate zero recorded issues, zero open issues with acknowledged entries remaining, and a cleared pool linking into closed records (when standing entries are gone in **All**, a settled bar offers the same jumps). The meter draws the proportional weight gauge and policy pin only when both the weight table and policy line exist — never fabricating zeros — keeping acknowledged entries visually distinct from open ones, showing standing count when weight is absent, and offering severity chips that filter the list; a clear-filters action removes active search or tier filters. Search matches multiple terms across titles, IDs, modules, sources, decisions, and file paths (`Escape` clears filters and keeps input focus; `ArrowDown`/`Enter` moves into the first row while ignoring IME composition); duplicate titles display their IDs for disambiguation, and a locate control reveals and focuses the selected row. Unfiltered historical groups start collapsed while active filters expand matching groups; expanded groups mount rows progressively in slices while counts and search read the full record, and only the single selected issue mounts its detail card (no write controls). Selection stays on the same issue across live refreshes while it remains visible; wide fields pair list and detail with a draggable divider and a connector wire to the case header, while narrow containers swap between list and a dedicated detail view whose **Back** action or `Escape` restores the prior scroll position and row focus.
- **Instructions**: the second header row hosts the **In force / All** switch only when nodes and archived history exist, remembering each scope's scroll position and focused card across switches; empty states separate zero recorded instructions from zero standing instructions with archived entries remaining (offering a link into **All instructions**), and a no-match search offers a clear action. Multi-term search matches instruction text, notes, IDs, pipeline IDs, scope labels, and state labels (`Escape` clears and keeps input focus; `ArrowDown`/`Enter` focuses the first matching card while ignoring IME composition), paired with clear, locate, and layout-density controls. Cards group in record order by scope (whole project, current/archived/other pipeline, ungrouped, and missing pipelines labeled unavailable with their ID) under sticky collapsible headers; active search expands matching groups, and expanded groups mount rows progressively in slices while counts and search read the full record. Writable cards keep visible **Archive** / **Revive** and **Delete** controls with in-flight disabling and target-scoped accessible labels, clamping long text behind a single **Read full text** modal reader whose close restores prior scroll position and trigger focus; read-only seats hide the add corner form and card action buttons and render full text directly without clamping.
- **Sparks**: the second header row hosts the **Open / All** switch only when closed history exists, remembering each scope's scroll position and focused card across switches; empty states separate zero recorded sparks from zero open sparks with closed entries remaining (offering a link into **All sparks**), and a no-match search offers a clear action. Multi-term search matches titles, notes, IDs, promoted targets, and state labels (`Escape` clears and keeps input focus; `ArrowDown`/`Enter` focuses the first matching card while ignoring IME composition), paired with clear, locate, and layout-density controls. Cards render in a responsive grid (two columns on wide fields, centered when a single card matches, single column on narrow containers) mounted progressively in slices. Writable open cards keep visible **Done** and **Drop** controls with in-flight disabling and target-scoped accessible labels, clamping long text behind a single **Read full text** modal reader whose close restores prior scroll position and trigger focus; read-only seats hide the add corner form and open-card action buttons and render full text directly without clamping. Promoted cards link to the board while their target exists in the record and degrade to static text marked **Target unavailable** (in both card and reader) when it does not.
- **Interactive writes & disk persistence**: Now's own writes (a drawer launch, one advance per press; a **Retry** press hanging off a broken main window, which clears the stranded claim and reopens that round), Spark Pool (park with duplicate-submit protection and draft retention on failure, mark done, set aside, **Open / All** toggle), Instructions (add with duplicate-submit protection and draft retention on failure, archive/revive, confirmed delete, **In force / All** toggle), Settings (project/line scopes, plugin toggles, threshold overrides, the machine default model pick, the map-style pick, starter-preset backfill), and the unassigned-cells consult action all persist to disk and survive reload.
- **Record edge states**: the uninitialized workspace fronts the welcome stage rather than a bare notice, and a legacy directory notice follows the active map style while guarding its migration action against repeat presses (hidden on read-only seats). When a disconnect or read failure occurs while a verified reading is already held for the same workspace, the panel retains it as an explicit read-only snapshot under a status bar with its static capture time and a **Reconnect** action while disabling write actions; switching workspaces drops the prior snapshot and error notice immediately. Without a snapshot, a disconnected record service and an unreadable `.superworker/` directory present distinct recovery screens (never masquerading as uninitialized) offering **Reconnect** or **Reload** respectively. An empty workspace with no nodes distinguishes a purely empty record from one retaining issues, instructions, or sparks (noting those remain in their tabs) and offers **Plan something new** on writable seats, while workspaces with no session or recognizable running window offer **View pipeline**.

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
