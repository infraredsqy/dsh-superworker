# DSH Dispatch Chain (Conduct Pipeline)

> For session-facing procedures, see [`close-and-handoff.md`](close-and-handoff.md) (`advance` and close-out) and [`startup.md`](startup.md) (manual start-up). For failure recovery, see [`conduct-dispatch-troubleshooting.md`](conduct-dispatch-troubleshooting.md).

## 1. Ownership and Routing

- **Host-owned triggering**: Panel clicks, automatic relay (on turn end or session disposal), and external completion notices all feed the same host-side judge, which calls engine `advance` and opens sessions only when the plan says `dispatch` (never overriding `wait`).
- **Native vs. external routes**: On the default route, the host creates and tracks sessions in-process, attaches each session to its target workspace root (so it groups properly in the panel), and listens to its lifecycle events. When routing targets an external harness, the session opens out-of-process and reports completion back through a credentialed stop bridge (loopback callback plus low-frequency poll fallback) to the same judge.
- **Minimal static prompt**: Dispatch materializes a single invocation line (`/sw-conduct <node-id> [pipeline]`). Dynamic context and user instructions are injected per turn by the host—never baked into static prompts.

## 2. Engine and Disk Ordering

```
read started claim -> plugin dispatch gate -> write material (if prompt missing) -> open session -> write started
```

- **Read claim first**: If `started` already exists on disk, dispatch returns `already_open` without writing or launching.
- **Gate before material**: Plugin dispatch gates can block before any prompt is materialized or any session opens, leaving the `hold` claim intact.
- **Write claim last**: `started` is the sole record that a cell is in flight, so it is written **only after** session creation succeeds. If writing `started` fails after launch, the call errors with the session ID so operators do not double-dispatch.

## 3. Processes Without an Opener and Dry-Run

- **Zero-write refusal**: Processes without a session opener refuse `dispatch <cycle>` before touching disk (exit code `2`, zero bytes written) and point to panel dispatch or manual session start. `advance` pins nodes and records `spawn_error` without writing dispatch material or claims; `settle` only updates the ledger and never launches.
- **Dry-run (`DSH_CONDUCT_SPAWN_DRY_RUN`)**: Setting any truthy value (not `''`, `0`, `false`, or `False`) runs the full dispatch path with synthetic sessions and zero disk claims, leaving no cleanup before a real `dispatch`.
