/**
 * The bridge between the command table (`table.ts`, one row per word) and the printer / parser
 * (`argparse.ts`). It turns a row into the action list both read, so nothing has to be restated: the
 * usage line, the two section listings, the defaults and the routing all come off the same row.
 *
 * Two cells are supplied here rather than copied into every row: the help option every word carries
 * (a row that states its own sense keeps that cell), and the settings verbs' knob list, which is read
 * at run time — from the settings table in force, or from the wide settings when no record directory
 * can be read.
 */
import { BUILTIN_KNOBS, SETTING_LAYERS, acceptedLayers } from '../config';
import { COMMAND_ROWS, GROUP_ROWS } from './table';
import type { SpecAction, WordRow, WordSpec } from './types';

/** The help cell every command carries, spelled as the leaf listings spell it. */
const HELP_OPTION = {
  flags: ['-h', '--help'],
  help: 'show this help message and exit',
  kind: 'help',
};

/**
 * The common option cells many rows carry, spelled once here: `--project` and `--json` repeat
 * across the table, and only the flags differ from row to row. The row keeps the flags — it still
 * declares which options it takes — and this table supplies the words the flags carry (the metavar
 * and the help line); a row that states its own keeps that cell as written, the way `HELP_OPTION`
 * stays where a row spells it out.
 */
const COMMON_OPTIONS: Readonly<Record<string, { readonly metavar?: string; readonly help: string }>> = {
  '--project': { metavar: 'PROJECT', help: 'Project root (default: current directory)' },
  '--json': { help: 'Print raw JSON' },
};
/**
 * The settings a page lists when the run-time list could not be read (a folder with no record
 * directory of its own): the knobs that take only the wide layers, since the narrow ones live on a
 * line and a node such a folder does not have. Worked out from the settings table, so a new wide
 * setting shows up here without a second copy.
 */
function wideKnobNames(): readonly string[] {
  return Object.entries(BUILTIN_KNOBS)
    .filter(([, knob]) => acceptedLayers(knob).every((layer) => SETTING_LAYERS.includes(layer)))
    .map(([name]) => name);
}

/** One table row's options, with the help cell every word carries supplied here unless the row states its own. */
function optionsOf(row: WordRow): SpecAction[] {
  const options: SpecAction[] = [];
  for (const cell of row.options ?? []) {
    const shared = COMMON_OPTIONS[cell.flags[0]];
    const help = cell.help ?? shared?.help ?? '';
    const metavar = cell.metavar ?? shared?.metavar;
    const option: SpecAction & { flags: readonly string[]; help: string } = {
      kind: 'option',
      isHelp: cell.flags.some((flag) => flag === '--help'),
      flags: cell.flags,
      help,
      ...(cell.dest === undefined ? {} : { dest: cell.dest }),
      ...(metavar === undefined ? {} : { metavar }),
      ...(cell.nargs === undefined ? {} : { nargs: cell.nargs }),
      ...(cell.required === true ? { required: true } : {}),
      ...(cell.choices === undefined ? {} : { choices: cell.choices }),
      // A repeated option's usage prints the metavar twice; the first flag is the one it names.
      usageFlag: cell.flags[0],
    };
    options.push(option);
  }
  // The help cell is one shape for every word: a row that spells it out (its own sense, a group's
  // listing) keeps that cell where it stands; every other row gets it injected here, first, as the
  // listings print it — the table carries the word order, not the boilerplate.
  if (!options.some((option) => option.isHelp === true)) {
    options.unshift({ ...HELP_OPTION, kind: 'option', isHelp: true });
  }
  // The exclusive cells named by the usage line: an option is in one, and the group is what the
  // parser refuses a second member of.
  for (const group of row.exclusive ?? []) {
    const title = group.join('|');
    let position = 0;
    for (const option of options) {
      if (!option.flags!.some((flag) => group.includes(flag))) continue;
      // The members stand next to each other in the row's own order: a usage line prints them as one
      // bracketed run with ` | ` between, and the listing prints each one on its own row.
      (option as { exclusive?: SpecAction['exclusive'] }).exclusive = { title, position };
      position += 1;
    }
  }
  return options;
}

/**
 * The settings verbs whose one positional is the knob name. The list a settings verb accepts is read
 * at run time, out of the settings table in force — the core settings plus whatever an installed
 * plugin declares — so a table built with a plugin installed must not be printed in a project without it.
 * `config describe` takes the names as a batch and refuses an unknown one at the same gate.
 */
const CONFIG_KEY_WORDS = new Set(['config get', 'config set', 'config unset', 'config describe']);

/**
 * One row as the printer / parser spec. `knobs` is the settings list in force for this call — handed
 * in with it, never kept here: the same row printed from another project must answer another page.
 */
export function specOf(row: WordRow, knobs?: readonly string[]): WordSpec {
  const actions: SpecAction[] = [];
  actions.push(...optionsOf(row));
  const key = row.group === undefined ? row.word : `${row.group} ${row.word}`;
  for (const [index, cell] of (row.positionals ?? []).entries()) {
    // The settings verbs' knob cell is supplied here and nowhere else: the name, the metavar and the
    // refusal all come off the list this call read — or off the wide settings when the folder has no
    // record directory of its own to read one from. The table's row therefore carries no copy of the
    // names, so the page cannot drift from the settings the engine really accepts.
    const settingsCell = index === 0 && CONFIG_KEY_WORDS.has(key);
    const names = !settingsCell ? undefined : knobs !== undefined && knobs.length > 0 ? knobs : wideKnobNames();
    const metavar = names === undefined ? cell.metavar : `{${names.join(',')}}`;
    actions.push({
      kind: 'positional',
      name: names === undefined ? cell.name : metavar,
      // The name a refusal prints is the cell's own `dest`, or its name when the row states nothing
      // further: a cell whose name spells its choices still answers with the role it stands for.
      dest: cell.dest ?? cell.name,
      metavar,
      required: cell.required === true,
      ...(cell.nargs === undefined ? {} : { nargs: cell.nargs }),
      ...(names === undefined && cell.choices !== undefined ? { choices: cell.choices } : {}),
      ...(names === undefined ? {} : { choices: names }),
      ...(cell.help === undefined ? {} : { help: cell.help }),
    });
  }
  if ((row.commands ?? []).length > 0) {
    const metavar = row.metavar ?? `{${row.commands!.map((command) => command.word).join(',')}}`;
    actions.push({
      kind: 'subparsers',
      metavar,
      cellName: metavar.replace(/^<|>$/gu, ''),
      dest: row.dest ?? metavar.replace(/^<|>$/gu, ''),
      commands: row.commands!.map((command) => ({
        ...specOf(command, knobs),
        word: command.word,
        help: command.help ?? command.summary ?? '',
      })),
    });
  }
  const ordered = actions;
  return {
    word: row.word,
    group: row.group,
    prog: row.prog,
    description: row.description ?? undefined,
    epilog: row.epilog ?? undefined,
    // The usage line prints a group's own options and, last, its subparser metavar.
    actions: () => ordered,
  };
}

/** A leaf word's row (a group's verb is looked up as `"<group> <verb>"`). */
export function rowFor(word: string): WordRow | undefined {
  return COMMAND_ROWS[word];
}

/** A group's row. */
export function groupFor(word: string): WordRow | undefined {
  return GROUP_ROWS[word];
}

/** The two tables, as the transport and the tests read them: every leaf row, and every group. */
export { COMMAND_ROWS as COMMANDS, GROUP_ROWS as GROUPS };
