// The one command that runs both suites in this repo.
//
//   node tools/test-all.mjs
//
// Two suites live here, and this entry runs both — each in its own process on its own runner:
//
// - the plugin's own suite: node's test runner over the files under `tests/`, the host half, the
//   model layer and the built browser half;
// - the engine's suite: the in-repo engine package's own `test` script, run through pnpm from the
//   workspace root, with its own test runner, its own dev dependencies and its own start-up shape.
//
// Each suite has a slow tier, and both tiers follow the one convention: a slow thing is real clock
// time or a real child process. This file holds out the files that carry the `.slow.test.mjs` suffix
// and passes node's runner an explicit list of the rest; single slow cases inside fast files gate
// themselves on `SW_SLOW` through `tests/helpers/slow.mjs`, exactly as the engine's own
// `tests/helpers/slow.ts` already does. So `npm test` is the fast lane and `SW_SLOW=1 npm test` is
// the full one — the same switch on both halves.
//
// The applicable suites run in PARALLEL: once the build has happened (in `npm test` the products
// build first — the one place that chain is written; this file does not restate it), the plugin fast
// lane, the plugin slow tier when `SW_SLOW=1`, and the engine suite launch side by side as sibling
// processes and run to completion together. That is safe because the suites are independent: each
// makes its own mkdtemp fixtures, each writes only its own raw-output file under `.tmp/test-all/`,
// and nothing one suite writes does another read. Because the spans overlap, each suite line's
// seconds is that suite's own duration, while the total line's seconds is the wall clock of the
// whole parallel phase and says so — summed spans would overstate what a caller waited.
//
// It prints one start line per suite, one summary line per suite as it finishes — test files, cases
// and the seconds it took — plus one total line: files and cases summed across the suites, and the
// wall seconds of the parallel phase. A failing suite's raw output is kept in
// `.tmp/test-all/<suite>.log` (gitignored; the path is printed) and its tail is echoed here; one
// suite failing never stops the others, and the run exits 0 only when every launched suite did.
//
// Run this file alone without a prior build and the packaging case in `tests/` skips itself with
// the reason.
import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const engineDir = join(root, 'packages', 'superworker-core')
const logDir = join(root, '.tmp', 'test-all')

mkdirSync(logDir, { recursive: true })

/** Every `*.test.mjs` under a directory — the set node's runner picks up for the plugin suite. */
function testFilesUnder(dir) {
  if (!existsSync(dir)) return []
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...testFilesUnder(full))
    else if (entry.name.endsWith('.test.mjs')) out.push(full)
  }
  return out
}

/**
 * One child suite: stdout and stderr both land in `logPath` (no pipes are held), and the promise
 * settles with the exit code and the wall seconds. A child that cannot even start is a failure of
 * its own kind — the message goes into the log so the tail printed below carries it.
 *
 * With `shell`, `command` is a whole command line and `args` stays empty: that form is for runners
 * reached by name rather than by path (pnpm is a program on PATH, and on Windows its entry is a
 * `.cmd` shim node will not spawn directly). Nothing is passed separately there, so nothing has to
 * be escaped.
 */
function runChild(command, args, cwd, logPath, shell = false) {
  return new Promise((resolve) => {
    const fd = openSync(logPath, 'w')
    const started = process.hrtime.bigint()
    const child = spawn(command, args, { cwd, stdio: ['ignore', fd, fd], windowsHide: true, shell })
    let spawnError
    child.on('error', (error) => {
      spawnError = error
      writeFileSync(fd, `\n${command} could not start: ${error.message}\n`)
    })
    child.on('close', (code) => {
      closeSync(fd)
      const seconds = Number(process.hrtime.bigint() - started) / 1e9
      resolve({ code: spawnError === undefined ? code : 1, seconds })
    })
  })
}

/**
 * How the engine package's suite starts, read off that package's own manifest: the `test` script it
 * declares, which is the same entry `pnpm --filter superworker-core test` runs. Building a vitest argv here
 * instead would put a second copy of the start-up in this file — a different runner, a config flag
 * or a worker count changes in the package and this file would go on running the old shape.
 *
 * Two refusals are read off the manifest and the disk rather than guessed from a failed spawn: a
 * package that declares no `test` script, and one whose `vitest` devDependency is not installed.
 */
function engineTestScript() {
  const manifestPath = join(engineDir, 'package.json')
  if (!existsSync(manifestPath)) return { reason: `packages/superworker-core/package.json is missing: ${manifestPath}` }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const script = manifest.scripts?.test
  if (typeof script !== 'string' || script.trim().length === 0) {
    return { reason: 'packages/superworker-core/package.json declares no test script: nothing to run' }
  }
  const declared = typeof manifest.devDependencies?.vitest === 'string'
  const installed = existsSync(join(engineDir, 'node_modules', 'vitest'))
  if (!declared || !installed) {
    return {
      reason: `packages/superworker-core's vitest is devDependency declared=${String(declared)} installed=${String(installed)}: run pnpm install first.`,
    }
  }
  return { script }
}

/** One number out of the runner's summary, whichever of the two spellings it printed. */
function summaryNumber(log, name) {
  const match =
    new RegExp(`^# ${name}\\s+(\\d+)`, 'mu').exec(log) ??
    new RegExp(`^\u2139 ${name}\\s+(\\d+)`, 'mu').exec(log)
  return match === null ? undefined : Number(match[1])
}

function tailOf(path, lines = 160) {
  const text = readFileSync(path, 'utf8').split(/\r?\n/u)
  return text.slice(Math.max(0, text.length - lines)).join('\n')
}

/** The suffix that marks a whole file as slow tier: held out of the fast lane, run only with `SW_SLOW=1`. */
const SLOW_SUFFIX = '.slow.test.mjs'

/** Whether this run is the full tier: the same switch the engine package's own suite reads. */
const slowTier = process.env.SW_SLOW === '1'

const total = { files: 0, cases: 0 }
const failures = []

/** Report one suite's readings, in the shape every suite summary line shares. */
function report(label, detail, readings) {
  const cells = [`${String(readings.files).padStart(4)} files`, `${String(readings.cases).padStart(4)} cases`, `${readings.seconds.toFixed(2).padStart(6)}s`]
  console.log(`${label.padEnd(13)} ${detail.padEnd(42)} ${cells.join('  ')}`)
  total.files += readings.files
  total.cases += readings.cases
}

/** One start line per launched suite: what is starting, and where its raw output lands. */
function announce(label, detail, logPath) {
  console.log(`${'start'.padEnd(13)} ${label.padEnd(13)} ${detail.padEnd(42)} → ${relative(root, logPath)}`)
}

/**
 * One finished suite: its readings come off its own raw output (a read failure there drops the line
 * to zeros without touching the verdict), its summary line prints in the shared shape, and a
 * non-zero child lands in `failures`. Returns the exit code; `child` is anything carrying
 * `{ code, seconds }`, so a suite that could not even start reports through the same door.
 */
function finishSuite(label, detail, logPath, child, readingsOf) {
  let readings
  try {
    readings = readingsOf()
  } catch (error) {
    readings = { files: 0, cases: 0 }
    console.error(`${label}: reading its results failed: ${error.message}`)
  }
  report(label, detail, { ...readings, seconds: child.seconds })
  if (child.code !== 0) failures.push([label, logPath])
  return child.code
}

/**
 * One lane whose explicit file list came up empty: the child is skipped, green, and one line here
 * says so. The list exists because node's runner falls back to directory discovery from the working
 * directory when it is given no positional files — and that discovery is exactly what this lane must
 * not do (the fast lane would fold the `.slow` files back in). An empty list is therefore not an
 * empty run: spawning the child would silently invert the tier. The reason is written where the
 * run's output would have landed, and the suite reports zero files green.
 */
function skipEmptyLane(label, detail, logPath, reason) {
  writeFileSync(logPath, `${reason}\n`)
  console.log(`${'skip'.padEnd(13)} ${label.padEnd(13)} ${reason}`)
  return finishSuite(label, detail, logPath, { code: 0, seconds: 0 }, () => ({ files: 0, cases: 0 }))
}

// The plugin suite's fast lane: node's own runner over the files `tests/` holds for this tier, TAP on
// stdout so the summary lines are readable whether or not the console is a terminal. The files are
// passed by name rather than as a directory, because the directory form would pick up the
// `.slow.test.mjs` files this lane exists to leave out.
const pluginLog = join(logDir, 'plugin.log')
const pluginTierFiles = testFilesUnder(join(root, 'tests'))
const pluginFiles = pluginTierFiles.filter((file) => !file.endsWith(SLOW_SUFFIX))
const slowPluginFiles = pluginTierFiles.filter((file) => file.endsWith(SLOW_SUFFIX))
const slowLog = join(logDir, 'plugin-slow.log')

// The engine suite: the package's own `test` script, run through pnpm from the workspace root so
// its config and its node_modules answer. The JSON reporter writes the case counts beside the run,
// and the default reporter writes the human-readable one — the failing case and its reason — into
// the log echoed below, so a red engine suite names what broke here rather than only in the JSON
// file. The JSON reporter resolves its output path against the package's own working directory
// (pnpm runs a package's script from that package's directory), so the path is handed over relative
// to `packages/superworker-core`.
const engineLog = join(logDir, 'engine.log')
const engineJson = join(logDir, 'engine.json')
const engineJsonArg = relative(engineDir, engineJson).split(sep).join('/')
const engineScript = engineTestScript()

// Every applicable suite announces itself first, then all of them start side by side; the phase's
// clock starts with the first spawn and stops when the last suite settles.
announce('plugin suite', 'node --test (fast tests/*.test.mjs)', pluginLog)
if (slowTier) announce('plugin slow', 'node --test (slow tests/*.slow.test.mjs)', slowLog)
else {
  console.log(
    `${'held out'.padEnd(13)} ${`${slowPluginFiles.length} slow test file(s): tests/*${SLOW_SUFFIX}`.padEnd(42)} SW_SLOW=1 npm test runs them`,
  )
}
announce('engine suite', 'pnpm --filter superworker-core test', engineLog)
const phaseStart = process.hrtime.bigint()

const pluginFinished =
  pluginFiles.length === 0
    ? Promise.resolve(
        skipEmptyLane(
          'plugin suite',
          'node --test (fast tests/*.test.mjs)',
          pluginLog,
          `tests/ holds no fast test file: an empty list skips the child, because node --test with no positional files would rediscover tests from the directory — the ${SLOW_SUFFIX} files included`,
        ),
      )
    : runChild(
        process.execPath,
        ['--test', '--test-reporter=tap', ...pluginFiles],
        root,
        pluginLog,
      ).then((child) =>
        finishSuite('plugin suite', 'node --test (fast tests/*.test.mjs)', pluginLog, child, () => ({
          files: pluginFiles.length,
          cases: summaryNumber(readFileSync(pluginLog, 'utf8'), 'tests') ?? 0,
        })),
      )

// The plugin suite's slow tier: its own child, its own report line, its readings folded into the
// total. Held out of the fast lane its line up above says so — the debt is named, not hidden.
const slowFinished = !slowTier
  ? Promise.resolve(0)
  : slowPluginFiles.length === 0
    ? Promise.resolve(
        skipEmptyLane(
          'plugin slow',
          'node --test (slow tests/*.slow.test.mjs)',
          slowLog,
          `tests/ holds no slow test file: an empty list skips the child, because node --test with no positional files would rediscover tests from the directory — the fast files included`,
        ),
      )
    : runChild(
        process.execPath,
        ['--test', '--test-reporter=tap', ...slowPluginFiles],
        root,
        slowLog,
      ).then((child) =>
        finishSuite('plugin slow', 'node --test (slow tests/*.slow.test.mjs)', slowLog, child, () => ({
          files: slowPluginFiles.length,
          cases: summaryNumber(readFileSync(slowLog, 'utf8'), 'tests') ?? 0,
        })),
      )

let engineFinished
if (engineScript.reason !== undefined) {
  // A suite that cannot start at all is a failure of its own kind: the reason is its raw output and
  // it reports red right away, while the suites that did launch keep running to their own ends.
  writeFileSync(engineLog, `${engineScript.reason}\n`)
  engineFinished = Promise.resolve(
    finishSuite('engine suite', 'pnpm --filter superworker-core test', engineLog, { code: 1, seconds: 0 }, () => ({ files: 0, cases: 0 })),
  )
} else {
  const engineCommand = [
    process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
    '--filter', 'superworker-core', 'test',
    // Two reporters: `default` for the failure detail, `json` for the counts; `.json=` scopes the
    // output file to the JSON one alone, so the default reporter keeps printing to stdout.
    '--reporter=default', '--reporter=json', `--outputFile.json=${engineJsonArg}`,
  ].join(' ')
  engineFinished = runChild(engineCommand, [], root, engineLog, true).then((child) =>
    finishSuite('engine suite', 'pnpm --filter superworker-core test', engineLog, child, () => {
      const json = existsSync(engineJson) ? JSON.parse(readFileSync(engineJson, 'utf8')) : undefined
      return {
        files: Array.isArray(json?.testResults) ? json.testResults.length : 0,
        cases: typeof json?.numTotalTests === 'number' ? json.numTotalTests : 0,
      }
    }),
  )
}

// All the launched suites are in flight at once, each printing its own line as it finishes. Wait for
// every one of them — a red one must not cut the others short — and only then close the phase: the
// total's seconds is this whole span, the wall clock a caller actually waited, not a sum of the
// overlapping per-suite spans.
const codes = await Promise.all([pluginFinished, slowFinished, engineFinished])
const wallSeconds = Number(process.hrtime.bigint() - phaseStart) / 1e9

console.log(
  `${'both suites'.padEnd(13)} ${'all lanes in parallel'.padEnd(42)} ${String(total.files).padStart(4)} files  ${String(total.cases).padStart(4)} cases  (wall ${wallSeconds.toFixed(2)}s, parallel)`,
)

for (const [label, logPath] of failures) {
  console.error(`\n----- ${label} failed; raw output kept in ${logPath} -----\n${tailOf(logPath)}`)
}
process.exitCode = codes.every((code) => code === 0) ? 0 : 1
