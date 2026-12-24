import { join } from 'node:path';
import { cycleHoldingIds, cycleNodesOf, readStateLedger } from './cycles';
import { isDirectoryThere, isFileThere, isJsonObject, isOccupied } from './fs-helpers';
import type { GitResult, GitRunner } from './git';
import {
  CHECKOUT_PROBE_ARGS,
  LAYOUT_FILE_NAMES,
  configKeyArgs,
  configValueOf,
  driverRunsHere,
  isCheckoutAnswer,
  readAbsoluteForm,
  saysTracked,
  trackedDirArgs,
} from './initledger';
import {
  hasLegacyRecord,
  isRecognizableLegacyRecord,
  legacyRecordDir,
  migrationPreconditions,
  migrationRefusalSentence,
} from './legacy';
import type { DagNamespace } from './ledger';
import { readJsonFile } from './jsonio';
import { globalConfigPath, nodeConfigPath, RECORD_DIR_NAME, recordPaths, type RecordPaths } from './paths';
import { ownsKey, readGraphSnapshot, readNodeTable } from './graph';
import { starterPresetStanding } from './presets';

/**
 * The check-up's record and git face: whether `init`'s layout is all there, whether the graph holds
 * (no cycles, no dangling references), whether the nodes a line holds are still on the graph, and
 * whether the merge driver's two keys are in this project's git config.
 *
 * This face is not part of pushing a line along, and it does not belong to the plugin platform
 * either: it reads the records and git's own config, and every cell is a reading handed back as a
 * `DoctorCheck`. The conductor only assembles the whole report and keeps the plugin face and the
 * timing gates; the criteria here are this module's own.
 */

export interface DoctorCheck {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface DoctorReport {
  ok: boolean;
  checks: DoctorCheck[];
}

/**
 * The three-cell check-up of the record face: the records are complete, no reference dangles, nothing cycles.
 *
 * A project with no `.superworker/` does not count as red — a new project has not set up a record directory yet, and
 * this cell only says it should run `init` once. While the record directory is there, one missing file of
 * `init`'s layout is named (the names come from the one layout table, `LAYOUT_FILE_NAMES`, so the doctor
 * and `init` cannot disagree about what the layout is); the graph goes through the criteria of
 * `ledger.dag.validate` (cycles, dangling dependencies); and the nodes a line holds must still be on the
 * graph, with unrecognised ones named.
 */
export async function recordChecks(
  paths: RecordPaths,
  dag: DagNamespace,
): Promise<DoctorCheck[]> {
  const gaps: string[] = [];
  const initialized = isDirectoryThere(paths.recordDir);
  if (initialized) {
    for (const name of LAYOUT_FILE_NAMES) {
      if (!isFileThere(join(paths.recordDir, name))) gaps.push(`${RECORD_DIR_NAME}/${name} is missing`);
    }
  }

  const graph = await dag.validate();
  const snapshot = await readGraphSnapshot(paths);
  const cycles = (await readStateLedger(paths)).cycles;
  const dangling: string[] = [];
  for (const cycle of cycles) {
    // The claim is read off the one shape-tolerant reader (`cycleHoldingIds`), so a bare id string on an older
    // disc is checked against the graph like any other claim instead of passing for an empty hand.
    for (const id of cycleHoldingIds(cycle)) {
      if (!ownsKey(snapshot.nodes, id)) {
        dangling.push(`cycle "${cycle.id}" holds ${id}, which is not on the graph`);
      }
    }
    for (const id of cycleNodesOf(cycle)) {
      if (!ownsKey(snapshot.nodes, id)) {
        dangling.push(`cycle "${cycle.id}" colors ${id}, which is not on the graph`);
      }
    }
  }

  return [
    {
      name: 'records',
      ok: gaps.length === 0,
      detail: !initialized
        ? `there is no ${RECORD_DIR_NAME} here yet (a new project runs ledger.init)`
        : gaps.length === 0
          ? `the layout (${LAYOUT_FILE_NAMES.join(', ')}) is all in place`
          : gaps.join('\n'),
    },
    {
      name: 'graph',
      ok: graph.ok,
      detail: graph.ok
        ? `${graph.total} node(s), no cycles and no dangling references`
        : graph.problems.map((problem) => problem.text).join('\n'),
    },
    {
      name: 'cycles',
      ok: dangling.length === 0,
      detail: dangling.length === 0
        ? cycles.length === 0
          ? 'no cycles yet'
          : `${cycles.length} cycle(s), every held node is on the graph`
        : dangling.join('\n'),
    },
  ];
}

/**
 * The bound on one git question the check-up asks (milliseconds).
 *
 * Reading one key of git's own config takes a few milliseconds, so the bound is never reached in
 * ordinary work: it is not a budget for a slow git, it guards against a git that never answers at all,
 * which would otherwise hold the whole check-up open. The merge-driver cell asks at most a few
 * questions, and the first question left unanswered ends the cell (red) instead of waiting again, so
 * the whole cell lands within one bound however many the git would have swallowed.
 */
export const DOCTOR_GIT_TIMEOUT_MS = 10_000;

/**
 * One question put to git with a bound on the wait: the answer, or `null` when nothing came back in time.
 *
 * The bound cancels nothing — a git is left to run to its own end, this call merely stops waiting on it,
 * which is the whole point: the check-up must be able to come back even when a git does not. The
 * milliseconds really waited are handed back so the red cell can say how long it was.
 */
function boundedGitAnswer(
  git: GitRunner,
  root: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<{ readonly result: GitResult | null; readonly waitedMs: number }> {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ result: null, waitedMs: Date.now() - startedAt });
    }, timeoutMs);
    git.run(root, args).then(
      (result) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        resolve({ result, waitedMs: Date.now() - startedAt });
      },
      (error) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        reject(error);
      },
    );
  });
}

/**
 * The red cell of a git question that stayed unanswered within the bound: which question it was and how
 * long was waited, why that reds this cell, and what to do about it. A registration that was never read
 * is not certified as there — certifying it would tell a person to keep a line nothing has confirmed.
 */
function unansweredCell(args: readonly string[], waitedMs: number, timeoutMs: number): DoctorCheck {
  return {
    name: 'merge-driver',
    ok: false,
    detail:
      `git did not answer within ${timeoutMs} ms (waited ${waitedMs} ms) for \`git ${args.join(' ')}\`: ` +
      'the registration of the merge driver cannot be read here, and a registration that was never read ' +
      'is not certified as there, so this cell is red -- two branches that both changed a record may ' +
      'still come back as a plain git conflict; find out what git is waiting on in this project and run ' +
      'ledger.register',
  };
}

/**
 * The merge-driver cell of the check-up: git's `merge.superworker.driver` is registered, and the
 * registration is one this machine can actually answer.
 *
 * - not a git checkout, or no git handed in: **not red** — a project outside git has nowhere to
 *   register a driver, and a reading that cannot be taken is never read as zero.
 * - one of the questions put to git unanswered within `timeoutMs`: **red** — the registration is not
 *   certified on a reading that never came back, and the cell names the question and the wait.
 * - `merge.superworker.driver` absent: **red**, the same tier as an incomplete layout — merges of records
 *   come back as plain git conflicts until it is registered. The driver is the key git runs.
 * - `merge.superworker.driver` there but `merge.superworker.name` absent: **not red** — `merge.superworker.name` is only the
 *   label git shows for the driver, so a merge is driven all the same; the detail still says the
 *   pair `ledger.register` writes is incomplete.
 * - registered in the absolute form (the quoted node path plus the quoted built entry), and both
 *   those paths are files here: **not red**, but said out loud — the two paths it names are here,
 *   and a moved checkout or another machine breaks them, so it should be re-registered then.
 * - registered in that absolute form but pointing at paths that are not here (a moved checkout):
 *   **red**, and the sentence names the paths that are gone.
 * - registered as anything else — that is, a string this tree no longer writes at all, including the
 *   command forms an older release wrote: **red**, with the value named and the re-register advice,
 *   because nothing answers it and a merge of records still comes back as a plain git conflict.
 */
export async function mergeDriverCheck(
  root: string,
  git: GitRunner | undefined,
  timeoutMs: number,
): Promise<DoctorCheck> {
  if (git === undefined) {
    return {
      name: 'merge-driver',
      ok: true,
      detail: 'not asked: no git was handed in, so where the driver is registered cannot be read',
    };
  }
  try {
    // The three questions and the reading of their answers come from the one git-facts table
    // (`initledger`): this cell only wraps each of them in its own bound.
    const checkout = await boundedGitAnswer(git, root, CHECKOUT_PROBE_ARGS, timeoutMs);
    if (checkout.result === null) {
      return unansweredCell(CHECKOUT_PROBE_ARGS, checkout.waitedMs, timeoutMs);
    }
    if (!isCheckoutAnswer(checkout.result)) {
      return {
        name: 'merge-driver',
        ok: true,
        detail: 'not a git checkout: there is nowhere to register a merge driver, so nothing is missing',
      };
    }
    const nameArgs = configKeyArgs('merge.superworker.name');
    const nameRead = await boundedGitAnswer(git, root, nameArgs, timeoutMs);
    if (nameRead.result === null) return unansweredCell(nameArgs, nameRead.waitedMs, timeoutMs);
    const driverArgs = configKeyArgs('merge.superworker.driver');
    const driverRead = await boundedGitAnswer(git, root, driverArgs, timeoutMs);
    if (driverRead.result === null) return unansweredCell(driverArgs, driverRead.waitedMs, timeoutMs);
    const name = configValueOf(nameRead.result);
    const driver = configValueOf(driverRead.result);
    // git runs the driver and shows the name; a driver without its label still drives merges, so
    // only the driver key missing is the red state — the label's absence is said, not redded.
    if (driver === null) {
      const missing = name === null ? 'merge.superworker.driver and merge.superworker.name' : 'merge.superworker.driver';
      return {
        name: 'merge-driver',
        ok: false,
        detail:
          `the merge driver is not registered (${missing} missing): two branches that ` +
          'both changed a record come back as a plain git conflict -- run ledger.register',
      };
    }
    const incompletePair =
      name === null
        ? '. The pair ledger.register writes is incomplete: merge.superworker.name (the label git shows for ' +
          'the driver, not what drives a merge) is not set -- run ledger.register to write the pair'
        : '';
    // The shape alone is not the answer: a string written on another machine, or before this checkout
    // moved, names paths that are not here, and git falls back to a plain text merge in silence.
    if (driverRunsHere(driver)) return {
      name: 'merge-driver',
      ok: true,
      detail:
        `registered in the absolute form (${driver}): both quoted paths are here, but a moved ` +
        `checkout or another machine breaks that, and then a merge of records comes back as a plain ` +
        `git conflict -- re-register with ledger.register after a move${incompletePair}`,
    };
    const absolute = readAbsoluteForm(driver);
    if (absolute.shaped) {
      return {
        name: 'merge-driver',
        ok: false,
        detail:
          `registered as ${driver}: the absolute form points at ${absolute.missing.join(' and ')}, ` +
          `which ${absolute.missing.length === 1 ? 'is' : 'are'} not on this machine any more (a ` +
          'moved checkout leaves its paths behind), so nothing answers a merge of records -- ' +
          're-register it with ledger.register',
      };
    }
    return {
      name: 'merge-driver',
      ok: false,
      detail:
        `registered as ${driver}: that is not the absolute form this package writes (the quoted node ` +
        'path, the quoted built entry, then git\'s arguments), so nothing answers it and a merge of ' +
        'records comes back as a plain git conflict -- re-register it with ledger.register',
    };
  } catch {
    return {
      name: 'merge-driver',
      ok: true,
      detail: 'not asked: git answered nothing this time, so the registration is not judged',
    };
  }
}

/**
 * The cells about which directory holds this workspace's records, and whether a move is possible.
 *
 * A workspace that has not been
 * moved forward is not broken — its records are all there — but this plugin reads one directory only,
 * so the panel is blank and the agent's words answer about records that are not the ones on disk. The
 * cell says which of the two situations the workspace is in and what moves it forward.
 *
 * A move is a judgement, not a button, and the doctor is not the place that makes it: the refusals
 * come from the same reading `migrate` uses (`migrationPreconditions`), so the two words cannot
 * disagree about whether this workspace can be moved. A directory under the older name that this
 * pipeline never laid down is not ours to judge and gets no cell at all — the reading treats it as
 * absent everywhere.
 *
 * The second cell is red: a record directory tracked by the project's own git is a state `init`
 * refuses and no word can undo, because taking it back out of history is a person's decision.
 */
export async function migrationChecks(
  root: string,
  git: GitRunner | undefined,
  timeoutMs: number,
): Promise<DoctorCheck[]> {
  const cells: DoctorCheck[] = [];
  if (hasLegacyRecord(root) && isRecognizableLegacyRecord(root)) {
    const reading = await migrationPreconditions(root, git);
    if (!reading.ready) {
      // The refusal's fact is the one sentence table `legacy.ts` keeps beside the refusal type — the
      // same sentences a refused migration throws — and this cell folds in only its own closing
      // clause (a check-up says whom to ask; it never attempted the move, so it says nothing moved).
      cells.push({
        name: 'record-directory',
        ok: true,
        detail:
          `${migrationRefusalSentence(reading.refusal, {
            oldDir: legacyRecordDir(root),
            newDir: join(root, RECORD_DIR_NAME),
          })} — consult an agent`,
      });
    } else {
      cells.push({
        name: 'record-directory',
        ok: true,
        detail:
          `the records are still under the older directory name, and this plugin reads ` +
          `${RECORD_DIR_NAME}/ only: run \`migrate 0.1.0\` to move them forward`,
      });
    }
  }
  if (git !== undefined && isOccupied(join(root, RECORD_DIR_NAME))) {
    // The same argv and answer reading `init` refuses on (`initledger`): the doctor's tracked cell and
    // init's gate ask git one question, worded once.
    const tracked = await boundedGitAnswer(git, root, trackedDirArgs(RECORD_DIR_NAME), timeoutMs);
    if (tracked.result !== null && saysTracked(tracked.result)) {
      cells.push({
        name: 'record-tracked',
        ok: false,
        detail:
          `this project's git tracks ${RECORD_DIR_NAME}/: the records belong to the machine that ` +
          'runs the pipeline and must not be in the repository -- consult an agent, since taking ' +
          'them back out of history is not this plugin\'s call',
      });
    }
  }
  return cells;
}

/**
 * The migration hint a line record carries when it still names the retired per-line kit kind. The
 * sentence is fixed (the one wording every reader of this state hands over); the cell is a hint, not
 * a red — an old record is read fine (unknown keys are skipped), it just says something the engine no
 * longer writes back.
 */
export const LEGACY_CYCLE_KIND_HINT =
  'Legacy cycle field "kind" detected; cycle.kind has been retired — manage code-engineering plugins via the "code" knob.';

/**
 * The migration hint for a project config that states no explicit `code` setting. Fixed sentence,
 * and again a hint: the chain answers from the factory cells until the project states its own.
 */
export const MISSING_CODE_HINT =
  'Project config has no explicit "code" setting; set "code" (on/off) or apply a starter preset to decouple from global defaults.';

/** The options of the starter-preset cells: where the machine layer's home is (tests shut it into a temporary directory). */
export interface PresetChecksOptions {
  readonly homeDir?: string;
}

/**
 * The two starter-preset migration cells, each present only when the state it names is here:
 *
 * - `cycle-kind` — a line record in `state.json` still carries a `kind` key (a field the engine
 *   retired). The record is read fine, so the cell is green and its detail is the fixed hint.
 * - `config-code` — the project config states no explicit `code` setting. Same shape: green, fixed
 *   hint, and the host's one-click apply is what moves it forward. A config this standing cannot
 *   take — a file that is there but reads no document — earns no such hint: "no explicit code" is
 *   then a guess over bytes nobody read, and the hint's advice names writes that cannot land while
 *   the file stays unparsable. The settings verbs are what name that state, not this cell.
 *
 * Both cells stay out of the report until the record directory is there at all: a project that never
 * ran `init` has no project config to speak of, and the `records` cell is the one that says to run
 * it. A `state.json` this reading cannot take is no cell here either — the cells that own those
 * files name them.
 */
export async function presetChecks(
  root: string,
  options: PresetChecksOptions = {},
): Promise<DoctorCheck[]> {
  const cells: DoctorCheck[] = [];
  const paths = recordPaths(root);
  if (!isDirectoryThere(paths.recordDir)) return cells;
  try {
    const ledger = await readStateLedger(paths);
    const legacyKind = ledger.cycles.some((record) =>
      Object.hasOwn(record as unknown as Record<string, unknown>, 'kind'),
    );
    if (legacyKind) {
      cells.push({ name: 'cycle-kind', ok: true, detail: LEGACY_CYCLE_KIND_HINT });
    }
  } catch {
    // A state.json this cell cannot read is the graph and cycles cells' business; a hint never adds a throw.
  }
  const standing = await starterPresetStanding(root, { homeDir: options.homeDir });
  // The hint's applicability is the standing's own reading (`hintApplies`): the same judgement the
  // word face makes, asked in one place so the state cannot present two faces.
  if (standing.hintApplies) {
    cells.push({ name: 'config-code', ok: true, detail: MISSING_CODE_HINT });
  }
  return cells;
}

/** The hint a settings layer carries while its route is still stored in the one-word shape. */
export const LEGACY_MODEL_STRING_HINT =
  'A model route is stored as one bare word, from before routes were keyed by host. It is still read — as ' +
  'the route of the host reading it, and of no other — so this project keeps working. Rewrite it once with ' +
  '`config set model <route> --host <host>` (adding --cycle / --node / --global for that layer) to say whose word it is.';

/** The hint a route stored under a host that will never read it earns. */
export const MODEL_HOST_MISMATCH_HINT =
  'A model route is stored under a host key this cell does not open on. Nothing fails — the host that really ' +
  'runs the work finds no route and opens on its own default — but the entry is doing no work. State it under ' +
  'the host that runs that work.';

/** One `model` cell found on disk, with the layer it sits in. */
interface ModelCell {
  /** Where it is, in record terms: the file, or the line's slot in `state.json`. */
  readonly where: string;
  /** For a line's slot: which line, so its cells' hosts can be matched against the map's keys. */
  readonly cycle: string | null;
  /** The machine layer spans multiple projects and hosts, so it is exempt from project-level host mismatch checks. */
  readonly isGlobal: boolean;
  readonly value: unknown;
}

/** Read one layer file for this check-up: `null` when it is absent or unreadable (another cell owns that). */
async function modelCellOfFile(path: string): Promise<Record<string, unknown> | null> {
  try {
    const read = await readJsonFile(path);
    if (read.kind !== 'present') return null;
    const data = read.value;
    return isJsonObject(data) ? data : null;
  } catch {
    return null;
  }
}

/** The host names one `model` map states, in the order the file lists them: a bare route string or a bound entry object (model, optional effort) both count — an entry the map gate would read is an entry this check-up sees. */
function routeHostsOf(value: unknown): string[] {
  if (!isJsonObject(value)) return [];
  return Object.entries(value as Record<string, unknown>)
    .filter(([, route]) => {
      if (typeof route === 'string') return route.trim().length > 0;
      if (!isJsonObject(route)) return false;
      const model = route['model'];
      return typeof model === 'string' && model.trim().length > 0;
    })
    .map(([host]) => host);
}

/**
 * The two model-shape cells, each present only when the state it names is here:
 *
 * - `model-legacy-string` — a settings layer still stores `model` as one bare word. The value is read
 *   fine (as the route of the host reading the record, and of no other — `routeForHostOf`), so the cell
 *   is green and its detail is the fixed hint. That reading *is* the whole compatibility promise: an old
 *   file never crashes and never hands one harness another's word, and the person is told how to move it on.
 * - `model-host-mismatch` — a `model` map names hosts, and none of them is a host its cells open on.
 *   This one is red, not because anything breaks (the real host opens on its own default, which is the
 *   designed answer) but because a route somebody wrote is silently doing no work — the one mistake the
 *   per-host shape makes possible, and therefore the one worth a red cell.
 *
 * Both criteria are local: a stored key against the host names this project's own records resolve to.
 * Neither asks any harness what a route means; a route is an opaque word here.
 */
export async function modelChecks(root: string, options: PresetChecksOptions = {}): Promise<DoctorCheck[]> {
  const cells: DoctorCheck[] = [];
  const paths = recordPaths(root);
  if (!isDirectoryThere(paths.recordDir)) return cells;

  const found: ModelCell[] = [];
  const take = async (where: string, cycle: string | null, path: string, isGlobal = false): Promise<void> => {
    const data = await modelCellOfFile(path);
    if (data === null || !Object.hasOwn(data, 'model')) return;
    found.push({ where, cycle, isGlobal, value: data['model'] });
  };

  await take(`${RECORD_DIR_NAME}/config.json`, null, paths.configJson);
  await take('~/.superworker/config.json', null, globalConfigPath(options.homeDir), true);
  try {
    const { nodes } = await readNodeTable(paths);
    for (const id of Object.keys(nodes)) {
      await take(`${RECORD_DIR_NAME}/nodes/${id}/config.json`, null, nodeConfigPath(paths, id));
    }
  } catch {
    /* an unreadable graph is the graph's own cell to name */
  }

  /** The hosts one line's cells resolve to, read off the records: the line's own, and each held node's. */
  const hostsOfCycle = async (record: { readonly id?: unknown; readonly policies?: unknown; readonly holding?: unknown }): Promise<string[]> => {
    const hosts = new Set<string>();
    const policies = record.policies;
    if (isJsonObject(policies)) {
      const stated = policies['host'];
      if (typeof stated === 'string' && stated !== '') hosts.add(stated);
    }
    try {
      for (const nodeId of cycleHoldingIds(record as never)) {
        const nodeData = await modelCellOfFile(nodeConfigPath(paths, nodeId));
        const nodeHost = nodeData?.['host'];
        if (typeof nodeHost === 'string' && nodeHost !== '') hosts.add(nodeHost);
      }
    } catch {
      /* one node's unreadable file never hides the others */
    }
    return [...hosts];
  };

  const hostsByCycle = new Map<string, readonly string[]>();
  try {
    const ledger = await readStateLedger(paths);
    for (const record of ledger.cycles) {
      const id = typeof record.id === 'string' ? record.id : '';
      const policies = record.policies as Record<string, unknown> | undefined;
      if (policies !== undefined && policies !== null && Object.hasOwn(policies, 'model')) {
        found.push({ where: `${RECORD_DIR_NAME}/state.json line ${JSON.stringify(id)}`, cycle: id, isGlobal: false, value: policies['model'] });
      }
      hostsByCycle.set(id, await hostsOfCycle(record));
    }
  } catch {
    /* a state.json this cell cannot read is the graph and cycles cells' business */
  }

  for (const cell of found) {
    if (typeof cell.value === 'string') {
      if (cell.value.trim().length > 0) {
        cells.push({ name: 'model-legacy-string', ok: true, detail: `${LEGACY_MODEL_STRING_HINT}\n  at ${cell.where}` });
      }
      continue;
    }
    if (cell.isGlobal) continue;
    const hosts = routeHostsOf(cell.value);
    if (hosts.length === 0) continue;
    // A layer that is not a line speaks for every line below it, so it is judged against all of them;
    // a line's own slot is judged against that line's cells alone.
    const used = cell.cycle === null
      ? [...new Set([...hostsByCycle.values()].flat())]
      : (hostsByCycle.get(cell.cycle) ?? []);
    // No cell under this layer states a host at all: there is nothing to mismatch against, and a red
    // cell would be a claim the records do not support.
    if (used.length === 0) continue;
    if (hosts.some((host) => used.includes(host))) continue;
    cells.push({
      name: 'model-host-mismatch',
      ok: false,
      detail:
        `${MODEL_HOST_MISMATCH_HINT}\n  at ${cell.where}: stores ${hosts.join(', ')}; ` +
        `the cells it governs open on ${used.join(', ')}`,
    });
  }
  return cells;
}
