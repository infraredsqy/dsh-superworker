# Cross-harness contract fixture

The shared, platform-neutral contract for the `.superworker/` disk records and the public word
list. It exists so that several harnesses — this repo's plugin, `antigravity-superworker`, and the
platform-agnostic Python `sw` command-line tool — can each read and write the same record tree
without the shapes or the vocabulary drifting apart.

Everything in this folder is a **read-only contract sample**: consume it (copy, read, validate
against it), never treat it as writable state. This folder is self-contained — it references
nothing outside itself — so an external repository can vendor it as it is.

## What is here

| Path | Meaning |
|---|---|
| `schemas/node-record.schema.json` | One node record: the value under `ideas.json` → `nodes.<id>` |
| `schemas/cycle-record.schema.json` | One work line: an entry of the `cycles` list in `state.json` |
| `schemas/issue-record.schema.json` | One issue record: the value under `issues/issues.json` → `issues.<id>` |
| `schemas/issue-ledger.schema.json` | The whole `issues/issues.json` document |
| `schemas/handoff-record.schema.json` | One handoff ticket: the whole file `signals/<cycle>/<node>.json` |
| `schemas/session-note.schema.json` | One session file: the whole file `meta/sessions/<node>.json` |
| `schemas/sidecar-discovery.schema.json` | The Antigravity sidecar's machine-local discovery file: process pid, loopback port, bearer token, protocol version |
| `schemas/sidecar-session.schema.json` | One sidecar-tracked session: the shape the session endpoints hand back and the registry persists |
| `schemas/control-plane-request.schema.json` | The closed request-body key set of the control plane's POST endpoints |
| `schemas/control-plane-response.schema.json` | The response envelope every control-plane endpoint shares |
| `schemas/door.schema.json` | One unified host-door file under `<home>/.superworker/doors/<host>-<pid>.json`: host name, loopback address, pid, port, bearer token, protocol version |
| `schemas/models-response.schema.json` | The answer of a host door's `GET /models`: `defaultModel { id, label }`, `models [{ id, label, group? }]`, `complete` |
| `schemas/door-refusal.schema.json` | One refusal answer of a host door, including the `model_required` policy refusal of `POST /open` |
| `records/*.json` | One synthetic sample per schema, valid against it |
| `words.json` | The public word list: the program name, the verbs, the groups' verbs, the words about the process itself, and the help words |
| `check.mjs` | A zero-dependency validator for these schemas (`node check.mjs` validates every schema/sample pair; `node check.mjs <schema> <value>` one pair; `validate(schema, value)` returns `[]` when valid) |

## The record tree these schemas describe

```
<project>/.superworker/
  state.json                 { "cycles": [ cycle-record, ... ] }
  ideas.json                 { "nodes": { "<id>": node-record } }
  issues/issues.json         issue-ledger (one issue per table key, the id repeated in the record)
  signals/<cycle>/<node>.json  handoff-record (one whole file per ticket)
  meta/sessions/<node>.json    session-note (one whole file per node)
  config.json                project-layer settings (not covered here)
  nodes/<node>/              node directory: spec.md, run doc, temp/ (not covered here)
```

A node record's id is its key in the `nodes` table, not a field of the record; a cycle record
carries its id as a field inside the `cycles` list. Optional keys land only when their condition
holds (for example `weight` is written only for `light`, `completed_at` only once completed); by
default no optional key is written.

## Vocabulary notes

- Statuses: node `todo | shelved | completed`; line-step and handoff `completed | failed |
  stopped` (a handoff ticket never carries another word); issue `open → acknowledged → resolving →
  resolved`, or `rejected`.
- Severities `P0 P1 P2 P3` (P0 the heaviest); decisions `autofix | external | unknown`; sources
  `scan | manual | conduct`.
- Timestamps: the **seconds** shape `2026-01-01T00:00:00Z` (lines, handoff tickets, session files)
  and the **microsecond** shape `2026-01-01T00:00:00.000000Z` (node records, issue records). Both
  are UTC with a literal `Z`. Nullable moments use `null`, never a made-up timestamp.
- Session-note entries carry the `host` word of the implementation that opened the session
  (today's engine writes `dsh`). A reader treats any other spelled word as legacy data, never an
  error; writers write their own host.
- A cycle's `policies` object is the one place plugin-declared knobs may add their own keys.

## The Antigravity sidecar control plane

The sidecar is a Node process that serves a small control plane over HTTP. The contract below is
what another harness (or any local tool) programs against; the shapes above pin its JSON.

- **Binding**: the server binds the loopback only (`127.0.0.1`) on a random free port, and every
  request must carry `Authorization: Bearer <token>` with the token of this process. A missing,
  malformed, or wrong token is refused with 401 before any route runs.
- **Discovery file**: at startup, after the port is known, the sidecar writes one machine-local
  `sidecar-discovery.json` (atomic write: temporary file in the same directory, then rename) with
  its pid, port, host, token, protocol version and start moment; at exit the file is removed. The
  file lives in the plugin's data directory by default; a caller may point it elsewhere by
  configuration. A startup that finds a discovery file whose pid is still alive refuses to run
  rather than racing the live process.
- **Endpoints**:

  | Method | Path | Reads | Answers |
  |---|---|---|---|
  | GET | `/health` | — | `pid`, `uptimeMs`, `sessions` |
  | POST | `/projects/register` | `path` | `project` |
  | POST | `/sessions/create` | `project` (must be registered), `prompt`, `model` | `session` |
  | POST | `/sessions/wake` | `sessionId`, `prompt` | `session` |
  | GET | `/sessions/status?sessionId=…` | query `sessionId` | `session` |
  | POST | `/sessions/stop` | `sessionId` | `session` |
  | POST | `/shutdown` | — | — |
  | POST | `/dsh/sessions/create` | `path` (must be registered), `prompt`, `model` | `session` |
  | POST | `/dsh/sessions/wake` | `sessionId`, `prompt` | `session` |
  | GET | `/dsh/sessions/status?sessionId=…` | query `sessionId` | `session` |
  | POST | `/dsh/sessions/stop` | `sessionId` | `session` |
  | GET | `/dsh/usage?sessionId=…` | query `sessionId` | `usage` |

  Before a session is created, the sidecar checks the project's record tree through the engine's
  own record-dir contract; a project without a readable record directory is refused with
  `project_records_unreadable` instead of opening a session on an unknown workspace.
- **Envelope**: every answer (success or failure) shares the `control-plane-response` envelope.
  HTTP 200 means the request was protocol-valid; the envelope's `ok` mirrors the outcome, and an
  executor-level failure answers 200 with `ok: false` and an `error` word. Protocol-level problems
  use the status codes: 400 invalid JSON or body, 401 unauthorized, 404 unknown route, session or
  project, 405 wrong method, 413 oversized body.

- **The reverse dispatch face (`/dsh/…`)**: the same control plane also carries the sidecar's own
  DSH adapter (the AG → DSH road), so the dispatching direction can run both ways against one
  bearer token and one envelope. The create opens a DSH session on a registered project — the
  same registration and record-tree gates as the executor sessions — with the workspace root as
  the DSH session's `cwd`; the model, when named, must be a full `provider/model` route. The
  road's own failures answer 200 with a mapped word instead of an executor's: `dsh_offline` (the
  DSH web interface did not answer), `dsh_unauthorized` (the deployment refused the sidecar),
  `dsh_invalid_response` (an answer that is not the envelope), `dsh_refused` (the road refused
  the verb). DSH sessions are not the executor registry's: the reverse face speaks only for
  sessions its own process minted, and an unknown session is `404 session_not_found`. On the DSH
  side the wire is the web carrier's unary RPC (`POST /api/<namespace>/<method>`, the
  `client-request` / `server-response` envelope): `open` rides `session/create` +
  `session/selectModel` (when a route is named) + `session/prompt` (queue mode), `wake` and
  `stop` ride `session/prompt` and `session/cancel`, `status` rides `session/state`
  (`session/not-found` is the one gone), and `usage` walks `session/events` pages, where
  `beforeSeq` is the exclusive upper offset of an older page, summing each
  `assistant/message`'s token counts.

## Host doors and model discovery

The unified local host-door directory is `<home>/.superworker/doors/` (the engine's `globalDoorsDir`;
`SW_DOORS_DIR` overrides it, then the home the engine was handed, then `SUPERWORKER_HOME_DIR`, then
the user's home). Every host writes one file named `<host>-<pid>.json` when its loopback door is
listening and removes it when it closes.
`host` names the harness (`dsh` today, or any later host), `address` pins the loopback listener, and
`pid / port / token` are what a reader knocks with. During the transition readers still scan the
older DSH door directory and Antigravity sidecar files; the DSH host writes its old door file beside
the unified one.

Every door answers `GET /health` with a self-description (`ok`, `host`, `pid`, `port`, `modelFormat`,
`modelExample`, `defaultModel`, `capabilities`, `requireExplicitModel`); the reader tolerates a
field a host does not state. A host that offers live model discovery advertises
`capabilities: ["models"]` and answers `GET /models` with
`defaultModel { id, label }`, `models [{ id, label, group? }]` and `complete` (false when any
provider failed or the listing timed out; a provider that answers an empty list is not a failure).
The `hosts --models <host>` query targets one host only; when that host does not implement `/models`
the reader degrades to the `/health` default model and format hint.

`requireExplicitModel` is the receiving host's own switch, on by default. When it is on, an external
`POST /open` whose body carries no non-empty `model` is refused with the `model_required` code from
`schemas/door-refusal.schema.json` (HTTP 200, `ok: false`); nothing is minted and no fallback to the
host's default model happens. The host's local dispatch path is not affected.

## Byte rules of a record

Two-space indent, UTF-8, LF line endings on every platform, no trailing newline. The `ideas.json`
and `issues.json` documents write their keys deeply sorted; `state.json` keeps construction order.
These byte habits are informational here — the schemas lock the shapes, this repo's suite locks the
bytes its own writer produces.

## Validating

```sh
node check.mjs                                     # every schema/sample pair under schemas/ and records/
node check.mjs schemas/node-record.schema.json records/node-record.json
```

The validator understands a small JSON-Schema subset (`type`, `enum`, `const`, `properties`,
`required`, `additionalProperties`, `items`, `pattern`, `minimum`, `minLength`, `minItems`); every
schema in `schemas/` stays inside that subset, so any standard JSON-Schema validator can also read
them. Keep new schema work inside the same subset.
