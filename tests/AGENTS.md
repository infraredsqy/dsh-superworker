# tests/ — The unit suite: what a test may pin, and what is walked by hand

> This file is a signpost, capped at 15 lines: one line per entry — what this layer holds and when to read it, one idea per line. Per-case lists are the files' own business.

**Pin behaviour and identity, leave the panel's wording alone.** The copy, the layout and the readings that need a real record move too often to hold; those are on the hand pass in [../docs/publish.md](../docs/publish.md).

- `*.slow.test.mjs` — The slow tier: a file slow by nature carries this suffix and the fast lane holds it out, while a single real-clock or real-`git` case in a fast file writes `{ skip: !SLOW }` from `helpers/slow.mjs`; `npm test` is the fast lane, `SW_SLOW=1 npm test` the full one
- `client-*.test.mjs` — The browser half: the panel's own modules under Node, the built `lib/client.js` booted under a mounted shell, and the built standalone artifact judged in a bare jsdom window the way a foreign host meets it. Read when changing what a client module does
- `host-*.test.mjs` — The host half: record endpoints and writes, the session opener, the dispatch relay, the inbound local door, the plugin line and skills, the instruction injection and the preset notice, the watch stream, the weight table, and the one workspace root. Read when changing the host half
- `model-*.test.mjs` — The model layer: readings computed from the five records, one instant at a time
- `model-overview/` — One model suite kept as a directory of theme test files: the runner discovers each `*.test.mjs` under it on its own, and the suite's shared fixtures stay in a local `helpers.mjs` it does not pick up
- `helpers/` — The stand-ins the files share: real worktrees laid down by a git runner, the host context, agents and settings, the skill catalog, the built panel's boot
- `package-surface.test.mjs` — The package face publishing depends on: both halves, the engine product and the data in the artifact
- `engine-inline.slow.test.mjs` — The engine's way in: bundled as code, never as a package reference
