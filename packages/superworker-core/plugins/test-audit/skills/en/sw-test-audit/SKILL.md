---
name: sw-test-audit
description: "Language-agnostic test trimming and speedup audit: remove low-value tests, fix build and runner bottlenecks, use fast/slow lanes only as a fallback, and verify with measured timings."
disable-model-invocation: true
---

# sw-test-audit

> Plugin: `test-audit`. Goal: **drive both single-round verification time and ongoing maintenance cost down to a sensible minimum**, not stop the moment the clock scrapes under the threshold.
> Scope-neutral: works across languages and test frameworks. Inside a pipeline, the top-level conductor owns this skill directly and decides whether to delegate work by suite size (one layer only); handle small suites or `light` nodes directly, shard large suites in parallel. If a dispatched executor reads this file, stop and report back.
> Scope: user invocations default to the full suite (or the caller's note); pipeline nodes (`method:` in `spec.md`) stay strictly within the scope named in `spec.md`.

## Policy knobs

Read via `superworker`: `config get test_audit_delete`, `test_audit_split`, `test_seconds_limit`, `max_agents` (**always pass `--node <id>` when a node ID exists** so node-level policy is never bypassed; use `--cycle <id>` only without a node ID).

- `test_seconds_limit` is a **floor to pass, not a stopping line**—keep clearing obvious high-ROI waste down to a sensible minimum without expanding scope, stopping only when marginal gains turn tiny.
- For pipeline maintenance nodes, the target threshold comes from the generated `spec.md`; deletion and lane-splitting policies follow the current node's effective config.
- `test_audit_delete` **governs gray-area tests only** (`strict` deletes, `conservative` preserves and reports); it does not block deleting hard garbage, optimizing runtime, rewriting fixtures, or adding minimal testability seams.
- When `test_audit_split = on`, **creating new** fast/slow lanes is allowed only when the suite still exceeds the line after deletion and optimization; repos with pre-existing lanes may home tests that match their slow-lane criteria. When `off`, leave lane splitting alone. Lanes are a fallback, not a trash can.
- Do not add restrictions beyond the active knobs and the caller's instructions; execute autonomously without pausing for confirmation.

## Approach

1. **Profile before editing**: read build scripts, test runner config, shared helpers, and CI workflows directly. Run the default single-round verification command and see where wall-clock time goes—**pre-test** (compile/bundle/shell wrappers/serial steps), **runner** (stale config/contention/pool startup—compare contended vs isolated timings), **fixtures and waits** (per-test cold setup/subprocesses/blind `sleep`/heavy deep diffs/syncing ephemeral test writes), or **the tests themselves**.
2. **Hit the biggest bottlenecks first, then trim and speed up**:
   - Fix config drift, parallelize builds, tune concurrency, and lower isolation cost (reserve heavy isolation for files that mutate global state).
   - Hoist only read-only or reliably reset fixtures, keep isolation for global-state mutators, require a timeout cap on condition polling, merge redundant process launches, and inject explicit parameters (with unchanged defaults) to replace long waits.
   - **Classification premise**: judge by what regression the assertion catches, not surface syntax; only internal details that constrain no observable behavior or external contract count as hard garbage. Public protocols, error semantics, and side-effect multiplicity stay; when in doubt, keep.
   - **Hard garbage (delete unconditionally; no "covered elsewhere" gate)**: internal-only constant/enum literal locks, export/collection count locks, language default-init checks, assign-and-read-back roundtrips, standard container basic ops, result-less mock-call-count checks, bare fixed error-code checks with no contract value, semantic-free directory/doc hash locks, and hardcoded sibling-repo path checks.
   - **Gray area (governed by `test_audit_delete`)**: brittle UI/layout/large-copy snapshots, bloated near-identical parameter matrices on the same branch, and paths fully duplicated by integration tests (verify neighboring coverage before deduping). On mixed cases, trim only the garbage assertions; drop emptied files from build/collection configs.
   - **Keep**: explicit business-default contracts, public error semantics, side-effect multiplicity constraints, boundary clamp/concurrency guards, real persistence roundtrips, state-machine invariants, and pass-through I/O count probes guarding caching or N+1 regressions.
3. **Lane fallback (`test_audit_split = on` only)**: when the suite still exceeds the line after deletion and optimization (or pre-existing lanes hold tests matching their slow-lane criteria), split fast pure logic out of inherently heavy valuable tests (real browser/GUI, full bundles, real clock/network/durability), move the heavy half to the slow lane, update slow-lane entry points, and check whether CI/release actually runs the slow lane.
4. **Skeptical review and verification**: **after any edit**, run build and relevant tests (including the slow lane if present); never declare success or commit on failed verification. Whenever changes touch build/runner/concurrency, rewrite fixtures, add testability seams, delete large blocks, or move lanes, run a skeptical diff review beforehand (use an independent read-only subagent for large edits).

## Hard boundaries (check every item before finishing)

- **Never swallow failures or delete red to green**: when a build or any suite fails, the default command must exit non-zero; keep baseline failures as evidence and never delete, weaken, or skip failing tests to turn red into green.
- **Never leak fast-lane overrides**: fast-only switches (e.g. skipping `fsync`) default off and must be explicitly stripped on slow/full/release runs; avoid adding global env backdoors to production code by default.
- **Never silently lose coverage**: never blindly sum overlapping fast/full counts; spot-check renamed and split files to confirm cases still run and are not unexpectedly skipped; explicitly report when CI does not run the slow lane.
- **Never weaken invariants**: injected shorter timeouts/delays keep production defaults unchanged and preserve default-value contract checks; fixture optimizations never drop core assertions.
- **Measured numbers only**: every reported timing must come from a real run. If `conservative` + `split = off` or irreducible core tests keep the suite over `test_seconds_limit`, stop and report honestly (report `failed` in a pipeline node).

## Wrap up

Report concisely: before/after measured wall clock (and major bucket changes), system speedups, counts deleted/emptied/split/moved, whether CI covers the slow lane, and gray-area items preserved under `conservative`.

- **Standalone run**: commit only this pass's changes.
- **Pipeline node**: do not commit; hand back to `sw-conduct` to close out.
