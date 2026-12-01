/**
 * The one exclude line: its text algorithm (the splitter, the splicer, the ending a new line takes),
 * the resolution of a project's line inside a repository, and the whole read → splice → land flow both
 * of the flow's writers (`init`, `migrate`) go through.
 */
import { readFile } from 'node:fs/promises';
import type { GitRunner } from '../git.ts';
import { isMissingPath, messageOf, toPosixSlashes } from '../fs-helpers.ts';
import { atomicWriteBytes, utf8Bytes, utf8Text } from '../jsonio.ts';
import { RECORD_DIR_NAME } from '../paths.ts';
import { gitPathOf, type CheckoutProbe } from './git-facts.ts';

/**
 * How the project repository's `info/exclude` line reads this time. A reading only ever says what
 * this run saw and did, so a failure after git answered has a reading of its own rather than
 * borrowing the one that says git could not be asked.
 */
export type ExcludeReading =
  /** The line is in place (written now, or already there). */
  | 'written'
  /** Nothing was looked at or written: no git was handed in, git would not answer, or it would not say where the file or this project is. */
  | 'skipped-not-a-checkout'
  /** The checkout and the file were found, and reading or writing it failed; `warnings` names the file and the failure, and nothing was written. */
  | 'failed';

// ── the exclude line ─────────────────────────────────────────────────────────

/**
 * Put this project's line into the exclude text (`keep`), or take it out.
 *
 * Exactly one line per project root: a duplicate of this project's line is dropped, and a line
 * spelling the same project root is replaced in place, so a repeated write never leaves two lines
 * behind. Lines belonging to **other** project roots in the same repository are
 * left exactly as they are — taking one away would silently un-ignore another project's records,
 * which is the accident this rule exists to prevent. "Exactly as they are" is byte-level: every
 * line keeps the ending it already had (`\n`, `\r\n`, or a lone `\r`), so a CRLF file stays CRLF
 * and a hand-mixed one is not half-normalized by this write. `had` says whether this project's
 * line was there before.
 *
 * Exported because the migration switches the same file to the new directory name: the old line
 * goes out through one `keep: false` call per old spelling, and the new line in through one
 * `keep: true` call — one splicer, so the byte rules cannot drift between the two writers.
 */
export function withExcludeLine(
  text: string,
  line: string,
  keep: boolean,
): { readonly text: string; readonly had: boolean } {
  const lines = text === '' ? [] : splitExcludeLines(text);
  const out: ExcludeLine[] = [];
  let had = false;
  let placed = false;
  for (const current of lines) {
    if (current.text.trim() === line) {
      had = true;
      if (keep && !placed) {
        out.push({ text: line, ending: current.ending });
        placed = true;
      }
      continue;
    }
    out.push(current);
  }
  // A line this run adds takes the file's own ending when every line already uses one (a wholly
  // CRLF file stays wholly CRLF, so this write introduces no mixing), and LF otherwise.
  if (keep && !placed) out.push({ text: line, ending: addedEndingOf(lines) });
  if (out.length === 0) return { text: '', had };
  const pieces: string[] = [];
  for (let index = 0; index < out.length; index += 1) {
    const current = out[index]!;
    // Only the last line may end without an ending; a line with none that now has a successor is
    // given LF, since two lines cannot share one.
    const ending =
      current.ending !== '' ? current.ending : index < out.length - 1 ? '\n' : '';
    pieces.push(current.text + ending);
  }
  return { text: pieces.join(''), had };
}

/** One line of the exclude text with the ending it arrived with (exported beside the splicer and the splitter that produce and consume it). */
export interface ExcludeLine {
  readonly text: string;
  readonly ending: string;
}

/**
 * The ending a line this run adds takes: the ending every existing line shares, when there is such
 * an ending; LF otherwise (no file yet, or a file that was already mixed, including a last line
 * that had no ending at all).
 */
function addedEndingOf(lines: readonly ExcludeLine[]): string {
  const shared = lines[0]?.ending ?? '';
  if (shared === '') return '\n';
  return lines.every((one) => one.ending === shared) ? shared : '\n';
}

/** Split the exclude text into lines, keeping each line's own ending (`\r\n`, `\n`, a lone `\r`, or none on the last one). Exported beside the splicer it serves: a reader of these lines that split them differently would read the endings differently too. */
export function splitExcludeLines(text: string): ExcludeLine[] {
  const lines: ExcludeLine[] = [];
  const pattern = /([^\r\n]*)(\r\n|\n|\r|$)/g;
  for (;;) {
    const match = pattern.exec(text);
    if (match === null) break;
    // The final `$` of the walk matches once more with an empty line: that is the end, not a line.
    if (match[0] === '') break;
    lines.push({ text: match[1]!, ending: match[2]! });
  }
  return lines;
}

/**
 * The exclude line one directory name gets for this project: anchored at the repository root, so
 * several record directories in one repository each get their own. The directory name is a
 * parameter, not a constant, because the migration asks for the old name's line — the line it has
 * to take out — through the same probe that writes the new name's.
 */
export async function excludeLineFor(
  root: string,
  git: GitRunner,
  dirName: string = RECORD_DIR_NAME,
): Promise<string | null> {
  try {
    const result = await git.run(root, ['rev-parse', '--show-prefix']);
    if (result.code !== 0) return null;
    const prefix = toPosixSlashes(result.stdout.trim()).replace(/^\/+/u, '').replace(/\/+$/u, '');
    return prefix === '' ? `/${dirName}/` : `/${prefix}/${dirName}/`;
  } catch {
    return null;
  }
}

/** One exclude reading: what happened, and (on a failure or a skip) the one sentence naming it. */
export interface ExcludeOutcome {
  readonly reading: ExcludeReading;
  readonly warning?: string;
}

/** The three ways the exclude file itself can defeat this run: unreadable, bytes we cannot re-encode, unwritable. */
type ExcludeFailure = 'read' | 'bytes' | 'write';

/**
 * How one caller words its exclude attachment: the opening clause says what the workspace is like
 * without the line (`init` states its own tree, `migrate` the moved one), and the tail is the
 * caller's own extra fact after a failure (`migrate` says the old line is still there).
 */
export interface ExcludeWording {
  /** The sentence's opening clause: what the workspace is like without this line. */
  readonly goal: string;
  /** What is still true after a failure, said after the shared sentence's own clause. */
  readonly tail?: string;
}

/**
 * The sentence a failed exclude attachment leaves. All three kinds are `failed` readings: a file
 * the engine could not read, could not re-encode, or could not write must not be rewritten from a
 * half-reading of it, and each sentence names which one it was. One table for every writer of the
 * file (`init` and `migrate`), so the byte rules and their wording cannot drift apart.
 */
function excludeFailure(
  wording: ExcludeWording,
  excludePath: string,
  kind: ExcludeFailure,
  detail?: string,
): string {
  const failure =
    kind === 'read'
      ? `${excludePath} was found but could not be read (${detail ?? ''})`
      : kind === 'bytes'
        ? `${excludePath} was found but its bytes are not valid UTF-8`
        : `${excludePath} was found but could not be written (${detail ?? ''})`;
  const why =
    kind === 'read'
      ? "so rewriting it could drop another project's line"
      : kind === 'bytes'
        ? 'so rewriting it would replace bytes this engine cannot re-encode'
        : null;
  const tail = wording.tail === undefined ? '' : `, and ${wording.tail}`;
  return why === null
    ? `${wording.goal}: ${failure}; nothing was written${tail}.`
    : `${wording.goal}: ${failure}, ${why}; nothing was written${tail}.`;
}

/**
 * One caller's change to this project's exclude text: the lines it needs (resolved from the
 * directory names it names) and the text it wants landed. The splice itself is the caller's rule —
 * `init` puts this project's line in, `migrate` takes the old one out and the new one in — and comes
 * from the one splicer (`withExcludeLine`).
 */
export interface ExcludeUpdateOptions {
  /** The directory names this call's change is spelled with; each is resolved through `excludeLineFor` first. */
  readonly lineNames: readonly string[];
  /** The name git must be able to place for the update to go ahead (a null line for the others is the caller's to tolerate). */
  readonly requiredLine: string;
  /** The caller's change: the current text (absent file reads as `''`), and the resolved lines by directory name. */
  readonly rewrite: (current: string, lines: Readonly<Record<string, string | null>>) => string;
  readonly wording: ExcludeWording;
}

/**
 * Switch this project's line in the repository's `info/exclude`: **the whole flow, once** — ask git
 * where the file is and where this project sits, read the file (absent means an empty one), decode it
 * strictly, splice the caller's change in (`withExcludeLine`), land the result atomically when its
 * bytes differ, and name every failure in one sentence.
 *
 * The rules that must not fork between the two writers live here, not in each of them: only a missing
 * file reads as empty (a read failure folded to `''` and written back would drop every other
 * project's line), bytes this engine cannot re-encode are never rewritten (lenient decoding would
 * destroy the user's own lines), and a failure leaves the file exactly as it was.
 */
export async function updateExcludeFile(
  root: string,
  probe: CheckoutProbe,
  options: ExcludeUpdateOptions,
): Promise<ExcludeOutcome> {
  const skipped = (fact: string): ExcludeOutcome => ({
    reading: 'skipped-not-a-checkout',
    warning: `${options.wording.goal}: ${fact}`,
  });
  if (probe.kind !== 'checkout') {
    return skipped(`the info/exclude line was not written because ${probe.note}.`);
  }
  const excludePath = await gitPathOf(root, probe.git, '--git-path', 'info/exclude');
  if (excludePath === null) {
    return skipped(
      'git would not say where info/exclude is ' +
        '(rev-parse --git-path info/exclude answered nothing usable).',
    );
  }
  const lines: Record<string, string | null> = {};
  for (const name of options.lineNames) lines[name] = await excludeLineFor(root, probe.git, name);
  if (lines[options.requiredLine] === null) {
    return skipped(
      'git would not say where this project sits ' +
        'inside the repository (rev-parse --show-prefix answered nothing usable).',
    );
  }
  let bytes: Uint8Array | null = null;
  try {
    bytes = await readFile(excludePath);
  } catch (error) {
    // Only a file that is not there yet means "no exclude file": that reading is correct, and the
    // line then goes into a fresh file. Any other read failure is not — folding it to `''` and
    // rewriting the file would drop every other project's line, the accident the rule above exists
    // to prevent. So the read is named as a failure, and nothing is written.
    if (!isMissingPath(error)) {
      return {
        reading: 'failed',
        warning: excludeFailure(options.wording, excludePath, 'read', messageOf(error)),
      };
    }
  }
  let current = '';
  if (bytes !== null) {
    try {
      current = utf8Text(bytes);
    } catch {
      // The file is there, but its bytes are not valid UTF-8: decoding it leniently would turn them
      // into replacement characters, and writing the result back would destroy the user's own
      // lines. Bytes this engine cannot re-encode are bytes it must not rewrite, so the reading is
      // `failed`, the warning names the encoding, and the file is left exactly as it was.
      return {
        reading: 'failed',
        warning: excludeFailure(options.wording, excludePath, 'bytes'),
      };
    }
  }
  const next = options.rewrite(current, lines);
  if (next !== current) {
    try {
      await atomicWriteBytes(excludePath, utf8Bytes(next));
    } catch (error) {
      // git was asked and answered: the checkout and the file were both found, so this is a write
      // that failed, not a checkout this engine could not see. The reading says so and the warning
      // names the file and the reason.
      return {
        reading: 'failed',
        warning: excludeFailure(options.wording, excludePath, 'write', messageOf(error)),
      };
    }
  }
  return { reading: 'written' };
}

/**
 * `init`'s attachment: this project's line goes into the repository's `info/exclude` — the flow, the
 * byte rules and the sentences are `updateExcludeFile`'s, and only the line itself is this word's.
 */
export async function syncExclude(root: string, probe: CheckoutProbe): Promise<ExcludeOutcome> {
  return updateExcludeFile(root, probe, {
    lineNames: [RECORD_DIR_NAME],
    requiredLine: RECORD_DIR_NAME,
    rewrite: (current, lines) => withExcludeLine(current, lines[RECORD_DIR_NAME]!, true).text,
    wording: { goal: '.superworker is not kept out of the project repository' },
  });
}
