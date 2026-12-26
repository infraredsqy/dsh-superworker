# tools/ — Build artifacts, the style check, and an isolated DSH testbed

> This file is a signpost, capped at 15 lines: one line per entry — what this layer holds and when to read it, one idea per line. Knobs belong in each script's own header.

- `css-check.mjs` — Style-layer self-check: colors only through aliases, the panel's own token layer in `client/styles/tokens.css` the one literal exception and held to both themes, every mark on its floor *and* ahead of the mark it has to lead, a printed name never cut to fit its column; exit 0 with zero violations. Run it after changing styles
- `lib/` — The tools' shared plumbing: the sheet manifest and shared-control assembly every sheet reader joins through, the rule walk and the layer ruler both artifact builds run, the cascade and contrast arithmetic the checker and the unit suite both read, the headless-Chrome key and plumbing behind the capture scripts. Read when changing what tools and tests must agree on
- `build-client.mjs` — Build entry for the browser half: joins the sheets in cascade order, checks that no selector escaped its layer, then bundles `lib/client.js`
- `build-standalone-ui.mjs` — Build entry for the standalone export: the same sheets joined in the same cascade order under the same layer ruler, then bundles `src/client/standalone.ts` with React inside to `lib/standalone-ui/superworker-ui.js`, stylesheet beside it — a host that is not DSH consumes both
- `test-all.mjs` — The one command that builds and runs both suites: the engine build gates the engine suite, the plugin half builds beside it and gates the plugin suites; fast lane by default, slow tier under `SW_SLOW=1`, raw output kept in `.tmp/test-all/`
- `testbed/` — A DSH testbed isolated from the main environment: its own home, profile and synthetic workspaces, driven as `up` / `check` / `down`; `inject-probe.ps1` stages the injection and reads the runtime-context snapshots. Read when hand-reproducing what the panel reads
- `cdp-shot.mjs` — One screenshot of any page through headless Chrome over bare CDP; local-GUI auth is automatic, `--dismiss-boot` for DSH pages. Run it instead of hand-rolling a capture script
- `cdp-rec.mjs` — Screencast or fixed-cadence recorder to one mp4 with wall-clock-honest timing; `--raw-frames` for pages screencast sees as still. The `lib/cdp*.mjs` headers hold the traps
- `dev-restart.ps1` — Detached stop → reinstall → relaunch cycle for the local DSH web instance. Read its SAFETY header first: it must never run inside a live session
- `wsl-check.ps1` — Release precheck: re-extracts HEAD into a WSL2-owned checkout and runs `npm test` (the fast tier) there, so posix-only failures surface before a release tag burns the version
- `rehearsal/` covers the five-node panel tour. `cross-harness/` prepares and verifies the EXP2 and EXP3 peer handoffs in fresh scratch repositories. See each kit’s README for the live run.
