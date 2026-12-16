# src/ — Host half, model layer, and browser half: records read in, readings computed, panel drawn

> This file is a signpost, capped at 15 lines: one line per entry — what this layer holds and when to read it, one idea per line. File lists, function lists and readings belong in the code.

- `host/` — Host half: plugin entry, record endpoints, session opener, dispatch relay, harness adapters, external stop bridge, local host door, host discovery probe, skill provider, and watch stream. Read when changing data fetching, session opening, or host-side routing
- `model/` — Model layer: pure functions deriving readings, line history, and per-cell verdicts from the records (no data fetching or DOM). Read when changing how metrics or cell states are computed
- `client/` — Browser half: panel UI, settings, locale layer, overview windows, data seam, and standalone export. Read when changing UI views, localization, or host-panel integration
