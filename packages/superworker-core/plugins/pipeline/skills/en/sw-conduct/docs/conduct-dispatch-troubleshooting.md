# DSH Dispatch Troubleshooting (Flight Manual)

> On-demand recovery guide for [`conduct-dsh-dispatch.md`](conduct-dsh-dispatch.md).

- **Launch refused** (`no-session-service`, `prompt-missing`, `open-failed`): No `started` claim is written. The panel displays the error `detail` to the user; automatic relay logs a warning without throwing onto the event bus.
- **Session opened, claim write failed**: A prompt exists on disk without `started`, so re-dispatching will launch a duplicate session. Record the claim or reset cleanly before retrying.
- **Session died, claim remains**: `plan` will not re-dispatch while `started` exists. Recover manually with `cycle retry <cycle> <node> --drop` (clears the claim and stale ticket), then `hold <node> --cycle <cycle>`, then `dispatch <cycle>`.
- **No external completion callback**: External sessions never emit on the host event bus. The external route keeps only open / health / models, returns once the session is created and sends no completion callback; this host does not advance an external line automatically, and waiting and continuation are decided by the normal plan/judge path (the host judges only sessions it opened itself). When stalled, use the plan prompt to recover by hand.
- **No external automatic recovery**: This host receives no external termination reason and has no ERROR retry or model fallback; waiting and continuation are decided only by the normal plan/judge path.
- **External transport & approval preflight**: Dispatch prefers the Sidecar control plane and falls back to the hub when unavailable—except on authentication failures, which refuse directly. When `approval-required` triggers, preflight warns or refuses per host policy; switch to an unattended or warn-only policy to proceed.
- **Parallel cycles hitting `index.lock`**: Transient git contention from another active cycle in the same working tree. Wait a few seconds and retry 2–3 times; if it persists, stop and hand off to the user—never delete a lock file owned by a live process.
- **Triage order**: Missing from the panel → verify workspace attachment; button rejected → read `detail`; rejected for no opener → expected in non-opener processes, not a configuration error.
