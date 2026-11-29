# tools/testbed — the isolated DSH testbed

One command boots a DSH instance that is fully isolated from this machine's real environment: its
own home, its own profile, synthetic workspaces and session logs, this repo's panel installed into
that profile. It never touches the main home, and everything it creates lives under `-Root`
(default `%LOCALAPPDATA%\dsh-superworker-testbed`), which a provision deletes wholesale.

```
pwsh -File tools/testbed/testbed.ps1 -Action up          # provision + install panel + start instance, left running to inspect
pwsh -File tools/testbed/testbed.ps1 -Action check       # run completion criteria 1-5; non-zero exit on failure
pwsh -File tools/testbed/testbed.ps1 -Action down        # stop only the PID this script recorded
pwsh -File tools/testbed/testbed.ps1 -Action fingerprint # manual full-content fingerprint of the main home (see below)
```

`check` is the release gate. It prints every reading per criterion and leaves
`<Root>\logs\check-report.txt` and `readings.json` behind. `-Plugin <path or .tgz>` swaps what gets
installed (default: this repo's checkout, linked in place).

## The DSH pin

The gate's test subject is **pinned**. With no `-DshCmd`, `up` and `check` run a controlled local
install — never whatever `dsh` happens to be on `PATH`, so a machine-wide DSH upgrade cannot
silently change what the gate verifies.

- **What**: `@deepseek-ai/dsh@0.2.2-rc.1` (the pin constant `$script:TestbedDshPin` in
  `testbed-lib.ps1`).
- **Where**: `%LOCALAPPDATA%\dsh-superworker-testbed-pin` — a sibling of the testbed root, because
  a provision deletes the root itself.
- **Why this version**: it is the exact build this repo's own toolchain develops against (every
  `@deepseek-ai/dsh-*` devDependency carries it) and the floor of `engines.dsh`'s compatibility
  range (`>=0.2.2-rc.1 <0.3.0-0` in `package.json`). The fixture's on-disk session format is
  authored and validated against this build.
- **Bootstrap** (once, needs the npm registry):

  ```
  npm install --prefix "%LOCALAPPDATA%\dsh-superworker-testbed-pin" "@deepseek-ai/dsh@0.2.2-rc.1"
  ```

  A missing pin is a hard error naming this command — there is no fallback to PATH.
- **How to upgrade the pin** (an explicit, reviewable action, never an accident):
  1. Install the candidate into a scratch prefix: `npm install --prefix <scratch> "@deepseek-ai/dsh@<candidate>"`.
  2. Run the gate against it: `testbed.ps1 -Action check -DshCmd <scratch>\node_modules\.bin\dsh.cmd`.
     The report names the drift (`fixture authored for pin X … this check ran <candidate> … drift=true`)
     — the five criteria decide whether the candidate is actually good.
  3. If green: re-install into the pin root with the new spec, bump `$script:TestbedDshPin` in
     `testbed-lib.ps1`, and commit both together. Provision stamps the new build into the fixture
     metadata from then on.

## What the gate costs on purpose (criterion 4)

Criterion 4 proves the check left no foreign change in the main home. The gate reads **metadata
only** (per-path length + mtime scans, no content reads): any real write moves length or mtime, so
leaks are caught without reading a multi-GB session store. The two observation windows that
attribute changes to live foreign writers are held open by an explicit dwell (6 s each, measured
width printed in the readings).

The **full content fingerprint** (content SHA256 over every byte) is a manual instrument, not part
of the gate — its cost scales with the main home's size (tens of seconds on a large home):

```
pwsh -File tools/testbed/testbed.ps1 -Action fingerprint                 # writes <Root>-evidence\mainhome-fingerprint.json
pwsh -File tools/testbed/testbed.ps1 -Action fingerprint -CompareWith <Root>-evidence\mainhome-fingerprint.json
```

Snapshots land in a `-evidence` sibling of `-Root` (a provision deletes `-Root` itself). Run it
before and after a suspect operation and diff the two files. Note the metadata gate's blind spot:
a same-length, same-mtime content rewrite is invisible to it — that is what the manual fingerprint
is for.

## Failure legibility (DSH contract drift)

Provision runs `dsh --version` on the resolved binary and stamps the identity into the fixture
metadata (`<Root>\logs\fixture.json`, `dsh` block: `cmd`, `version`, `pinSpec`, `pinVersion`,
`pinMatch`) and into `provision-summary.txt`. Whenever `check` fails — a failed criterion or an
abort — the report prints:

```
dsh comparison (…): fixture authored for pin @deepseek-ai/dsh@0.2.2-rc.1 | fixture generated with <version> (<cmd>) | this check ran <version> (<cmd>) | drift=<bool>
```

so a contract break (e.g. a newer DSH rejecting a fixture shape) reads as version drift instead of
an opaque `gateway/internal` error. Within one check run, provision and the instance share one
binary by construction; the drift signal is pin vs the build actually used (set by the default or
an explicit `-DshCmd`).

## Also here

- `inject-probe.ps1` — real-instance readings for the instruction-context judgements; same pin
  default for `-DshCmd`. See its header.
- The on-disk formats the fixture relies on are undocumented DSH internals — re-measure against a
  DSH upgrade before trusting them (design notes in `testbed-lib.ps1`'s header).
