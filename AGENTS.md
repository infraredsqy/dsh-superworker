# dsh-superworker — the `.superworker/` pipeline record as a work panel in the DSH Web UI

> This file is a signpost, capped at 15 lines: one line per entry — what this layer holds and when to read it, one idea per line. File lists, function lists and readings belong in the code.

**Read [docs/design-principles.md](docs/design-principles.md) before changing the UI** — that is this repo's law.
**Docs stay high-level**: record design intent, boundaries, and non-obvious trade-offs — never mirror code, symbols, or field lists. At a length/line cap, abstract or prune; never cram clauses onto one line to game it.

- `src/` — Host half, model layer and browser half (see `src/AGENTS.md`). Read when changing data fetching, the session opener, or the UI
- `tests/` — Unit tests; `npm test` runs both suites' fast lanes, `SW_SLOW=1 npm test` adds the slow tier (see `tests/AGENTS.md`)
- `tools/` — Build artifacts, the style check and an isolated testbed (see `tools/AGENTS.md`)
- `design/` — Unshipped design blueprints and platform research, gitignored (local only). Read before planning work whose design is not ground truth yet
- `docs/` — This repo's law and publishing practice (see `docs/AGENTS.md`). Read before changing the UI or shipping a version
- `packages/superworker-core/` — The engine package: the records, the word table, the plugins and their skills (see `packages/superworker-core/AGENTS.md`)
- `.superworker/` — This checkout's own pipeline record (gitignored, local to the machine); read when a change has to follow the record's shape
- `package.json`, `tsconfig*.json`, `tsdown.config.ts`, `cordis.patch.yml` — Build entries, standalone export, engine inlining, and profile mount line. Read when changing build, publishing surface, or panel wiring
