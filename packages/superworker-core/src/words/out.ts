/**
 * The small shared cells every verb's lines are built from: the short id, the path spelling, the two
 * scalar spellings the lines print, the project handle, and the one shape of a refusal. The JSON
 * spellings live here too — the compact one-line form and the two-space indented form — since the
 * engine hands back plain values with the key order already fixed, so the spelling is the only thing
 * left to get right.
 */
import { RecordError } from '../errors';
import type { RecordErrorCode } from '../errors';
import { messageOf, toPosixSlashes } from '../fs-helpers';
import { utf8Bytes } from '../jsonio';
import type { HostModelsReading, ProbedHost } from '../hosts/types';
import { open } from '../open';
import type { Superworker } from '../open';
import { short as shortOf } from '../graph';
import { projectRootOf } from '../paths';
import type { VerbAnswer, VerbCall, WordsIO } from './types';

/**
 * Which project root a directory named on a line means is the layout's own question (`src/paths.ts`),
 * answered there once: a plugin's command surface (`ctx.projectRootOf`) and this layer ask the same
 * function, so the worktree rule has no second home. Exported from here because this layer is where
 * the words layer's readers — and the package's own exit — already look for it.
 */
export { projectRootOf };

/**
 * The first eight characters of an id: the short form the lines print. The width is the graph layer's
 * one rule (`graph.short`) and is cited from here rather than written a second time; a cell that is
 * not a string yet is spelled first, which is all this wrapper adds.
 */
export const short = (id: unknown): string => shortOf(String(id));

/**
 * A path the way the listings spell it: forward slashes, on every platform. The folding itself is the
 * record-IO foundation's one spelling (`fs-helpers.toPosixSlashes`), cited here rather than written a
 * second time; a cell that is not a string yet is spelled first, which is all this wrapper adds.
 */
export const posix = (path: unknown): string => toPosixSlashes(String(path));

/**
 * The list spelling: `['coding', 'writing']` — the planner's one list spelling (its `pyList`, the
 * escaping rule included), cited here rather than written a second time, so a list the plan body
 * prints and one the word layer prints are the same bytes, quote-bearing ids included.
 */
export { pyList } from '../planner';

/** The scalar spelling: booleans spell `True` / `False`. */
export function pyScalar(value: unknown): string {
  if (value === true) return 'True';
  if (value === false) return 'False';
  if (value === null || value === undefined) return 'None';
  return String(value);
}

/** One value in the compact spelling: `", "` between items, `": "` after a key. */
export function pyCompact(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null';
  if (Array.isArray(value)) return `[${value.map(pyCompact).join(', ')}]`;
  const held = value as Record<string, unknown>;
  const keys = Object.keys(held).filter((key) => held[key] !== undefined);
  return `{${keys.map((key) => `${JSON.stringify(key)}: ${pyCompact(held[key])}`).join(', ')}}`;
}

export function pyIndented(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

/** One refusal: the sentence on stderr, and the exit code a refusal answers with. */
export function refuse(message: string, code = 1): { code: number; stderr: string } {
  return { code, stderr: `Error: ${message}` };
}

/**
 * The exact words of one refusal: the engine's own sentence when it carries one. The spelling is the
 * record-IO foundation's one (`fs-helpers.messageOf`), cited here rather than written a second time —
 * a refusal of one throw cannot read two ways whichever layer answers it.
 */
export { messageOf };

// ── the exit codes ──────────────────────────────────────────────────────────
//
// One table, in one place. `2` is "this line cannot be taken" — a usage refusal, a record that does
// not fit the line, or a record that cannot be read at all (plan / settle / advance answer a read
// failure here); `3` is the session that could not be opened after the word began (dispatch's
// failures after it began, a read failure included); `1` is everything else that failed. A word's own
// code is the fallback. The code table only ever **tightens** a word's own tier (`1` → `2`), never
// lowers it: the four disk-failure codes (`parse_failure`, `invalid_utf8`, `lock_timeout`,
// `invalid_config_file`) are deliberately absent from it, and a failure the engine throws as a plain
// `Error` (a record verb's "no such line", for one) never gets here either — so a record that cannot
// be read keeps the word's own tier, and the same sentence can answer `2` from one word and `1` from
// another.

/** The three numbers this layer answers with. */
export const EXIT = {
  /** The word failed: a refusal with no more specific answer, a write that did not land. */
  failed: 1,
  /** This line cannot be taken: a usage refusal, or a record that refuses the line as written. */
  refused: 2,
  /** The session could not be opened (the opener failed after the word began). */
  noSession: 3,
} as const;

/** The words that answer with a code other than `failed`; a word absent here answers `failed`. */
const WORD_EXIT_CODES: Readonly<Record<string, number>> = {
  plan: EXIT.refused,
  settle: EXIT.refused,
  advance: EXIT.refused,
  handoff: EXIT.refused,
  dispatch: EXIT.noSession,
};

/**
 * The engine's named-refusal codes → the code an answer takes. A line the record cannot accept is a
 * refusal like any other (`2`), even from a word whose own tier is `1`.
 */
const ERROR_EXIT_CODES: Readonly<Partial<Record<RecordErrorCode, number>>> = {
  unknown_key: EXIT.refused,
  invalid_value: EXIT.refused,
  layer_not_allowed: EXIT.refused,
  cycle_not_found: EXIT.refused,
  node_not_found: EXIT.refused,
  node_started: EXIT.refused,
  ambiguous_holder: EXIT.refused,
  not_a_project: EXIT.refused,
  worktree_mode_unsupported: EXIT.refused,
  dispatch_blocked: EXIT.refused,
  nothing_to_settle: EXIT.refused,
  not_holding: EXIT.refused,
};

/**
 * The code one failed word answers with: the engine's named-refusal code when it has one (the table
 * above only tightens), else the word's own tier — a read failure of the records lands here, so
 * `plan` / `settle` / `advance` answer `2` and `dispatch` `3`.
 */
export function exitCodeOf(verb: string, error: unknown): number {
  if (error instanceof RecordError) return ERROR_EXIT_CODES[error.code] ?? WORD_EXIT_CODES[verb] ?? EXIT.failed;
  return WORD_EXIT_CODES[verb] ?? EXIT.failed;
}

// ── the one skeleton ────────────────────────────────────────────────────────

/**
 * What one verb's body is handed: the parsed line, the project root it acts on and that project's
 * engine handle. A word that answers without a record (`version`, `dag help`, the merge driver)
 * simply does not read them: opening a handle touches no disk.
 */
export interface VerbScene extends VerbCall {
  /** The project root this word acts on: `--project`, else the caller's own (worktrees resolved). */
  readonly root: string;
  /** The engine handle of that root, opened on this call's own seams. */
  readonly superworker: Superworker;
  /** The first word of one positional cell — `undefined` when the line did not give one. */
  readonly at: (index: number) => string | undefined;
}

/** One word's body: the engine call and the lines it answers with, nothing else. */
export type VerbBody = (scene: VerbScene) => Promise<VerbAnswer> | VerbAnswer;

/** One wired word: what the router's table holds for it. */
export type VerbHandler = (call: VerbCall) => Promise<VerbAnswer>;

/**
 * Wrap one word's body: the project root and the handle are opened here, once, and a refusal thrown
 * anywhere inside lands as that sentence plus the exit code the table above gives it. A word writes
 * only its answer.
 */
export function run(verb: string, body: VerbBody): VerbHandler {
  return async (call: VerbCall): Promise<VerbAnswer> => {
    try {
      const root = projectRootOf(call.values.project, call.io.root);
      const superworker = handleOf(root, call.io);
      return await body({
        ...call,
        root,
        superworker,
        at: (index: number) => call.positionals[index]?.[0],
      });
    } catch (error) {
      return refuse(messageOf(error), exitCodeOf(verb, error));
    }
  };
}

/** The engine handle of one project, opened on this call's own seams. */
export function handleOf(root: string, io: WordsIO): Superworker {
  let discovered: Promise<readonly ProbedHost[]> | undefined;
  const modelsCatalog = io.modelsCatalog ?? (io.hostsProbe === undefined
    ? undefined
    : async (host: string): Promise<HostModelsReading | null> => {
        try {
          if (discovered === undefined) discovered = io.hostsProbe!.discover(io.homeDir);
          const probed = await discovered;
          const target = probed.find((entry) => entry.capability.host === host);
          if (target === undefined) return null;
          return await io.hostsProbe!.fetchModels(target);
        } catch {
          return null;
        }
      });
  return open(root, {
    executor: io.executor,
    ...(io.homeDir === undefined ? {} : { homeDir: io.homeDir }),
    ...(io.pluginsDir === undefined ? {} : { pluginsDir: io.pluginsDir }),
    ...(io.disabledPlugins === undefined ? {} : { disabledPlugins: io.disabledPlugins }),
    ...(io.preflightHost === undefined ? {} : { preflightHost: io.preflightHost }),
    ...(modelsCatalog === undefined ? {} : { modelsCatalog }),
    ...(io.drivingHost === undefined ? {} : { drivingHost: io.drivingHost }),
  });
}

/**
 * The word list of one cell that carries several words in one (`--on`, `--depends-on`, a batch row's
 * ids): comma-separated, empty words dropped.
 */
export function splitWords(text: unknown): string[] {
  return String(text).split(',').map((word) => word.trim()).filter((word) => word !== '');
}

/**
 * A count cell (`--parallel`): the number as written, or `undefined` for `off` — the word then leaves
 * the slot unset, and the settings chain underneath answers it (`project`, `global`, factory). A
 * spelling that is not a number travels as written: the engine refuses it with its own sentence.
 */
export function readCount(text: unknown): number | string | undefined {
  if (text === 'off') return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : String(text);
}

// ── the long-answer contract ────────────────────────────────────────────────
//
// A tool answer is one message, and three words can outgrow it. The cap and the
// per-word pointer live here, once: the transport's printer never applies them (a
// word's printed bytes are their own contract), and a projection that needs
// the pointer asks this layer instead of spelling its own — so the cap and the words
// it covers cannot drift apart between two callers.

/** The answer size in UTF-8 bytes above which one of the long words carries a pointer instead of more rows. */
export const LONG_RESULT_LIMIT = 4000;

/** The pointer each long word hands back, naming the word to ask next (never a second pagination state). */
const LONG_RESULT_POINTERS: Record<string, string> = {
  'dag list': 'ask `dag info <node id>` for one node in full, or rerun with `--limit <n>`',
  'dag search': 'rerun with `--limit <n>` to narrow this answer, or `dag info <node id>` for one node in full',
  'issue list': 'rerun with `--limit <n>`, narrow by `--status` / `--severity` / `--module`, or ask `issue top` for what to pick up',
  'issue top': 'rerun with `--limit <n>`, or ask `issue status` for the counts instead of rows',
  'session list': "ask `session show <node id>` for one node's note in full",
};

/**
 * The pointer one long answer carries, or `null` when it fits (or the word is not one
 * of the long ones): the cap and the comparison both count UTF-8 bytes, the same measure
 * `Buffer.byteLength` gives, never characters. The caller appends it as the answer's own
 * last line — nothing here truncates: an oversized answer travels whole, with the pointer
 * after it.
 */
export function longResultPointerOf(stdout: string, word: string): string | null {
  if (utf8Bytes(stdout).byteLength <= LONG_RESULT_LIMIT) return null;
  return LONG_RESULT_POINTERS[word] ?? null;
}
