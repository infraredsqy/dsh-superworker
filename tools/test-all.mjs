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
// The build is split in two so each suite starts as soon as the build it stands on has settled. The
// engine suite reads one artifact of the engine build (`dist/merge-ledger.mjs`) and imports the rest
// of the engine from `src/`, so `pnpm --filter superworker-core build` gates it alone: it starts the
// moment that build lands. The plugin half's build (`types` -> `bundle` -> `bundle:client` ->
// `bundle:standalone-ui` — the same steps `build:products` walks after the engine build, the name
// `tests/package-surface.test.mjs` holds in place for publishing) runs BESIDE the engine suite
// and gates the plugin suite's start.
// The suites run to completion together as sibling processes. That is safe because the suites are
// independent — each makes its own mkdtemp fixtures, each writes only its own raw-output file under
// `.tmp/test-all/`, and nothing one suite writes does another read — and the rest-build writes only
// `lib/`, which the engine suite never reads. Because the spans overlap, each suite line's seconds
// is that suite's own duration, while the total line's seconds is the wall clock of the whole run —
// builds included — and says so; summed spans would overstate what a caller waited.
//
// It prints one start line per suite, one summary line per suite as it finishes — test files, cases
// and the seconds it took — plus one total line: files and cases summed across the suites, and the
// wall seconds of the parallel phase. A failing suite's raw output is kept in
// `.tmp/test-all/<suite>.log` (gitignored; the path is printed) and its tail is echoed here; one
// suite failing never stops the others, and the run exits 0 only when every launched suite did.
//
// Run this file alone and it builds everything it needs first — no prior build is required.
import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const engineDir = join(root, 'packages', 'superworker-core')
const logDir = join(root, '.tmp', 'test-all')
const coreLog = join(logDir, 'build-core.log')
const restLog = join(logDir, 'build-rest.log')

// The package-manager names: on Windows their entries are `.cmd` shims node will not spawn directly,
// so a fallback child carrying one goes through the shell with a whole command line.
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'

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
function runChild(command, args, cwd, logPath, shell = false, extraEnv = {}) {
  return new Promise((resolve) => {
    const fd = openSync(logPath, 'w')
    const started = process.hrtime.bigint()
    const env = { ...process.env }
    for (const [key, value] of Object.entries(extraEnv)) {
      if (value === undefined) delete env[key]
      else env[key] = value
    }
    const child = spawn(command, args, {
      cwd,
      stdio: ['ignore', fd, fd],
      windowsHide: true,
      shell,
      env,
    })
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
/** Fast lane skips per-write NTFS fsync in test fixtures; slow tier clears it so real durability runs even if inherited. */
const suiteEnv = slowTier ? { SW_SKIP_FSYNC: undefined } : { SW_SKIP_FSYNC: '1' }
/** Split cores evenly across the overlapped engine and plugin runners so neither starves the other. */
const halfCores = Math.max(2, Math.floor(availableParallelism() / 2))

const tscBin = join(root, 'node_modules', 'typescript', 'bin', 'tsc')
const tsdownBin = join(root, 'node_modules', 'tsdown', 'dist', 'run.mjs')

/**
 * Run the plugin build steps directly under node, overlapping the three independent bundle targets
 * after types. Mirrors the post-engine steps of `build:products` in `package.json`.
 */
async function buildRestPhase() {
  const started = process.hrtime.bigint()
  const genLog = join(logDir, 'build-rest-gen.log')
  const tscLog = join(logDir, 'build-rest-tsc.log')
  const pruneLog = join(logDir, 'build-rest-prune.log')
  const hostLog = join(logDir, 'build-rest-host.log')
  const clientLog = join(logDir, 'build-rest-client.log')
  const standaloneLog = join(logDir, 'build-rest-standalone.log')
  const written = []
  const step = (cmd, args, log) => {
    written.push(log)
    return runChild(cmd, args, root, log)
  }
  const finish = (code) => {
    const parts = written
      .filter((p) => existsSync(p))
      .map((p) => readFileSync(p, 'utf8'))
      .filter((t) => t.trim().length > 0)
    writeFileSync(restLog, parts.join('\n'))
    return { code, seconds: Number(process.hrtime.bigint() - started) / 1e9 }
  }
  const gen = await step(process.execPath, ['tools/gen-instruction-scope-types.mjs'], genLog)
  if (gen.code !== 0) return finish(gen.code)
  const tsc = await step(process.execPath, [tscBin, '-b', 'tsconfig.host.json'], tscLog)
  if (tsc.code !== 0) return finish(tsc.code)
  const prune = await step(process.execPath, ['tools/prune-type-only-emits.mjs'], pruneLog)
  if (prune.code !== 0) return finish(prune.code)
  const bundles = await Promise.all([
    step(process.execPath, [tsdownBin], hostLog),
    step(process.execPath, ['tools/build-client.mjs'], clientLog),
    step(process.execPath, ['tools/build-standalone-ui.mjs'], standaloneLog),
  ])
  const failed = bundles.find((b) => b.code !== 0)
  return finish(failed === undefined ? 0 : failed.code)
}

const total = { files: 0, cases: 0 }
const failures = []

/** Report one suite's readings, in the shape every suite summary line shares. */
function report(label, detail, readings) {
  const cells = [`${String(readings.files).padStart(4)} files`, `${String(readings.cases).padStart(4)} cases`, `${readings.seconds.toFixed(2).padStart(6)}s`]
  console.log(`${label.padEnd(13)} ${detail.padEnd(42)} ${cells.join('  ')}`)
  total.files += readings.files
  total.cases += readings.cases
}

/** One start line per launched lane: what is starting, and where its raw output lands. */
function announce(label, detail, logPath) {
  console.log(`${'start'.padEnd(13)} ${label.padEnd(13)} ${detail.padEnd(42)} → ${relative(root, logPath)}`)
}

/**
 * One finished build phase, in the shared shape: a build names no files or cases, only its seconds.
 * A red build lands in `failures` under its own label, so the tail echo prints its log — the phase
 * that failed names its own step.
 */
function reportBuild(label, detail, logPath, child) {
  const cells = ['---- files', '---- cases', `${child.seconds.toFixed(2).padStart(6)}s`]
  console.log(`${label.padEnd(13)} ${detail.padEnd(42)} ${cells.join('  ')}`)
  if (child.code !== 0) failures.push([label, logPath])
}

/**
 * One lane held back because the build it stands on went red: nothing ran, so the lane reports green
 * and the reason is written where its output would have landed — the build's own red line above
 * carries the failure, and the tail echo prints this reason beside it.
 */
function holdNotStarted(label, logPath, reason) {
  writeFileSync(logPath, `${reason}\n`)
  console.log(`${'held out'.padEnd(13)} ${label.padEnd(13)} ${reason}`)
  return 0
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

// Every lane announces itself first, then the pipeline starts: the engine build first — the spawn
// every other lane chains from — and each suite the moment the build it stands on has settled. The
// run's clock starts with that first spawn and stops when the last lane settles.
announce('build core', 'superworker-core build', coreLog)
announce('build rest', 'types && parallel(bundle, client, standalone)', restLog)
announce('plugin suite', 'node --test (fast tests/*.test.mjs)', pluginLog)
if (slowTier) announce('plugin slow', 'node --test (slow tests/*.slow.test.mjs)', slowLog)
else {
  console.log(
    `${'held out'.padEnd(13)} ${`${slowPluginFiles.length} slow test file(s): tests/*${SLOW_SUFFIX}`.padEnd(42)} SW_SLOW=1 npm test runs them`,
  )
}
announce('engine suite', 'vitest run (superworker-core)', engineLog)
const phaseStart = process.hrtime.bigint()

// The engine's product: the one artifact the engine suite reads from disk (`dist/merge-ledger.mjs`)
// and the half the host will import. A red engine build holds everything back — the lanes it gates
// report green only because nothing of them ran, and this line's red is what the verdict carries.
const coreTsdownBin = join(engineDir, 'node_modules', 'tsdown', 'dist', 'run.mjs')
const coreVitestBin = join(engineDir, 'node_modules', 'vitest', 'vitest.mjs')

const coreFinished = (
  existsSync(coreTsdownBin)
    ? runChild(process.execPath, [coreTsdownBin], engineDir, coreLog)
    : runChild(`${pnpm} --filter superworker-core build`, [], root, coreLog, true)
).then((child) => {
  reportBuild('build core', 'superworker-core build', coreLog, child)
  return child.code
})

// The plugin half's build, beside the engine suite: the same steps `build:products` walks after the
// engine build, as one child so a failing step's own message lands in the log the tail echoes.
const restFinished = coreFinished.then((coreCode) =>
  coreCode === 0
    ? buildRestPhase().then((child) => {
        reportBuild('build rest', 'types && parallel(bundle, client, standalone)', restLog, child)
        return child.code
      })
    : (() => {
        holdNotStarted('build rest', restLog, 'the engine build went red: the plugin half builds nothing')
        return coreCode
      })(),
)

const pluginFinished = restFinished.then((restCode) => {
  if (restCode !== 0) {
    return holdNotStarted('plugin suite', pluginLog, 'the plugin half build went red: the plugin suite does not start')
  }
  return pluginFiles.length === 0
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
        ['--test', `--test-concurrency=${halfCores}`, '--test-reporter=tap', ...pluginFiles],
        root,
        pluginLog,
        false,
        suiteEnv,
      ).then((child) =>
        finishSuite('plugin suite', 'node --test (fast tests/*.test.mjs)', pluginLog, child, () => ({
          files: pluginFiles.length,
          cases: summaryNumber(readFileSync(pluginLog, 'utf8'), 'tests') ?? 0,
        })),
      )
})

// The plugin suite's slow tier: its own child, its own report line, its readings folded into the
// total. Held out of the fast lane its line up above says so — the debt is named, not hidden.
const slowFinished = !slowTier
  ? Promise.resolve(0)
  : restFinished.then((restCode) => {
      if (restCode !== 0) {
        return holdNotStarted('plugin slow', slowLog, 'the plugin half build went red: the slow tier does not start')
      }
      return slowPluginFiles.length === 0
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
            ['--test', `--test-concurrency=${halfCores}`, '--test-reporter=tap', ...slowPluginFiles],
            root,
            slowLog,
            false,
            suiteEnv,
          ).then((child) =>
            finishSuite('plugin slow', 'node --test (slow tests/*.slow.test.mjs)', slowLog, child, () => ({
              files: slowPluginFiles.length,
              cases: summaryNumber(readFileSync(slowLog, 'utf8'), 'tests') ?? 0,
            })),
          )
    })

let engineFinished
if (engineScript.reason !== undefined) {
  // A suite that cannot start at all is a failure of its own kind: the reason is its raw output and
  // it reports red right away, while the suites that did launch keep running to their own ends.
  writeFileSync(engineLog, `${engineScript.reason}\n`)
  engineFinished = Promise.resolve(
    finishSuite('engine suite', 'pnpm --filter superworker-core test', engineLog, { code: 1, seconds: 0 }, () => ({ files: 0, cases: 0 })),
  )
} else {
  const directVitest = engineScript.script.trim() === 'vitest run' && existsSync(coreVitestBin)
  const engineCommand = [
    pnpm,
    '--filter', 'superworker-core', 'test',
    // Two reporters: `default` for the failure detail, `json` for the counts; `.json=` scopes the
    // output file to the JSON one alone, so the default reporter keeps printing to stdout.
    '--reporter=default', '--reporter=json', `--outputFile.json=${engineJsonArg}`,
  ].join(' ')
  engineFinished = coreFinished.then((coreCode) =>
    coreCode === 0
      ? (directVitest
          ? runChild(
              process.execPath,
              [coreVitestBin, 'run', '--reporter=default', '--reporter=json', `--outputFile.json=${engineJsonArg}`],
              engineDir,
              engineLog,
              false,
              suiteEnv,
            )
          : runChild(engineCommand, [], root, engineLog, true, suiteEnv)
        ).then((child) =>
          finishSuite('engine suite', 'vitest run (superworker-core)', engineLog, child, () => {
            const json = existsSync(engineJson) ? JSON.parse(readFileSync(engineJson, 'utf8')) : undefined
            return {
              files: Array.isArray(json?.testResults) ? json.testResults.length : 0,
              cases: typeof json?.numTotalTests === 'number' ? json.numTotalTests : 0,
            }
          }),
        )
      : holdNotStarted('engine suite', engineLog, 'the engine build went red: the engine suite does not start'),
  )
}

// The lanes overlap and start at different moments — the engine suite beside the rest-build, the
// plugin suites behind it — and each prints its own line as it settles. Wait for every one of them —
// a red one must not cut the others short — and only then close the run: the total's seconds is the
// whole pipeline's wall clock, from the first build spawn to the last settle, not a sum of spans.
const codes = await Promise.all([coreFinished, restFinished, pluginFinished, slowFinished, engineFinished])
const wallSeconds = Number(process.hrtime.bigint() - phaseStart) / 1e9

console.log(
  `${'both suites'.padEnd(13)} ${'build and suites, overlapped'.padEnd(42)} ${String(total.files).padStart(4)} files  ${String(total.cases).padStart(4)} cases  (wall ${wallSeconds.toFixed(2)}s)`,
)

for (const [label, logPath] of failures) {
  console.error(`\n----- ${label} failed; raw output kept in ${logPath} -----\n${tailOf(logPath)}`)
}
process.exitCode = codes.every((code) => code === 0) && failures.length === 0 ? 0 : 1
