# dsh-superworker

[![npm version](https://img.shields.io/npm/v/dsh-superworker)](https://www.npmjs.com/package/dsh-superworker)
![DSH](https://img.shields.io/badge/DSH-%3E%3D0.4.0--rc.1%20%3C0.5.0-blueviolet)
[![GitHub Stars](https://img.shields.io/github/stars/infraredsqy/dsh-superworker)](https://github.com/infraredsqy/dsh-superworker/stargazers)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

English | [中文](README.zh.md)

`dsh-superworker` is a [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web UI plugin that visualizes and manages `.superworker/` multi-step AI workflow pipelines directly in the DSH sidebar. It reads the active workspace's `.superworker/` record and writes panel updates back to the same source of truth.

![Superworker panel](docs/assets/panel-map.png)

## Features

- **Now**: Live view of active pipelines and steps, with **Full** and **Brief** display modes.
- **Pipeline (Map / Detail)**: Interactive dependency graph with pan, zoom, and lens filtering, drawn in a **Glow** (default) or **Plain** style; and a complete detail list. As you zoom, the map reads in three tiers — far outlines, mid titles, near full cards — marks the platform each step is planned for or ran on (your own platform is never named), and numbers the lines with a legend when several share the page. The header's pipeline picker scopes both drawings to one line whenever the record holds pipelines.
- **Wins**: A chronological archive of delivered pipelines.
- **Instructions, Issues & Sparks**: Manage project-wide and per-pipeline instructions, track open issues, and park or promote ideas in the spark pool.
- **Settings**: Configure project defaults, per-pipeline policies, and optional inspection plugins (`review`, `file-split`, `test-audit`) directly in the panel; a step's own configuration opens from its card in the near map.
- **Built-in Skills**: Bundles `/sw-route` and `/sw-conduct` to initialize `.superworker/`, break goals into executable steps, and drive progress.

## Compatibility & Status

`dsh-superworker` is in early developer preview. The `.superworker/` record format is still evolving alongside real-world pipeline usage.

- **Requires DSH**: `>=0.4.0-rc.1 <0.5.0` (`engines.dsh`)

See [docs/publish.md](docs/publish.md) for compatibility policy and release details.

## Installation

**Prerequisites**: DeepSeek Harness (`dsh`) installed with a target profile.

Install from npm (recommended):

```sh
dsh plugin --profile <name> add dsh-superworker
```

Or install offline from a `.tgz` in [GitHub Releases](https://github.com/infraredsqy/dsh-superworker/releases):

```sh
dsh plugin --profile <name> add ./dsh-superworker-<version>.tgz
```

> The package ships prebuilt with no install-time build steps. You can safely ignore `missing peer` warnings from `pnpm`, as DSH provides those peer dependencies at runtime. For installing from Git, see [docs/publish.md](docs/publish.md).

Verify or remove an installation:

```sh
dsh --profile <name> --dump-config                  # check for `# == dsh-superworker`
dsh plugin --profile <name> remove dsh-superworker   # uninstall
```

## Quick Start

1. Open your workspace in DSH and select **Superworker** in the sidebar (click `?` in the header anytime to reopen the Quick Start guide).
2. Run `/sw-route <your goal>` — or click **Initialize the workshop** / open `/sw-route` from the launch drawer on the right edge of **Now** — to initialize `.superworker/` and break your goal into planned steps.
3. Run `/sw-conduct` — or click **Start it** on **Now** / **Start** in the launch drawer — to drive steps forward and review results while tracking progress in the panel.

### Handing a step to Codex

Start one Codex Desktop instance through its shared server entry with a Superworker plugin that advertises automatic turn start. Use the same workspace in both hosts. Select `codex` for the pipeline or step; inbound Codex doors default `requireExplicitModel` to `true` (configurable), matching DSH and Antigravity. Preflight checks the door and live catalog without creating a chat.

Codex starts each assigned step automatically using its existing permissions and records the session note on the shared ledger. Each host handles its own completion, settlement, and advance. On a failed or lost `/open` receipt, DSH throws cleanly and records a normal relay fault without pausing the cycle.

## Development

```sh
pnpm install --frozen-lockfile
npm test                  # build products and run both unit test suites
SW_SLOW=1 npm test        # full tier: also the real-git, real-clock, full-panel and real-bundler cases
node tools/css-check.mjs  # check stylesheet scoping and token rules
npm pack                  # build distributable tarball
```

- Contribution workflow & commit rules: [CONTRIBUTING.md](CONTRIBUTING.md)
- Repository map: [AGENTS.md](AGENTS.md)
- UI & CSS guidelines: [docs/design-principles.md](docs/design-principles.md)
- Publishing & testbed verification: [docs/publish.md](docs/publish.md)

## Security & Contact

- **Security vulnerabilities**: Please report privately via [GitHub Security Advisories](https://github.com/infraredsqy/dsh-superworker/security/advisories/new) (see [SECURITY.md](SECURITY.md)).
- **Bugs & feature requests**: Open an [issue](https://github.com/infraredsqy/dsh-superworker/issues).
- **Support & commercial inquiries**: [infraredsaw@gmail.com](mailto:infraredsaw@gmail.com)

## License

[MIT](LICENSE)
