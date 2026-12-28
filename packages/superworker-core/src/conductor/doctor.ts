import { DOCTOR_GIT_TIMEOUT_MS, mergeDriverCheck, migrationChecks, modelChecks, presetChecks, recordChecks } from '../doctor.ts';
import type { DoctorCheck } from '../doctor.ts';
import { assertLedgerInitialized } from '../initledger.ts';
import { routeCommand } from '../plugins/context.ts';
import { pluginAssemblyOf } from '../plugins/assembly.ts';
import {
  commandClashes,
  pluginListing,
  pluginsDirOf,
  previewGaps,
  shadowedKnobs,
  verifyPlugins,
} from '../plugins/registry.ts';
import { skillNamesOf } from '../plugins/skills.ts';
import type { PluginFolder } from '../plugins/types.ts';
import { preflightCycle } from '../preflight.ts';
import { CORE_COMMAND_WORDS } from '../words/core-words.ts';
import type { ConductorNamespace, PluginCommandAnswer } from '../conductor.ts';
import type { ConductorContext } from './context.ts';

/**
 * Why the check-up carries this note: nothing else in the surface says how fresh a plugin reading is, and
 * a person who changed a plugin without seeing the change take effect has nowhere else to read it. (The
 * string below is the note itself: implementation entries load once per process, while plugin.json is
 * re-read on every scan.)
 */
const PLUGIN_LOAD_NOTE =
  "a plugin's implementation entry is read once, when the plugin first loads in this process, and a " +
  'copy of the declaration the implementation reads for itself stays with it: an edit on disk takes ' +
  'effect after a restart. The declaration file (plugin.json) is not read once: every scan reads it ' +
  'off the folder again, so a plugin installed or removed, or a knob, a command word or a reading ' +
  'changed on disk, is in force on the next call without a restart';

type DoctorVerbs = Pick<ConductorNamespace, 'pluginCommand' | 'pluginCommands' | 'doctor' | 'preflight'>;

/** The check-up and plugin-surface verbs: `doctor`, the plugin command route/listing and `preflight`. */
export function conductorDoctorVerbs(ctx: ConductorContext): DoctorVerbs {
  const { root, paths, options } = ctx;

  return {
    pluginCommand: async (input) => {
      const word = String(input?.word ?? '');
      const argv = [word, ...(input?.argv ?? []).map(String)];
      const answer: PluginCommandAnswer = { word, plugin: null, ran: false, text: null, code: null, error: null };
      if (word === '') {
        answer.error = 'a plugin command needs a word';
        return answer;
      }
      // The context is the same one a timing's door gets, through the one factory. A plugin word run from
      // outside the pipeline stands on no node and no line, so the scene hands both cells empty; a caller
      // that already assembled the round hands its scan over (`input.assembly`), so nothing is read twice.
      const { assembly, folders, ctx: pluginContextValue, warnings } = await ctx.pluginContext({ cycle: null, nodeId: null }, input?.assembly);
      const route = await routeCommand(argv, folders, pluginContextValue, warnings, await assembly.routable());
      answer.plugin = route.plugin;
      answer.ran = route.ran;
      answer.text = route.text;
      answer.code = route.code;
      answer.error = route.error;
      return answer;
    },

    pluginCommands: async () => await pluginAssemblyOf(root, options.pluginsDir, CORE_COMMAND_WORDS, options.disabledPlugins).routable(),

    doctor: async (input) => {
      const assembly = pluginAssemblyOf(root, options.pluginsDir, undefined, options.disabledPlugins);
      const folders: PluginFolder[] = await assembly.folders();
      const problems = [...(await assembly.scanProblems()), ...(await verifyPlugins(folders))];
      const shadows = shadowedKnobs(folders);
      const clashes = commandClashes(folders, CORE_COMMAND_WORDS);
      // The rehearsal gaps are a notice, never a declaration problem: the plugin still serves its timing, and a
      // `--dry-run` skip is where the gap is paid (one WARNING line on the round).
      const gaps = await previewGaps(folders);
      const pluginDetail = folders.length === 0
        ? `0 installed (the scan reads ${pluginsDirOf(root, options.pluginsDir)}; one folder per plugin)`
        : folders.length === 1
          ? '1 installed'
          : `${folders.length} installed`;
      const checks: DoctorCheck[] = [
        {
          name: 'plugins',
          ok: problems.length === 0,
          // The count, then one block per installed plugin (read off its declaration), then every bad
          // spot, then the freshness line: what is loaded stays loaded, so whoever changed a plugin can
          // read here why the change is not in force yet.
          detail: [pluginDetail, ...pluginListing(folders, skillNamesOf), ...problems, ...(gaps.length === 0
            ? []
            : ['', 'rehearsal (a --dry-run skips these, one WARNING line each):', ...gaps]), PLUGIN_LOAD_NOTE].join('\n'),
        },
        {
          name: 'knobs',
          ok: shadows.length === 0,
          detail: shadows.length === 0
            ? 'no declared knob shadows a built-in setting'
            : shadows.join('\n'),
        },
        {
          name: 'commands',
          ok: clashes.length === 0,
          detail: clashes.length === 0
            ? 'no plugin command claims a core word'
            : clashes.join('\n'),
        },
        ...(await recordChecks(paths, ctx.dag)),
        ...(await presetChecks(root, { homeDir: options.homeDir })),
        // The two cells about the shape of a stored route: a legacy one-word route (green, with the
        // hint that moves it on) and a map keyed by hosts this cell does not open on (red).
        ...(await modelChecks(root, { homeDir: options.homeDir })),
        // The two cells about which directory holds these records: they share `migrate`'s own
        // preconditions, so the check-up and the word that moves the records cannot disagree.
        ...(await migrationChecks(root, input?.git, options.gitTimeoutMs ?? DOCTOR_GIT_TIMEOUT_MS)),
        await mergeDriverCheck(root, input?.git, options.gitTimeoutMs ?? DOCTOR_GIT_TIMEOUT_MS),
      ];
      return { ok: checks.every((check) => check.ok), checks };
    },

    preflight: async (input) => {
      assertLedgerInitialized(paths);
      const cycle = await ctx.resolveCycle(input?.cycle);
      return preflightCycle(root, cycle, {
        homeDir: options.homeDir,
        drivingHost: options.drivingHost,
        preflightHost: options.preflightHost,
        modelsCatalog: options.modelsCatalog,
        pluginsDir: options.pluginsDir,
        disabledPlugins: options.disabledPlugins,
        forkCapable: await ctx.reviewFork(cycle.id),
      });
    },
  };
}
