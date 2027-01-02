# src/ — Host half, model layer, and browser half: records read in, readings computed, panel drawn

> This file is a signpost, capped at 15 lines: one line per entry — what this layer holds and when to read it, one idea per line. File lists, function lists and readings belong in the code.

- `host/` — Host half: plugin entry, record endpoints, session opener, dispatch relay, harness adapters, local host door, host discovery probe, skill provider, and watch stream. Read when changing data fetching, session opening, or host-side routing
- `model/` — Model layer: pure functions deriving readings, line history, and per-cell verdicts from the records (no data fetching or DOM). Read when changing how metrics or cell states are computed
- `client/` — Browser half entry points (`index`, `mount`, `standalone`) and its `locales/` and `styles/` build inputs. Read when changing panel wiring, exports, word tables, or stylesheets
- `client/views/` — Panel views and view-local state: overview, board (map and detail), wins, pool, spark, notes, config, settings, tour, and the shell's pipeline picker and pane-tools slot. Read when changing what a view draws or its interaction
- `client/seams/` — Browser-half seams: data port, preferences, locale, session events, session bridge, plugin update, session status, workspaces, view memory, and mount context helpers. Read when changing host or storage integration
- `client/shared/` — Cross-view primitives: widgets, marks, words, formatting, navigation helpers and the pane-tool registry, store skeleton, style tags, preset state, config-row logic, token weights. Read when changing shared drawing or phrasing
