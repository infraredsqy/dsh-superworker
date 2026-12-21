/**
 * The line of words in front of the engine: an argv parser and the help printer, both grown from one
 * table row per word.
 *
 * The geometry: a 78-column body (the terminal width minus the two columns a printer takes off, fixed
 * here so the same line of output is the same file on any machine), the word column at two spaces, the
 * sense column at most 24, and
 * senses wrapped in what is left. The rules are written once, in `usageBlock` / `sectionBlock`, so the
 * parser's usage, the printed help and the router's words cannot come apart.
 */
import type { ParsedLine, SpecAction, WordSpec } from './types.ts';

/** The printed body's width: listings wrap here with no terminal to ask. */
export const WIDTH = 78;
/** The widest the sense column may open. */
export const MAX_HELP_POSITION = 24;
/** Where the word column opens. */
const MARGIN = 2;

const SECTION_TITLES: Record<string, string> = { positional: 'positional arguments:', option: 'options:' };

// ── wrapping ────────────────────────────────────────────────────────────────

/**
 * One text as the lines it prints in `width` columns: greedy, whitespace-split, and a chunk that is
 * wider than the whole column goes on a line of its own rather than being cut (the wrapper never cuts
 * a word it printed).
 */
export function wrap(text: unknown, width: number): string[] {
  const words = String(text).replace(/\s+/gu, ' ').trim().split(' ').filter((word) => word !== '');
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (line === '') {
      line = word;
      continue;
    }
    if ([...line].length + 1 + [...word].length <= width) {
      line += ` ${word}`;
      continue;
    }
    lines.push(line);
    line = word;
  }
  if (line !== '') lines.push(line);
  return lines.length === 0 ? [''] : lines;
}

// ── the usage line ──────────────────────────────────────────────────────────

/**
 * One option spelled with its value cell: the flags a caller names it by, then its metavar — and a
 * repeated option (`nargs` `*` / `+`) prints that metavar twice (`--status {a} [{a} ...]`). The usage
 * line and the listing's word column both spell an option through this one rule; they differ only in
 * the flag string they hand in (a section lists every spelling, the usage line names the first).
 */
function optionCell(flags: string, action: SpecAction): string {
  if (action.metavar === undefined) return flags;
  if (action.nargs === '*' || action.nargs === '+') return `${flags} ${action.metavar} [${action.metavar} ...]`;
  return `${flags} ${action.metavar}`;
}

/** One option's usage spelling: its first flag and its value cell. */
function optionUsage(action: SpecAction): string {
  return optionCell(action.usageFlag ?? action.flags![0]!, action);
}

/** One piece of a usage line: its words, and whether they are a positional's. */
interface UsagePiece {
  readonly positional: boolean;
  readonly texts: string[];
}

/**
 * The pieces one command's usage line is laid out from, in the order the actions were declared. A
 * mutually exclusive cell's members stand next to each other: they print as one bracketed run with
 * ` | ` between the members and the brackets on the outsides.
 */
function usagePieces(actions: readonly SpecAction[]): UsagePiece[] {
  const pieces: UsagePiece[] = [];
  let index = 0;
  while (index < actions.length) {
    const action = actions[index]!;
    if (action.exclusive !== undefined) {
      const run: SpecAction[] = [];
      while (index < actions.length && actions[index]!.exclusive?.title === action.exclusive.title) {
        run.push(actions[index]!);
        index += 1;
      }
      const texts = run.map((cell) => optionUsage(cell));
      texts[0] = `[${texts[0]}`;
      for (let at = 0; at < texts.length - 1; at += 1) texts[at] += ' |';
      texts[texts.length - 1] += ']';
      pieces.push({ positional: false, texts });
      continue;
    }
    index += 1;
    if (action.kind === 'option') {
      const body = optionUsage(action);
      pieces.push({
        positional: false,
        texts: [action.required === true ? body : `[${body}]`],
      });
      continue;
    }
    if (action.kind === 'subparsers') {
      pieces.push({ positional: true, texts: [`${action.metavar} ...`] });
      continue;
    }
    const meta = action.metavar;
    if (action.nargs === '*') pieces.push({ positional: true, texts: [`[${meta} ...]`] });
    else if (action.nargs === '+') pieces.push({ positional: true, texts: [`${meta} [${meta} ...]`] });
    else pieces.push({ positional: true, texts: [action.required === true ? meta! : `[${meta}]`] });
  }
  return pieces;
}

/** Lay pieces out under one indent, the first line carrying `prefix` when one is given. */
function wrapPieces(pieces: readonly string[], indent: string, prefix?: string): string[] {
  const lines: string[] = [];
  let line: string[] = [];
  let lineLength = (prefix === undefined ? indent.length : prefix.length) - 1;
  for (const piece of pieces) {
    if (lineLength + 1 + [...piece].length > WIDTH && line.length > 0) {
      lines.push(indent + line.join(' '));
      line = [];
      lineLength = indent.length - 1;
    }
    line.push(piece);
    lineLength += [...piece].length + 1;
  }
  if (line.length > 0) lines.push(indent + line.join(' '));
  if (prefix !== undefined && lines.length > 0) lines[0] = prefix + lines[0]!.slice(indent.length);
  return lines;
}

/** One command's usage block, as printed (no trailing blank line). */
export function usageBlock(spec: WordSpec): string {
  const prefix = 'usage: ';
  const all = usagePieces(spec.actions());
  const optionalPieces = all.filter((cell) => !cell.positional).flatMap((cell) => cell.texts);
  const positionalPieces = all.filter((cell) => cell.positional).flatMap((cell) => cell.texts);
  const flat = [spec.prog, ...optionalPieces, ...positionalPieces].join(' ');
  if ([...prefix].length + [...flat].length <= WIDTH) return `${prefix}${flat}`;
  const indent = ' '.repeat(prefix.length + spec.prog.length + 1);
  const lines = wrapPieces([spec.prog, ...optionalPieces], indent, prefix);
  lines.push(...wrapPieces(positionalPieces, indent));
  return lines.join('\n');
}

// ── the sections ────────────────────────────────────────────────────────────

/** The invocation printed in the word column: flags, then the metavar, as the listing spells it. */
export function invocationOf(action: SpecAction): string {
  if (action.kind === 'positional') return action.metavar!;
  return optionCell(action.flags!.join(', '), action);
}

/** One row of a section listing: the word column's invocation, the sense beside it, and its indent. */
export interface SectionRow {
  readonly invocation: string;
  readonly sense?: string;
  readonly indent?: number;
}

/**
 * One two-column listing's geometry: where the word column opens, how wide the body is, one blank
 * between the word cell and its sense, and the range the sense column may open in. Both printers in
 * this layer (a help page's sections and the top-level index) are laid out off one of these — the
 * numbers differ, the laying out does not.
 */
export interface ListingGeometry {
  /** Where the word column opens. */
  readonly margin: number;
  /** The printed body's width: the sense wraps in what the sense column leaves. */
  readonly width: number;
  /** Blank columns kept between the word cell and the sense. */
  readonly gap: number;
  /** The narrowest the sense column may open. */
  readonly floor: number;
  /** The widest it may open. */
  readonly ceiling: number;
}

/** A help page's own geometry: two spaces in, 78 columns wide, a sense column between 2 and 24. */
export const SECTION_GEOMETRY: ListingGeometry = {
  margin: MARGIN,
  width: WIDTH,
  gap: 2,
  floor: MARGIN,
  ceiling: MAX_HELP_POSITION,
};

/**
 * One section: the word column and the sense column, one row per action; a sense that does not fit the
 * row wraps under itself. `senseColumn` is fixed for the whole section so every row lines up, and a
 * nested row (a group's verbs) opens two columns further in.
 */
export function listingBlock(
  rows: readonly SectionRow[],
  senseColumn: number,
  geometry: ListingGeometry = SECTION_GEOMETRY,
): string[] {
  const width = Math.max(geometry.width - senseColumn, 11);
  const lines: string[] = [];
  for (const row of rows) {
    const indent = row.indent ?? geometry.margin;
    const actionWidth = senseColumn - indent - geometry.gap;
    const invocation = row.invocation;
    const sense = row.sense ?? '';
    if (sense === '') {
      lines.push(`${' '.repeat(indent)}${invocation}`);
      continue;
    }
    const wrapped = wrap(sense, width);
    if ([...invocation].length <= actionWidth) {
      lines.push(
        `${' '.repeat(indent)}${invocation}${' '.repeat(actionWidth - [...invocation].length)}` +
          `${' '.repeat(geometry.gap)}${wrapped[0]}`,
      );
      for (const line of wrapped.slice(1)) lines.push(' '.repeat(senseColumn) + line);
    } else {
      lines.push(`${' '.repeat(indent)}${invocation}`);
      for (const line of wrapped) lines.push(' '.repeat(senseColumn) + line);
    }
  }
  return lines;
}

/** The sense column of one listing: the widest word of that listing, inside the geometry's bounds. */
export function senseColumnOf(
  rows: readonly SectionRow[],
  geometry: ListingGeometry = SECTION_GEOMETRY,
): number {
  let widest = 0;
  for (const row of rows) widest = Math.max(widest, [...row.invocation].length + (row.indent ?? geometry.margin));
  return Math.max(geometry.floor, Math.min(widest + geometry.gap, geometry.ceiling));
}

/** One titled section of a help page. */
function sectionBlock(title: string, rows: readonly SectionRow[], senseColumn: number): string[] {
  return [title, ...listingBlock(rows, senseColumn)];
}

/** One command's full help text, as printed. */
export function helpText(spec: WordSpec): string {
  const blocks: string[] = [usageBlock(spec)];
  if (typeof spec.description === 'string' && spec.description !== '') blocks.push(spec.description);

  const positionalRows: SectionRow[] = [];
  const widest: SectionRow[] = [];
  for (const action of spec.actions()) {
    if (action.kind === 'positional') {
      positionalRows.push({ invocation: action.metavar!, sense: action.help, indent: MARGIN });
      widest.push({ invocation: action.metavar!, indent: MARGIN });
    }
    if (action.kind === 'subparsers') {
      positionalRows.push({ invocation: action.metavar!, sense: '', indent: MARGIN });
      widest.push({ invocation: action.metavar!, indent: MARGIN });
      for (const command of action.commands ?? []) {
        positionalRows.push({ invocation: command.word, sense: command.help, indent: MARGIN + 2 });
        widest.push({ invocation: command.word, indent: MARGIN + 2 });
      }
    }
  }
  const optionRows: SectionRow[] = spec
    .actions()
    .filter((action) => action.kind === 'option')
    .map((action) => ({ invocation: invocationOf(action), sense: action.help, indent: MARGIN }));
  for (const row of optionRows) widest.push(row);

  // One column for both sections: the widest word in the whole parser, so a command's two listings
  // line up under one sense column.
  const column = senseColumnOf(widest);
  if (positionalRows.length > 0) {
    blocks.push(sectionBlock(SECTION_TITLES.positional!, positionalRows, column).join('\n'));
  }
  if (optionRows.length > 0) {
    blocks.push(sectionBlock(SECTION_TITLES.option!, optionRows, column).join('\n'));
  }
  if (typeof spec.epilog === 'string' && spec.epilog !== '') blocks.push(spec.epilog);
  return `${blocks.join('\n\n')}\n`;
}

// ── parsing ─────────────────────────────────────────────────────────────────

const LONG_FLAG = /^--[^=]+/u;

/**
 * Whether one token is a flag spelling rather than a value: `--name`, a `-x` short spelling — and a
 * negative number (`-1`, `-.5`) is a value, as it is everywhere in this engine's lines. The one
 * reading behind the core's own parser (`parse` below) and a plugin command surface's
 * (`plugins/verb-surface.ts`), cited from there rather than written a second time.
 */
export function looksLikeFlag(token: string): boolean {
  return LONG_FLAG.test(token) || (/^-[A-Za-z]/u.test(token) && !/^-\d/u.test(token));
}

/** The flag spelling of one token: `--limit=5` → `--limit`; a short spelling is handed back as it stands (folding it is a surface's own step). */
export function flagSpellingOf(token: string): string {
  if (!token.startsWith('--')) return token;
  const at = token.indexOf('=');
  return at < 0 ? token : token.slice(0, at);
}

/** The text a token carries inline after its first `=` (`--limit=5` → `5`), or undefined when it carries none. */
export function inlineValueOf(token: string): string | undefined {
  const at = token.indexOf('=');
  return at < 0 ? undefined : token.slice(at + 1);
}

/** One token of a line, as both parsers read it: the `--` terminator, a flag spelling (with its inline value), or a value word. */
export type LineToken =
  | { readonly kind: 'end' }
  | { readonly kind: 'flag'; readonly flag: string; readonly inline: string | undefined }
  | { readonly kind: 'value'; readonly word: string };

/**
 * The one reading of one token of a line: `--` ends the flags (every word after it is a value), a
 * negative number is a value and not a flag, and a value glued to a flag by `=` travels inline. Both
 * parsers in this engine start here — the core's own (`parse` below) and a plugin command surface's
 * (`plugins/verb-surface.ts`) — so the two cannot disagree about where a line's flags stop or what a
 * token is. The shapes built on this reading — subparsers and positional counts on one side, the
 * short-spelling fold on the other — stay each caller's own.
 */
export function tokenOf(word: string): LineToken {
  if (word === '--') return { kind: 'end' };
  if (!looksLikeFlag(word)) return { kind: 'value', word };
  return { kind: 'flag', flag: flagSpellingOf(word), inline: inlineValueOf(word) };
}

/** One option's value cell: how many words it takes (`null` is "all the rest"). */
function valueCells(option: SpecAction): number | null {
  if (option.nargs === '*' || option.nargs === '+') return null;
  return 1;
}

/** The destination name an option / positional writes to. */
export function destOf(flags: readonly string[]): string {
  const long = flags.find((flag) => flag.startsWith('--'));
  const name = (long ?? flags[0]).replace(/^--?/u, '');
  return name.replace(/-/gu, '_');
}

/**
 * The one sentence a line gets for a word outside the choices a cell declares: the same text whether
 * the cell takes one value, a repeatable list, or positional words — a repeated option refuses an
 * illegal word word by word, exactly as a single one does.
 */
function invalidChoice(name: string, word: string, choices: readonly string[]): string {
  return `argument ${name}: invalid choice: '${word}' (choose from ${choices.map((choice) => `'${choice}'`).join(', ')})`;
}

/**
 * Parse one line of words against one table row.
 *
 * Returns `{ help: true }` for a help word, `{ error }` for a line the row refuses, and `{ values,
 * positionals }` otherwise. Options are matched by their flags; a value-taking option takes the next
 * word (or the text after `=`); a subparser group takes its verb from the first positional word.
 */
export function parse(spec: WordSpec, argv: readonly string[]): ParsedLine {
  const actions = spec.actions();
  const byFlag = new Map<string, SpecAction>();
  const byWord = new Map<string, WordSpec & { readonly word: string }>();
  for (const action of actions) {
    if (action.kind === 'option') for (const flag of action.flags!) byFlag.set(flag, action);
  }
  const subparsers = actions.find((action) => action.kind === 'subparsers');
  if (subparsers !== undefined) {
    for (const command of subparsers.commands ?? []) byWord.set(command.word, command);
  }

  const values: Record<string, any> = {};
  const positionalWords: string[] = [];
  const seenExclusive = new Map<string, string>();
  let i = 0;
  let help = false;
  while (i < argv.length) {
    const word = argv[i]!;
    const token = tokenOf(word);
    if (token.kind === 'end') {
      positionalWords.push(...argv.slice(i + 1));
      break;
    }
    if (token.kind === 'flag') {
      const flag = token.flag;
      const inline = token.inline;
      const action = byFlag.get(flag);
      if (action === undefined) return { error: `unrecognized arguments: ${word}` };
      if (action.flags!.includes('-h') || action.flags!.includes('--help')) {
        help = true;
        i += 1;
        continue;
      }
      const dest = action.dest ?? destOf(action.flags!);
      if (action.exclusive !== undefined) {
        const other = seenExclusive.get(action.exclusive.title);
        if (other !== undefined && other !== flag) {
          return { error: `argument ${flag}: not allowed with argument ${other}` };
        }
        seenExclusive.set(action.exclusive.title, flag);
      }
      const cells = valueCells(action);
      if (cells === null) {
        // The two spellings of a repeatable option do not collect the same words. The spaced spelling
        // (`--status todo shelved`) takes every value word after it until the `--` terminator or next
        // flag, judged by the one token reading (`tokenOf`): a negative number is a value and lands in
        // the list, while `--` stops collection and hands the remaining words to the outer loop as
        // positionals, exactly as a plugin command surface collects it. The inline one
        // (`--status=todo shelved`) binds exactly the one value it carries, and whatever follows it is
        // the line's own positional — the same single word a single-value option's `=` spelling takes.
        // The inline value goes through the same list and the same choice check as the spaced
        // spelling: a repeatable option declares its choices once.
        const collected: string[] = [];
        let j = i + 1;
        if (inline !== undefined) {
          collected.push(inline);
        } else {
          while (j < argv.length && tokenOf(argv[j]!).kind === 'value') {
            collected.push(argv[j]!);
            j += 1;
          }
        }
        // An illegal word is refused here, with the usage line above it, rather than silently matching
        // nothing further down the word's own filter.
        for (const word of collected) {
          if (action.choices !== undefined && !action.choices.includes(word)) {
            return { error: invalidChoice(flag, word, action.choices) };
          }
        }
        values[dest] = collected;
        i = j;
        continue;
      }
      if (action.metavar === undefined) {
        values[dest] = true;
        i += 1;
        continue;
      }
      const raw = inline ?? argv[i + 1];
      if (raw === undefined) return { error: `argument ${flag}: expected one argument` };
      if (action.choices !== undefined && !action.choices.includes(raw)) {
        return { error: invalidChoice(flag, raw, action.choices) };
      }
      values[dest] = raw;
      i += inline === undefined ? 2 : 1;
      continue;
    }
    positionalWords.push(word);
    i += 1;
  }

  const positionals: string[][] = [];
  let wordAt = 0;
  const positionSpecs = actions.filter((action) => action.kind === 'positional');
  for (const action of positionSpecs) {
    if (action.nargs === '*' || action.nargs === '+') {
      const collected = positionalWords.slice(wordAt);
      wordAt = positionalWords.length;
      positionals.push(collected);
      continue;
    }
    const word = positionalWords[wordAt];
    wordAt += 1;
    positionals.push(word === undefined ? [] : [word]);
  }
  // A subparser group takes the words the positionals did not: the verb, then the rest of the line.
  if (subparsers !== undefined) {
    const rest = positionalWords.slice(wordAt);
    const verb = rest[0];
    if (verb === undefined) {
      // The flags the line named are answered before the missing verb is: a `--help` in front of a
      // verb that never came is the group's own page, and only a flag-less line is the refusal.
      if (help) return { help: true, values };
      return {
        error: `the following arguments are required: ${subparsers.cellName}`,
      };
    }
    const command = byWord.get(verb);
    if (command === undefined) {
      return {
        error: `argument ${subparsers.dest ?? subparsers.cellName}: invalid choice: '${verb}' (choose from ${[...byWord.keys()].map((w) => `'${w}'`).join(', ')})`,
      };
    }
    return { ...parse(command, rest.slice(1)), verb, subcommand: command };
  }

  if (help) return { help: true, values };
  for (const [index, action] of positionSpecs.entries()) {
    const words = positionals[index] ?? [];
    if (action.required === true && words.length === 0) {
      return { error: `the following arguments are required: ${action.metavar}` };
    }
    if (action.choices !== undefined) {
      for (const word of words) {
        if (!action.choices.includes(word)) {
          return { error: invalidChoice(String(action.dest ?? action.metavar), word, action.choices) };
        }
      }
    }
  }
  const requiredOptions = actions.filter((action) => action.kind === 'option' && action.required === true);
  for (const option of requiredOptions) {
    const dest = option.dest ?? destOf(option.flags!);
    if (values[dest] === undefined) {
      return { error: `the following arguments are required: ${option.flags!.join('/')}` };
    }
  }
  const extras = positionalWords.slice(wordAt);
  if (extras.length > 0 && positionSpecs.every((action) => action.nargs !== '*' && action.nargs !== '+')) {
    return { error: `unrecognized arguments: ${extras.join(' ')}` };
  }
  for (const option of actions) {
    if (option.kind !== 'option' || option.choices === undefined) continue;
    const dest = option.dest ?? destOf(option.flags!);
    const given = values[dest];
    if (typeof given === 'string' && !option.choices.includes(given)) {
      return { error: invalidChoice(option.flags![0]!, given, option.choices) };
    }
  }
  return { values, positionals };
}

/** The usage error a refused line prints, with the program's own name. */
export function usageError(spec: WordSpec, message: string): string {
  return `${usageBlock(spec)}\n${spec.prog}: error: ${message}\n`;
}
