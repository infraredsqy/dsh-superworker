import { EOL } from '../jsonio.ts';
import { looksLikeFlag, tokenOf } from '../words/argparse.ts';

/**
 * The one copy of a plugin command surface's **mechanics**: split a line into flags and positional
 * arguments (long and short spellings, attached values, closed sets, `--`), check the positional
 * count, render the usage page from the same tables, fold old verb spellings, answer the help
 * requests, and route the writing verbs through the record's own lock. The **words** — which flags
 * and verbs exist, what each verb does, which lock is the record's own — stay with the plugin that
 * owns the record; the plugin hands its tables to `createVerbSurface` and runs the surface's `main`
 * as its command entry point.
 *
 * The reading of the tokens themselves — where a line's flags stop (`--`), what a flag spelling is
 * (`--limit=5` → `--limit`, the value inline), and that a negative number is a value — is the core
 * parser's own, imported from `words/argparse.ts` rather than written a second time, so a plugin's
 * line and the core's line cannot disagree about what one token is. What is this layer's own is the
 * shape built on that reading: the short-spelling fold (`-n5` / `-n=5`), the closed flag table, the
 * positional count.
 *
 * A refusal about how the line was written (an unknown verb, a flag the verb does not take, the
 * wrong positional count, a required flag the line left out, a value outside a closed set) is a
 * `UsageError`: it carries `code: 2` —
 * the same code the core's own parser answers a refused line with — and answers with the usage
 * page. Any other failure is about the record rather than the line and carries no code.
 */

/** The kinds one flag can take: a switch (`flag`), one value, one integer, or a list of values. */
export type VerbFlagKind = 'flag' | 'value' | 'int' | 'list';

/** One flag cell: long spelling, optional short spelling, how it takes a value, and the closed set of values. */
export interface VerbFlagCell {
  readonly long: string;
  readonly short?: string;
  readonly kind: VerbFlagKind;
  readonly choices?: readonly string[];
}

/** The positional shape of one verb: how many arguments it takes, and which option carries them in its own rows. */
export interface VerbPositional {
  readonly min: number;
  readonly max: number;
  /** The option whose rows carry the positional arguments themselves (`--from-file`); a line taking it needs none. */
  readonly suppliedBy?: string;
  /**
   * The placeholder word this verb's usage row spells for its positional arguments. It is the
   * plugin's own word — this layer carries none of its own — and a verb that takes positional
   * arguments without one is an assembly mistake.
   */
  readonly label?: string;
}

/** One verb's option table: which flags it knows, which of them the line must give, and its positional shape. */
export interface VerbSpec {
  readonly options: readonly string[];
  /** The flags the verb cannot run without: a line that leaves one out is refused at parse time, before any verb — writing or not — runs. */
  readonly required?: readonly string[];
  readonly positional: VerbPositional;
}

/** One parsed line: the flags it named and the positional arguments left over. */
export interface ParsedVerbArgs {
  readonly options: Record<string, unknown>;
  readonly positional: string[];
}

/** One verb's runner: the parsed line and the plugin context the host handed in. */
export type VerbRunner<C> = (parsed: ParsedVerbArgs, ctx: C) => unknown | Promise<unknown>;

/**
 * The plugin's own half of a command surface: its word, its usage head, its flags, verbs, aliases
 * and runners, and — for the verbs that write the record — its own lock entry (which lock file is
 * the record's own is the record owner's knowledge, not this layer's).
 */
export interface VerbSurfaceTables<C> {
  /** The command word (`issue`): it names the help request inside refusal sentences. */
  readonly name: string;
  /** The head of the usage page (`usage: issue <verb> [options]`), and of every usage error's sentence. */
  readonly head: string;
  /** The flags the surface knows, keyed by their plain name. */
  readonly flags: Readonly<Record<string, VerbFlagCell>>;
  /** One entry per verb: its flags and its positional shape. The usage page is rendered from this table. */
  readonly specs: Readonly<Record<string, VerbSpec>>;
  /** Old spellings that route to their canonical verb (`by_module` → `by-module`); the help page names them on the row they route to. */
  readonly aliases?: Readonly<Record<string, string>>;
  /** One runner per verb. */
  readonly runners: Readonly<Record<string, VerbRunner<C>>>;
  /** The verbs whose "read → change → write" runs exclusively; each goes through `withWrite`. */
  readonly writingVerbs?: readonly string[];
  /** The record's own lock, held through one writing verb's run; required when `writingVerbs` is given. */
  readonly withWrite?: (ctx: C, body: () => Promise<unknown>) => Promise<unknown>;
  /**
   * The lines between the head and the verb rows on the usage page (what the record is and where it
   * lives). A word whose page names the record's own landing hands a **renderer** here instead of
   * lines: it is called at every render with the context the surface is serving, so the page follows
   * the project the current line acts on rather than the first one a long-lived process happened to
   * see. (The surface itself is assembled once per tables — see `createVerbSurface` — so lines frozen
   * at assembly time would bake that first project in.)
   */
  readonly blurb?: readonly string[] | ((ctx: C) => readonly string[]);
  /**
   * The checks one writing verb's line passes on its own content, run after the line is parsed and
   * **before** that verb's lock is taken. They are the plugin's own reading of what a whole line
   * must carry (an `add` that names no sentence); a check throws whatever the word answers that
   * with. Nothing is read from or written to the record before them, so a line they refuse leaves
   * no trace on disk — the lock's directory included: a lock taken for a refused verb would create
   * `.superworker/meta/`, and that directory alone flips an unmigrated workspace's `migrate` from
   * `ready` to `both-present`. Keyed by verb: a writing verb with no entry is left to its runner,
   * inside the lock.
   */
  readonly lineChecks?: Readonly<Record<string, (parsed: ParsedVerbArgs, ctx: C) => void>>;
  /**
   * The context one parsed line runs under. The default is the one the caller handed in. A word
   * whose line can name another project rewrites it here — after the line is parsed and **before**
   * the writing lock is taken, so the lock lands on the record this line acts on rather than on the
   * one its caller happened to stand in.
   */
  readonly contextOf?: (parsed: ParsedVerbArgs, ctx: C) => C;
  /**
   * The line ending of this word's text product — its usage page and the sentences it answers. The
   * default is the platform's (`jsonio.ts`), which is what a word whose text a person reads on this
   * machine follows; a word whose answers are LF on every platform declares `'\n'` here instead —
   * the platform default would bend them CRLF on Windows.
   */
  readonly eol?: string;
  /**
   * Whether a refusal puts the usage head in front of its sentence (`<head>`, a blank line, the
   * sentence) — the default. `false` leaves the sentence standing alone: `new
   * UsageError(sentence).message` is the sentence, and the whole page when the sentence is the
   * page. Both are defensible readings; the word that owns the refusals declares which.
   */
  readonly refusalHead?: boolean;
  /**
   * What a line that names no verb at all means for this word. `help` (the default) answers the
   * usage page as a success; `refuse` is a usage refusal — `code: 2`, the page as its sentence —
   * which is what a word whose caller reads "no verb named" as a refused line answers. The two are
   * both defensible readings of the same empty line, so the word that owns it declares which.
   */
  readonly emptyArgv?: 'help' | 'refuse';
}

/**
 * The text a command hands back to a person: one JSON answer in this platform's line ending, and one
 * number spelled the way a reader meets it. Both live here — beside the surface that prints them —
 * because a command surface's two output pieces are as much the engine's one copy as its parser.
 */

/**
 * One JSON answer as a command hands it back: the text a person reads through their own platform's
 * line ending, plus the one line ending a printed answer ends with. `indent` 2 (the default) is the
 * two-space-indented spelling; `indent` 0 is the compact one, with a structural comma folded into
 * `", "` (a comma inside a string is not: it is followed by some other character, which is what makes
 * the fold exact).
 */
export function jsonText(value: unknown, indent: number = 2): string {
  if (indent > 0) return `${JSON.stringify(value, null, indent).replace(/\n/gu, EOL)}${EOL}`;
  const shaped = JSON.stringify(value, null, 1)
    .split(/,\r?\n\s*/u)
    .join(', ')
    .split(/\r?\n\s*/u)
    .join('');
  return `${shaped}${EOL}`;
}

/**
 * One number, spelled the way a reader meets it in a title and in a body: six significant digits,
 * trailing zeros dropped; the fixed spelling wherever it stays readable, `e±NN` outside -4…5.
 *
 * The carry is spelled in the same branch as the number it came from: a reading that rounds up into
 * a new decade (999999.7 → seven digits, six of them carrying to 1000000) prints `1000000`, not
 * `1e+06`, so one number is written one way in every title and every spec body.
 */
export function numberText(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  if (value === 0) return '0';
  const exponent = Math.floor(Math.log10(Math.abs(value)));
  if (exponent < -4 || exponent >= 6) {
    let [mantissa, power] = value.toExponential(5).split('e');
    if (mantissa!.includes('.')) mantissa = mantissa!.replace(/0+$/u, '').replace(/\.$/u, '');
    const sign = power!.startsWith('-') ? '-' : '+';
    return `${mantissa}e${sign}${power!.replace(/^[+-]/u, '').padStart(2, '0')}`;
  }
  let fixed = value.toFixed(Math.max(0, 5 - exponent));
  if (fixed.includes('.')) fixed = fixed.replace(/0+$/u, '').replace(/\.$/u, '');
  return fixed;
}

/** A refusal about how the line was written, not about what the record holds: `code = 2`, answered with the usage page. */
export class UsageError extends Error {
  /** The one code the plugin-command seam carries for a refused line; every other failure carries none. */
  readonly code = 2;

  constructor(head: string, sentence: string) {
    super(`${head}${EOL}${EOL}${sentence}`);
    this.name = 'UsageError';
  }
}

/** The assembled surface: the entry point a plugin's `main` forwards to, the usage page, the refusal class, and the parser. */
export interface VerbSurface<C> {
  /** The command's entry point: the first entry of argv is the verb (a `keep_name: false` declaration has the host take the word off). */
  main(argv: readonly string[], ctx: C): Promise<unknown>;
  /**
   * The usage page: the verbs and their flags, derived from the one table, with old spellings named on
   * the row they route to. A word whose `blurb` is a renderer hands the context the page is to
   * describe; `main` always does, so its help answers follow the project the line in hand acts on.
   */
  usage(ctx?: C): string;
  /** The refusal class of this surface's word, already carrying its usage head: `new UsageError(sentence)` is a refusal about the line, `code: 2`. */
  readonly UsageError: new (sentence: string) => UsageError;
  /** Split one line's rest into flags and positionals; a token the verb does not know is refused on the spot. */
  parseArgs(argv: readonly string[], spec: VerbSpec): ParsedVerbArgs;
  /** This word's own refusal, the head already bound: `usageError(sentence)` is what the surface's parser throws, spelled with the sentence alone. */
  usageError(sentence: string): UsageError;
}

/**
 * The shell of each word's own tables, assembled once per tables object: a word hands its (frozen)
 * tables in on every call and gets the same assembled surface back. The cache is keyed by the tables
 * themselves — the word's own object — never by a name in a process-wide table, so two words never
 * share a shell and one word built from different tables assembles its own; nothing of the first
 * project a process served is baked into it, because the only project-dependent words of a page (its
 * blurb) are rendered at every render.
 */
const shells = new WeakMap<object, VerbSurface<unknown>>();

/**
 * Assemble one plugin command surface from its own tables: the parsing, the usage rendering, the
 * help handling and the writing-verb locking are this layer's one copy; the tables are the
 * plugin's own words. `writingVerbs` without `withWrite` is an assembly mistake and is refused
 * here — a writing verb that could not take its lock would be a silent writer.
 */
export function createVerbSurface<C>(tables: VerbSurfaceTables<C>): VerbSurface<C> {
  const hit = shells.get(tables) as VerbSurface<C> | undefined;
  if (hit !== undefined) return hit;
  const flags = tables.flags;
  const aliases = tables.aliases ?? {};
  if ((tables.writingVerbs?.length ?? 0) > 0 && typeof tables.withWrite !== 'function') {
    throw new TypeError(
      `the command surface of ${JSON.stringify(tables.name)} names writing verbs but hands in no withWrite`,
    );
  }
  const writingVerbs = new Set<string>(tables.writingVerbs ?? []);
  // The word's own text product: the line ending its page and its refusals use (the platform's by
  // default), and whether a refusal leads with the usage head (it does by default).
  const eol = tables.eol ?? EOL;
  const refusalHead = tables.refusalHead ?? true;
  // A usage row with no placeholder word would misinform: a verb that takes positional arguments
  // must have its table spell its own word.
  for (const [word, spec] of Object.entries(tables.specs)) {
    if (spec.positional.min > 0 && spec.positional.label === undefined) {
      throw new TypeError(
        `the command surface of ${JSON.stringify(tables.name)}: ${JSON.stringify(word)} takes positional arguments but names no placeholder word`,
      );
    }
  }

  /** This surface's refusal: the usage head is the surface's own, the caller spells only the sentence. */
  class SurfaceUsageError extends UsageError {
    constructor(sentence: string) {
      super(tables.head, sentence);
      // The one spelling of this word's refusal sentence: the seam's default is the head, a blank
      // line and the sentence; a word that declares `refusalHead: false` answers the sentence alone.
      if (!refusalHead) this.message = sentence;
      else if (eol !== EOL) this.message = `${tables.head}${eol}${eol}${sentence}`;
    }
  }

  const usageErrorOf = (sentence: string): UsageError => new SurfaceUsageError(sentence);

  /** Short spellings are folded into long ones first (`-v` -> `--verbose`, `-n5` -> `--limit=5`). */
  function normalizeShortFlags(argv: readonly string[], spec: VerbSpec): string[] {
    const shorts = new Map<string, VerbFlagCell>();
    const takingValue: VerbFlagCell[] = [];
    for (const key of spec.options) {
      const cell = flags[key];
      if (cell.short === undefined) continue;
      shorts.set(cell.short, cell);
      if (cell.kind !== 'flag') takingValue.push(cell);
    }
    const out: string[] = [];
    let positionalOnly = false;
    for (let index = 0; index < argv.length; index += 1) {
      const token = argv[index]!;
      if (token === '--') {
        positionalOnly = true;
        out.push(token);
        continue;
      }
      if (positionalOnly) {
        out.push(token);
        continue;
      }
      const exact = shorts.get(token);
      if (exact !== undefined) {
        // When the previous token is a short spelling taking a value, this one is that value and is
        // not folded as a flag (the -t in `-n -t`).
        const previous = index > 0 ? shorts.get(argv[index - 1]!) : undefined;
        out.push(previous !== undefined && previous.kind !== 'flag' ? token : exact.long);
        continue;
      }
      const attached = attachedShortValue(token, takingValue);
      if (attached !== null) {
        out.push(attached);
        continue;
      }
      out.push(token);
    }
    return out;
  }

  /** The fold of the attached form: `-n5` / `-n=5` -> `--limit=5` (the value is carried over as it is). */
  function attachedShortValue(token: string, takingValue: readonly VerbFlagCell[]): string | null {
    for (const cell of takingValue) {
      if (cell.short === undefined || !token.startsWith(cell.short)) continue;
      const rest = token.slice(cell.short.length);
      if (rest === '') continue;
      const value = rest.startsWith('=') ? rest.slice(1) : rest;
      return `${cell.long}=${value}`;
    }
    return null;
  }

  /**
   * Which known flag one flag spelling lands on; `null` when it is none. The spelling's own reading
   * (`--limit=5` → `--limit`) is the core parser's (`words/argparse.ts`), so this only looks it up.
   */
  function flagNameOf(spelling: string, spec: VerbSpec): string | null {
    if (!spelling.startsWith('--')) return null;
    for (const key of spec.options) {
      if (flags[key]!.long === spelling) return key;
    }
    return null;
  }

  function positionalWanted(spec: VerbSpec): string {
    if (spec.positional.max === Number.POSITIVE_INFINITY) return `at least ${spec.positional.min}`;
    if (spec.positional.min === spec.positional.max) return `${spec.positional.min}`;
    return `${spec.positional.min} to ${spec.positional.max}`;
  }

  function parseArgs(argv: readonly string[], spec: VerbSpec): ParsedVerbArgs {
    const options: Record<string, unknown> = {};
    const positional: string[] = [];
    for (let index = 0; index < argv.length; index += 1) {
      const token = tokenOf(argv[index]!);
      if (token.kind === 'end') {
        positional.push(...argv.slice(index + 1));
        break;
      }
      if (token.kind === 'value') {
        positional.push(token.word);
        continue;
      }
      const name = flagNameOf(token.flag, spec);
      if (name === null) {
        throw usageErrorOf(
          `unrecognized argument: ${argv[index]!} (run \`${tables.name} help\` for the flags this verb takes)`,
        );
      }
      const cell = flags[name]!;
      const inline = token.inline;
      if (cell.kind === 'flag') {
        if (inline !== undefined) throw usageErrorOf(`argument ${cell.long}: takes no value`);
        options[name] = true;
        continue;
      }
      if (cell.kind === 'list') {
        const values: string[] = [];
        if (inline !== undefined) values.push(inline);
        else {
          while (index + 1 < argv.length && !looksLikeFlag(argv[index + 1]!)) {
            values.push(argv[(index += 1)]!);
          }
        }
        options[name] = values;
        continue;
      }
      let raw = inline;
      if (raw === undefined) {
        index += 1;
        raw = argv[index];
      }
      if (raw === undefined) throw usageErrorOf(`argument ${cell.long}: expected one value`);
      if (cell.kind === 'int') {
        if (!/^[+-]?\d+$/.test(raw)) {
          throw usageErrorOf(`argument ${cell.long}: invalid int value: '${raw}'`);
        }
        options[name] = Number(raw);
        continue;
      }
      if (cell.choices !== undefined && !cell.choices.includes(raw)) {
        throw usageErrorOf(`invalid ${name} "${raw}", valid: ${[...cell.choices].sort().join(', ')}`);
      }
      options[name] = raw;
    }
    const count = positional.length;
    // An option that carries the positionals in its own rows (a batch file names its ids) answers the
    // minimum positional count for the whole line.
    const minimum = spec.positional.suppliedBy !== undefined && options[spec.positional.suppliedBy] !== undefined
      ? 0
      : spec.positional.min;
    if (count < minimum || count > spec.positional.max) {
      throw usageErrorOf(
        `this verb wants ${positionalWanted(spec)} positional argument(s), got ${count} (run \`${tables.name} help\`)`,
      );
    }
    // A flag the verb requires and the line left out is the same kind of refusal, decided on the
    // parsed line itself: no verb — writing or not — sees it.
    for (const key of spec.required ?? []) {
      if (options[key] === undefined) {
        throw usageErrorOf(`argument ${flags[key]!.long}: is required (run \`${tables.name} help\`)`);
      }
    }
    return { options, positional };
  }

  /** The usage spelling of one flag (help and parsing use the same table). */
  function flagUsage(key: string): string {
    const cell = flags[key]!;
    const short = cell.short === undefined ? '' : `${cell.short}|`;
    const tail = cell.kind === 'flag' ? '' : cell.kind === 'int' ? ' <n>' : ' <value>';
    return `[${short}${cell.long}${tail}]`;
  }

  function usage(ctx?: C): string {
    const blurb = typeof tables.blurb === 'function' ? tables.blurb(ctx as C) : tables.blurb;
    const rows = Object.keys(tables.specs).map((word) => {
      const spec = tables.specs[word]!;
      const positional = spec.positional.min === 0 ? '' : ` ${spec.positional.label!}`;
      const flagCells = spec.options.map(flagUsage).join(' ');
      const alias = Object.keys(aliases).find((spoken) => aliases[spoken] === word);
      return `  ${word}${positional}${flagCells.length > 0 ? ` ${flagCells}` : ''}`
        + `${alias === undefined ? '' : `   (also answers as \`${alias}\`)`}`;
    });
    const lines: string[] = [tables.head, ''];
    if (blurb !== undefined && blurb.length > 0) lines.push(...blurb, '');
    lines.push(...rows, '');
    return lines.join(eol);
  }

  async function main(argv: readonly string[], ctx: C): Promise<unknown> {
    const args = [...argv];
    if (args.length === 0) {
      // "No verb named" is the word's own reading of the empty line: a help request (the page, as a
      // success) or a refused line (the page as the refusal's sentence, code 2). The sentence is the
      // page minus its trailing blank lines, whatever line ending those blank lines are spelled in
      // (`\r\n` too, not only `\n`), so the refusal really is the page with its tail taken off.
      if (tables.emptyArgv === 'refuse') throw usageErrorOf(usage(ctx).replace(/(?:\r?\n)+$/u, ''));
      return usage(ctx);
    }
    const spoken = args[0]!;
    if (spoken === 'help' || spoken === '--help' || spoken === '-h') return usage(ctx);
    // An old spelling is the same verb: the canonical name is what the tables and the help page are
    // keyed by, so the rest of this function never hears the alias.
    const word = aliases[spoken] ?? spoken;
    const runner = tables.runners[word];
    if (runner === undefined) {
      throw usageErrorOf(`unrecognized command "${spoken}" (run \`${tables.name} help\`)`);
    }
    if (args.length > 1 && (args[args.length - 1] === '--help' || args[args.length - 1] === '-h')) {
      return usage(ctx);
    }
    const spec = tables.specs[word]!;
    const parsed = parseArgs(normalizeShortFlags(args.slice(1), spec), spec);
    const target = tables.contextOf === undefined ? ctx : tables.contextOf(parsed, ctx);
    if (writingVerbs.has(word)) {
      tables.lineChecks?.[word]?.(parsed, target);
      return tables.withWrite!(target, async () => runner(parsed, target));
    }
    return runner(parsed, target);
  }

  const surface: VerbSurface<C> = {
    main,
    usage,
    UsageError: SurfaceUsageError,
    parseArgs,
    usageError: (sentence: string) => usageErrorOf(sentence),
  };
  shells.set(tables, surface as VerbSurface<unknown>);
  return surface;
}
