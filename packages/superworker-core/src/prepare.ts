import { readFile } from 'node:fs/promises';
import { knobInForce, resolveConfig, selectionForHostOf, withNodeLayer } from './config';
import type { ConfigReading } from './config';
import type { ConductorTarget, DispatchPlan, PlanNodeEntry } from './plan-types';
import { cycleHoldingIds, cyclePolicy, cycleViewFromLedger, readStateLedger } from './cycles';
import { nodeFromTable } from './dag';
import { readNodeTable } from './graph';
import { isExistingPath, messageOf } from './fs-helpers';
import { assertLedgerInitialized } from './initledger';
import { atomicWriteBytes, exclusiveCreateBytes, textBytes, utf8Text } from './jsonio';
import { launchPromptPath, nodeRunDocPath, nodeSpecPath, recordPaths } from './paths';
import type { RecordPaths } from './paths';
import { planNext, promptTextOf, pyList, short } from './planner';
import { pluginAssemblyOf, type PluginAssembly } from './plugins/assembly';
import { requiresBreakOf } from './plugins/declare';
import { declaredKnobSpecs, readingsOf } from './plugins/tables';
import type { PluginFolder } from './plugins/types';
import type { CycleRecord, NodeRecord } from './types';

/**
 * Dispatch preparation: the first half of `conductor.dispatch` — the material for one run, all of it
 * settled here.
 *
 * - **The prompt**: what dispatch hands to the session is one line of invocation
 *   (`/sw-conduct <node id> [pipeline]`, spelled byte for byte). Nothing comes after that line, and
 *   nothing may be padded in front of it: the node's mode, title and spec path are read by the session
 *   itself from the node record, and the closing command and the ticket shape belong to the skill being
 *   called — none of that is in the prompt. It lands in the matching
 *   `<record>/meta/launch/<line>/<node>/prompt.txt`, atomic write, whole file overwritten (idempotent).
 * - **The run doc**: this round's run document, landing in the node directory
 *   (`<record>/nodes/<node>/run.md`). Its sections follow the run.md reading — "what was done",
 *   "self-decisions", "known unresolved", "verified facts" are the four fixed sections; this
 *   preparation step fills in "verified facts" (the node's mode/weight, the spec's location and
 *   its `method:` line, this line's Policy/holding, and the settings readings), and the
 *   other three sections are left for this round's session to write. The verification tier is a
 *   code-engineering fact: it is spelled only while the kit's own switch reads on, so a general
 *   (`code = off`) workspace's facts name no code settings. Every word comes from records and
 *   the spec, nothing is improvised; the first preparation sets the document up by exclusive creation
 *   and later ones leave it alone (once written it belongs to the session), and a repeated preparation
 *   does not produce a second one.
 * - **The handoff template**: what this line wants, and which verdict words there are. The fields and
 *   verdict words follow the fixed shape (`handoff --form` prints: `deliverable` / `acceptance` /
 *   `touched`, verdicts `completed | failed | stopped`); nothing here prints a command line (this
 *   library has none), so the template is a piece of text handed back with the
 *   rest of the material and not landed on disk.
 * - **Only dispatch plans are accepted**: preparation reads a read-only plan first; when what the plan
 *   hands back is not a dispatch (the line has no node to pin, the sessions were all opened already, the
 *   ticket is not in yet), there is no material to prepare and it says so on the spot, writing not one
 *   byte. Pinning (`open_node`'s claim) and handing the request to the executor are the other two
 *   write-side steps and are not in this half of the action.
 *
 * The runtime export surface reaches this block through `conductor.prepare` (the material landed, no
 * session opened); `conductor.dispatch` is the same block behind its own gates, followed by the
 * executor and the claim — and it skips the block altogether when the prompt it would land is already
 * on disk, because then the pinning step landed it and there is nothing left to prepare.
 */
export interface PrepareOptions {
  /**
   * The home where the machine-layer settings land (`<home>/.superworker/config.json`). This machine's user home
   * directory by default; tests shut it into a temporary directory so the reading does not depend on the
   * real machine.
   */
  readonly homeDir?: string;
  /** The location of the plugin directory; `<root>/plugins` by default, one folder per plugin (the template's reading cell comes from here). */
  readonly pluginsDir?: string;
  /** Plugin folder names disabled by the caller. */
  readonly disabledPlugins?: readonly string[];
  /**
   * The plugin directory already assembled by the caller (the dispatch reads it for its gate before it gets
   * here): handed in, the same copy answers here and the folder is not read a second time in one dispatch.
   */
  readonly assembly?: PluginAssembly;
  /**
   * The harness this process is: the run doc's route line is read for the host the cell will open on, and
   * this is the fall-through when the record names none. Absent means the caller has not said, and the
   * route line then names no route rather than one belonging to another host.
   */
  readonly drivingHost?: string;
}

/** The material of one node in one dispatch: the prompt, the run doc and the handoff template, handed back together with their locations. */
export interface PreparedNode {
  readonly node_id: string;
  readonly node_title: string;
  readonly mode: NodeRecord['mode'];
  /** Where this node's prompt lands (`<record>/meta/launch/<line>/<node>/prompt.txt`). */
  readonly prompt: string;
  /** The one line to write into that file (the same spelling the plan hands back as `prompt_text`). */
  readonly prompt_text: string;
  /** Where the run doc lands (`<record>/nodes/<node>/run.md`). */
  readonly run_doc: string;
  /** The handoff template: what this line wants, and which verdict words there are (a text product, not landed on disk). */
  readonly handoff_template: string;
}

/** The material of one dispatch: which line, and one entry per node of it that is to be dispatched. */
export interface PreparedDispatch {
  readonly cycle: string;
  readonly nodes: readonly PreparedNode[];
}

/**
 * The field sheet of a handoff ticket: the three cells every ticket carries — `deliverable` /
 * `acceptance` / `touched` — then one `reading` cell per named slot, in declaration order (nothing
 * to measure means no `reading` cell). The one spelling of the sheet: `handoffTemplate` prints it
 * inside its `outputs:` line, and the `handoff --form` word prints the same bytes inside the `-o`
 * argument of the command line it shows.
 */
export function handoffFieldSheet(
  readings: ReadonlyArray<{ readonly key: string; readonly ask: string }> = [],
): string {
  return (
    '"deliverable":"<path to the thing this node is meant to produce>",' +
    '"acceptance":["<key acceptance point 1>","<key acceptance point 2>"],' +
    '"touched":["<files you changed under this node>"]' +
    (readings.length > 0
      ? ',"reading":{' +
        readings.map((slot) => `"${slot.key}":<${slot.ask !== '' ? slot.ask : slot.key}>`).join(',') +
        '}'
      : '')
  );
}

/**
 * The handoff template: the fields this line wants and the verdict words, as one block of text.
 *
 * The fields and verdict words follow the shape `handoff --form` prints, word for word (the three cells
 * `deliverable` / `acceptance` / `touched`, the verdicts `completed | failed | stopped`); nothing in
 * this library prints a command line (the engine has none), so the same sheet is written as text here
 * from the library's three
 * inputs (the verdict, a one-line account, the outputs object). `readings` are the cells this line is
 * configured to measure (a plugin-declared reading with `source: ticket`, whose declaring plugin may ask
 * this round — its own switch and every `requires` ancestor in force — and whose `when_knob` has a value
 * in force on the chain); when there are any, one more
 * cell `"reading"` is carried at the end in declaration order — nothing to measure means nobody reports a
 * number (`_reading_slots`: the question in the cell comes from the declaration's own `ask`, and the key
 * name is used when it states none).
 */
export function handoffTemplate(
  cycleId: string,
  nodeId?: string | null,
  readings: ReadonlyArray<{ readonly key: string; readonly ask: string }> = [],
): string {
  const outputs = handoffFieldSheet(readings);
  const who = nodeId ? ` (${nodeId})` : '';
  return (
    `the ticket this line (${cycleId}) asks for${who}:\n\n` +
    'status: completed | failed | stopped\n' +
    'summary: "<one-line summary>"\n' +
    `outputs: {${outputs}}\n`
  );
}

/**
 * The cells this line is configured to measure: the readings declared with `source: ticket` (only the
 * session that ran the verification can measure those), in declaration order, that pass two gates on
 * one resolved chain.
 *
 * - **The declaring plugin may ask this round.** The same judgment the plugin host's door makes, read
 *   off the chain instead of a live context: the declaring plugin's own switch is on, and every parent
 *   its `requires` names — transitively, with a visited set so a hand-written cycle costs one pass —
 *   is installed, usable, and on with its own switch. A workspace whose kit is off asks nobody to
 *   measure a code-engineering number: the slot's question would hang in a template no plugin of this
 *   line can judge, so `code = off` silences it with the rest.
 * - **The value is in force.** The `when_knob` gate reads the settings chain's one in-force rule
 *   (`config.ts` `knobInForce`): `off`, `0`, and an unstated value — no layer says anything and no
 *   factory default stands under it — all leave the slot out, because measuring it would be judged
 *   by no one.
 *
 * `chain` is the whole-chain reading the caller already resolved (a dispatch preparation reads the chain
 * once for all its slots): handed in, the chain is not read again here and only the named node's own layer
 * — the one layer that differs per slot — is laid on top (`withNodeLayer`); without it the whole chain is
 * read here, as before.
 */
export async function ticketReadings(
  root: string,
  folders: readonly PluginFolder[],
  options: {
    readonly homeDir?: string;
    readonly cycle: string;
    readonly node?: string;
    readonly chain?: Record<string, ConfigReading>;
  },
): Promise<Array<{ readonly key: string; readonly ask: string }>> {
  const entries = readingsOf(folders).filter((entry) => entry.source === 'ticket');
  if (entries.length === 0) return [];
  const byName = new Map(folders.map((folder) => [folder.name, folder] as const));
  // One chain answers both gates — the `when_knob` values and every switch the dependency walk reads —
  // so it is folded once here; a caller that hands its own copy in spares the second read.
  const declaredKnobs = declaredKnobSpecs(folders);
  const effective = options.chain === undefined
    ? await resolveConfig(root, {
        homeDir: options.homeDir,
        declaredKnobs,
        cycle: options.cycle,
        node: options.node,
      })
    : options.node === undefined
      ? options.chain
      : await withNodeLayer(root, options.chain, {
          homeDir: options.homeDir,
          declaredKnobs,
          node: options.node,
        });
  // The dependency answers are worked out once per plugin: the walk from one declaration visits every
  // ancestor it names, so two slots of one line do not walk the same chain twice.
  const holds = new Map<string, boolean>();
  // Push-line gate rule ≠ teaching-page supply rule (src/host/skills/provider.ts `foldersInForce`):
  // this walk asks every visited folder's own switch and gates on `usable` (which asks the disk);
  // the teaching page asks a folder's own switch only when another present plugin requires it, and
  // never asks the disk. Two rules on purpose — they keep their separate walks.
  const mayAsk = async (name: string): Promise<boolean> => {
    const known = holds.get(name);
    if (known !== undefined) return known;
    // The shared transitive walk (`requiresBreakOf`): a `requires` cycle hand-written into two
    // declarations ends after one pass, and the plugin itself is judged with its ancestors.
    const folder = byName.get(name);
    const answer = folder !== undefined && (await requiresBreakOf(folder, {
      folders: byName,
      knobOf: (key) => effective[key]?.value,
      includeSelf: true,
    })) === undefined;
    holds.set(name, answer);
    return answer;
  };
  const out: Array<{ key: string; ask: string }> = [];
  for (const entry of entries) {
    if (!(await mayAsk(entry.plugin))) continue;
    if (entry.whenKnob !== '') {
      // The one in-force rule the settings chain carries: `off` and `0` sleep a gate the same way
      // an unstated value does (`config.ts` `knobInForce`).
      if (!knobInForce(effective[entry.whenKnob]?.value)) continue;
    }
    out.push({ key: entry.key, ask: entry.ask });
  }
  return out;
}

/** The `method: <skill name>` line in the spec text; a missing or unreadable file has no such line to cite. */
async function readSpecMethod(specPath: string): Promise<string | null> {
  let text: string;
  try {
    text = utf8Text(await readFile(specPath));
  } catch {
    return null;
  }
  const match = /^[ \t]*method:[ \t]*(\S[^\r\n]*)$/m.exec(text);
  return match === null ? null : match[1]!.trim();
}

/**
 * The body of the run doc: four fixed sections, "verified facts" filled from the record readings, the
 * other three left for this round's session.
 *
 * **Nothing here restates a setting.** The values in force are the settings chain's to answer, and a
 * copy written into this document would be the second spelling of them: it carries no source layer,
 * so a stale copy and a live one are the same bytes, and the session reads it back beside the record
 * it could have asked. The section therefore carries what no command can answer — which node this is,
 * where its spec sits, which `method:` line it declares, and the line's own policy folded into one
 * sentence — and the reading a setting needs is asked of `config` by whoever needs it, in the scope
 * it is asked from.
 */
function buildRunDoc(input: {
  readonly cycle: CycleRecord;
  readonly node: NodeRecord | null;
  readonly nodeId: string;
  readonly specPath: string;
  readonly method: string | null;
  /** The width the chain answered for this line; the Policy line spells it with the folded set. */
  readonly parallel: number;
  /** What this line does when a node comes back not delivered, read off the chain. */
  readonly whenShelved: 'stop' | 'continue';
  /** The route the chain answered for this node's own host; the Policy line spells it beside the width, and its absence there means the host's own default decides. */
  readonly model: string | undefined;
  /** The thinking effort bound to that model, when the winning selection states one; its absence means the model's own default effort. */
  readonly effort: string | undefined;
}): string {
  const { cycle, node, nodeId, specPath, method } = input;
  const title = typeof node?.title === 'string' ? node.title : '';
  const mode = typeof node?.mode === 'string' ? node.mode : 'auto';
  const weight = node?.weight ?? 'standard';
  // The policy line is spelled like the Policy line of `cycle current`: defaults underneath, what was written
  // on the line laid on top, as `k=v, k=v` in the key order of the effective set. The width and the route
  // are laid on top for the same reason they are in `cycle current`: both take a wide layer, so neither is
  // part of the folded set.
  const policyText = Object.entries({
    ...cyclePolicy(cycle),
    when_shelved: input.whenShelved,
    parallel: input.parallel,
    ...(input.model === undefined
      ? {}
      : { model: input.model, ...(input.effort === undefined ? {} : { model_effort: input.effort }) }),
  })
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(', ');
  const holding = cycleHoldingIds(cycle).map(short);
  const lines = [
    `# run.md — node ${short(nodeId)} (cycle ${cycle.id}: ${title})`,
    '',
    '## What I did',
    '',
    '## Autonomous decisions',
    '',
    '## Known unresolved',
    '',
    '## Facts checked',
    '',
    `- node: ${short(nodeId)} (mode=${mode}, weight=${weight})`,
    `- spec: ${specPath}`,
    ...(method === null ? [] : [`- method: ${method}`]),
    `- cycle ${cycle.id}: Policy: ${policyText}, ` +
      `holding=${pyList(holding)}`,
  ];
  return `${lines.join('\n')}\n`;
}

/**
 * The read-only eligibility one dispatch is judged by before any material lands: the plan must hand
 * back a dispatch, and the named node must be on its list. This is the exact block
 * {@link prepareDispatch} refuses with — the read the real dispatch runs through its preparation —
 * handed back as a reading instead of a throw, so a rehearsal (`dispatchPreview`) and a caller can
 * ask "would this dispatch run right now" and name the refusal without writing a byte.
 */
export interface DispatchReadiness {
  /** The plan hands this node back as a dispatch: material may be prepared and a session opened. */
  readonly ready: boolean;
  /** When not ready: the refusal sentence the real dispatch raises (the same words the preparation throws). */
  readonly reason?: string;
}

/**
 * The one plan read and slot pick a preparation runs, shared by the preparation itself and the
 * readiness reading above: the dispatch plan, narrowed to the named node (the whole list when none
 * is named). Its two refusals are the preparation's own sentences — a plan that is not a dispatch,
 * and a node that is not on the one it names.
 */
async function dispatchPlanSlots(
  root: string,
  target: ConductorTarget,
  options: PrepareOptions,
): Promise<{ plan: DispatchPlan; slots: readonly PlanNodeEntry[] }> {
  const folders = await (
    options.assembly ?? pluginAssemblyOf(root, options.pluginsDir, undefined, options.disabledPlugins)
  ).folders();
  // One reading of the whole settings chain for the plan's width and stop policy, exactly the way
  // the preparation reads it — the same chain the slots below are judged on.
  const declaredKnobs = declaredKnobSpecs(folders);
  const earlyChain =
    target.cycle === undefined || target.cycle === null
      ? null
      : await resolveConfig(root, {
          homeDir: options.homeDir,
          declaredKnobs,
          cycle: target.cycle,
        });
  const plan = await planNext(root, { cycle: target.cycle }, {
    homeDir: options.homeDir,
    ...(earlyChain === null || typeof earlyChain['parallel']?.value !== 'number'
      ? {}
      : { parallel: earlyChain['parallel']!.value }),
    ...(earlyChain === null
      ? {}
      : { whenShelved: earlyChain['when_shelved']?.value === 'continue' ? 'continue' : 'stop' }),
  });
  if (plan.action !== 'dispatch') {
    throw new Error(
      `the preparation of conductor.dispatch only accepts a dispatch plan; the plan hands back ${plan.action} right now. ` +
        'Read the answer of conductor.next first: the line has to have pinned nodes and no session opened yet, ' +
        'and only then is there material to prepare.',
    );
  }
  const slots =
    target.node === undefined || target.node === null
      ? plan.nodes
      : plan.nodes.filter((entry) => entry.node_id === target.node);
  if (slots.length === 0) {
    throw new Error(
      `node ${JSON.stringify(String(target.node))} is not on the list of this dispatch: it is not on the ` +
        'dispatch cell the plan names (not in hand, its session was already opened, or its handoff ticket ' +
        'is already in).',
    );
  }
  return { plan, slots };
}

/**
 * The readiness reading of one dispatch: the eligibility block
 * ({@link dispatchPlanSlots}) run as a question instead of a refusal. `ready: false` carries the
 * real dispatch's own refusal sentence in `reason` — the same words the preparation throws — so a
 * rehearsal can report the block and a caller can read it without catching anything.
 */
export async function dispatchReadinessOf(
  root: string,
  target: ConductorTarget = {},
  options: PrepareOptions = {},
): Promise<DispatchReadiness> {
  try {
    await dispatchPlanSlots(root, target, options);
    return { ready: true };
  } catch (error) {
    return { ready: false, reason: messageOf(error) };
  }
}

/**
 * Prepare the material of one dispatch. It reads a read-only plan first: only when the plan hands back a
 * dispatch does it land the prompt of every node in hand that has no session open yet at that prompt's
 * location (atomic write, the same bytes on a repeated preparation, no second copy), set up this round's run
 * doc in the node directory (the first preparation writes it, and once written it belongs to the session),
 * and hand the handoff template back with the material. When the plan hands back something other than a
 * dispatch it says so on the spot with nothing written — read `conductor.next`'s answer first.
 */
export async function prepareDispatch(
  root: string,
  target: ConductorTarget = {},
  options: PrepareOptions = {},
): Promise<PreparedDispatch> {
  const paths: RecordPaths = recordPaths(root);
  // The plan and its slots come off the one shared read (`dispatchPlanSlots`), so the eligibility
  // the rehearsal asks is byte-for-byte the eligibility this preparation enforces; the template's
  // reading cells and the knobs they gate on come from the same plugin folder set afterwards.
  const { plan, slots } = await dispatchPlanSlots(root, target, options);
  const folders = await (
    options.assembly ?? pluginAssemblyOf(root, options.pluginsDir, undefined, options.disabledPlugins)
  ).folders();
  const declaredKnobs = declaredKnobSpecs(folders);
  assertLedgerInitialized(paths);
  // The records are read once for the whole preparation: the line comes off the account read here
  // (`cycleViewFromLedger`), and every slot's node record comes off one table (`nodeFromTable`) —
  // no re-reading of state.json per line or of ideas.json per slot on top of what the plan read.
  const { nodes } = await readNodeTable(paths);
  const cycle = cycleViewFromLedger(paths, await readStateLedger(paths), plan.cycle);
  const chain = await resolveConfig(root, {
    homeDir: options.homeDir,
    declaredKnobs,
    cycle: plan.cycle,
  });
  const prepared: PreparedNode[] = [];
  for (const entry of slots) {
    const record = nodeFromTable(nodes, entry.node_id);
    const specPath = nodeSpecPath(paths, entry.node_id);
    const method = await readSpecMethod(specPath);
    const nodeChain = await withNodeLayer(root, chain, {
      homeDir: options.homeDir,
      declaredKnobs,
      node: entry.node_id,
    });
    // The selection is the one this node's own host serves: the cell is a host-keyed map of bound
    // selections, so the line is read for that host and says nothing when the map names none for it.
    // The effort rides only while bound — an entry without one spells the model's default.
    const selection = selectionForHostOf(
      nodeChain['model']?.value,
      typeof nodeChain['host']?.value === 'string' && nodeChain['host']!.value !== ''
        ? (nodeChain['host']!.value as string)
        : options.drivingHost,
      options.drivingHost,
    );
    const doc = buildRunDoc({
      cycle,
      node: record,
      nodeId: entry.node_id,
      specPath,
      method,
      whenShelved: nodeChain['when_shelved']?.value === 'continue' ? 'continue' : 'stop',
      parallel: typeof nodeChain['parallel']?.value === 'number' ? nodeChain['parallel']!.value : 1,
      model: selection?.model,
      effort: selection?.effort,
    });
    // The run doc: exclusive creation — the first preparation lands it whole; one already on disk
    // (the session is writing into it) is refused with Node's own EEXIST and stays as it is, not
    // touched by one byte. That "already there" is the one disk answer this step folds away: the
    // doc, once written, belongs to the session, and no later preparation overwrites it.
    const runDocPath = nodeRunDocPath(paths, entry.node_id);
    try {
      await exclusiveCreateBytes(runDocPath, textBytes(doc));
    } catch (error) {
      if (!isExistingPath(error)) throw error;
    }
    // The prompt: the "waiting to be picked up" marker of the dispatch material, overwritten as a whole file on every preparation (the same bytes, idempotent).
    const promptPath = launchPromptPath(paths, plan.cycle, entry.node_id);
    await atomicWriteBytes(promptPath, textBytes(promptTextOf(entry.node_id)));
    const readings = await ticketReadings(root, folders, {
      homeDir: options.homeDir,
      cycle: plan.cycle,
      chain: nodeChain,
    });
    prepared.push({
      node_id: entry.node_id,
      node_title: entry.node_title,
      mode: entry.mode,
      prompt: promptPath,
      prompt_text: entry.prompt_text,
      run_doc: runDocPath,
      handoff_template: handoffTemplate(plan.cycle, entry.node_id, readings),
    });
  }
  return { cycle: plan.cycle, nodes: prepared };
}
