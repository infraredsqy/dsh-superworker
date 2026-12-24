# Cross-Host and Multi-Model Routing (On-Demand)

> Trigger: read only when routing nodes or a cycle to a **host other than the current host**, or configuring explicit cross-host / multi-model routes. Skip for default single-host execution.

## Probing and Binding Configuration

1. Run `hosts` first to probe online local hosts and their `modelFormat`.
2. Once a target host is chosen, run `hosts --models <host>` on demand to fetch that host's live model list (**never fan out `--models` to all hosts, and never guess model IDs**).
3. Bind them via `config set host <host> --node <id>` and `config set model <model> --host <host> --node <id>` (or `--cycle`).

## Host-Keyed Merging and Gate Rules

- `model` is a map keyed by host: a line that runs on two hosts states two entries, and each entry belongs to that host alone—never write a string into a host's key that the host does not resolve.
- **Host-by-host merging**: a narrow layer that states one host leaves every other host on the wider layer's entry, so writing one host's line never wipes the default a project set for another. Only a host no layer mentions opens on that host's own default (model and default effort together).
- **Model and effort travel bound**: a cell may carry a thinking effort beside its model (`config set model <model> --host <host> --effort <effort>`); a narrow layer restating the model without an effort *is* "the new model at its own default effort" — an older cell's effort never crosses a model change.
- **Explicit-model gate**: receiving hosts require an explicit model by default; a cross-host open without a model is refused with `model_required`. Write every host's model into the map unless the user has explicitly disabled that gate.
- `config get model --host <host>` reads the merged route a host will actually open on (a cell bound to an effort prints as its bound-entry JSON).

## Explicit Approval Gate for Off-Host Execution

- Include a "node / cycle → target host → model name & ID" allocation table in the confirmation prompt, and remind the user that platform quotas and billing are independent (call out high-cost models explicitly).
- **Any node or cycle routed to a host other than the current host requires the user's explicit approval before writing configuration or creating nodes**; never dispatch off-host without explicit consent.
