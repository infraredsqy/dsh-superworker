/**
 * The invariants of the settings chain: five-layer resolution (the narrower wins, every layer
 * traceable to its source), the kinds of value and their refusals, the layer a write names (there is
 * no default layer), where each layer's file lands and what a write keeps, the directory a verb
 * works in, which layers each knob accepts, the declaration gate on defaults, and how tight the read
 * side is (only a layer the caller names wrongly and a file that cannot be parsed stop a reading).
 * Everything happens in a temp dir, with home always walled into a temp project root (`<root>/_home`),
 * so the real machine's `~/.superworker` keeps every byte.
 *
 * Plugin knobs come in through the merging point of the settings list: either the table a caller read for
 * itself (`declaredKnobs`, the seam the theme files here use) or the reader the handle carries, which
 * goes to the project's own plugin folder when the verb asks (`declaredKnobsOf`). That second seam pins the
 * rules "the list of a handle opened by `open` carries the declared knobs, and the project layer and the line
 * layer written under them are read back", alongside "built-ins take the two wide layers, declared knobs take
 * the whole chain, a declaration may narrow its own, the engine's own declarations carry a non-null default
 * (a plugin cell may state none)".
 */

/* Not a test file: the runner only picks up `*.test.ts` under `tests/`, so the theme files beside this
 * one import these fixtures instead of the runner collecting them. */
import { afterEach } from 'vitest';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConfigNamespace, type ConfigLayer, type ConfigNamespace, type KnobSpec } from '../../src/config';
import { open } from '../../src/open';
import { cycleRecordSkeleton, STAGED_STAMP } from '../helpers/plugin-lab';
import { makeTempRoots } from '../helpers/temp-roots';

/** The shipped plugin set (this package's own `plugins/`), scanned in place: the three knob names the completion check lists are declared there. */
export const SHIPPED = fileURLToPath(new URL('../../plugins', import.meta.url));

/** A stand-in for a plugin declaration: one number on the whole chain, one narrowed to the project layer, one switch, one with no factory value at all, one count (0 = never, unlimited = no bound). */
export const DECLARED: Record<string, KnobSpec> = {
  proj_depth: { kind: 'number', default: 6, summary: 'declared knob that walks the whole chain' },
  narrow_limit: { kind: 'number', layers: ['project'], default: 1, summary: 'declared knob narrowed to the project layer' },
  sandbox_on: { kind: 'switch', default: 'on', summary: 'declared switch knob' },
  sandbox_number: { kind: 'number', default: null, summary: 'declared number with no factory value (the plugin door)' },
  cap_rounds: { kind: 'count', default: 1, summary: 'declared count knob: a whole number 0 and up, or the word unlimited' },
};

export interface Project {
  root: string;
  home: string;
  config: ConfigNamespace;
}

const roots = makeTempRoots();

/** Temp project root + init gate + home walled inside that root; declared knobs merged in as needed. Init reads the machine layer from the walled home too, so the starter preset it lands is this test's own answer, never the real machine's. Every root laid down here is remembered for the theme file's `afterEach` (`cleanupProjects` below) to take away. */
export async function makeProject(declared?: Record<string, KnobSpec>): Promise<Project> {
  const root = roots.make('superworker-config-');
  const home = join(root, '_home');
  mkdirSync(home, { recursive: true });
  await open(root).ledger.init({ homeDir: home });
  const config = createConfigNamespace(root, { homeDir: home, declaredKnobs: declared });
  return { root, home, config };
}

/** Install the one `afterEach` a theme file needs (call it once at the top): every project root `makeProject` laid down in the case is taken away — the temp-roots convention, the EPERM retry included. A root a case makes for itself (a plain `mkdtempSync`) still goes through `cleanup` by hand. */
export function cleanupProjects(): void {
  afterEach(() => roots.cleanup());
}

/** Take one hand-made root away: the suite's EPERM convention (`maxRetries`), the same one the temp-roots cleanup carries. */
export function cleanup(root: string): void {
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}

/** The one state.json writer behind the three seed… functions: the table written wholesale (init's
 * empty one replaced), one skeleton record per line (`cycleRecordSkeleton`), `holding` already in
 * its final on-disk shape — the seeds spell the shapes (empty, object entries, bare ids). */
function seedCycles(root: string, cycles: Array<{ id: string; holding: unknown }>): void {
  const records = cycles.map(({ id, holding }) => cycleRecordSkeleton(id, holding));
  writeFileSync(join(root, '.superworker', 'state.json'), JSON.stringify({ cycles: records }, null, 2), 'utf8');
}

/** Lay a minimal cycle down in state.json (the target for cycle-layer writes and reads). */
export function seedCycle(root: string, cycleId: string): void {
  seedCycles(root, [{ id: cycleId, holding: [] }]);
}

/** Lay lines down in state.json with their claim lists (`holding`): a node read takes its line layer from here. */
export function seedHoldingCycles(root: string, cycles: Array<{ id: string; holding: string[] }>): void {
  seedCycles(root, cycles.map((cycle) => ({ id: cycle.id, holding: cycle.holding.map((node) => ({ id: node, since: STAGED_STAMP })) })));
}

/** A node's own settings layer, written by hand: the internal whole-chain entry (`resolveConfig`) reads the file as it is, without consulting the graph. */
export function seedNodeLayer(root: string, nodeId: string, values: Record<string, unknown>): void {
  const dir = join(root, '.superworker', 'nodes', nodeId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'config.json'), JSON.stringify(values, null, 2), 'utf8');
}

/** The same lines, with `holding` written in the old bare-id-string shape: both on-disk shapes read as a claim list. */
export function seedBareHoldingCycles(root: string, cycles: Array<{ id: string; holding: string[] }>): void {
  seedCycles(root, cycles.map((cycle) => ({ id: cycle.id, holding: [...cycle.holding] })));
}

/** The project layer file verbatim (LF folded), used to pin the write shape. */
export function projectConfigText(root: string): string {
  return readFileSync(join(root, '.superworker', 'config.json'), 'utf8').replace(/\r\n/g, '\n');
}

/** The machine-wide layer file verbatim (LF folded). */
export function homeConfigText(home: string): string {
  return readFileSync(join(home, '.superworker', 'config.json'), 'utf8').replace(/\r\n/g, '\n');
}

export function seedProjectConfig(root: string, text: string): void {
  writeFileSync(join(root, '.superworker', 'config.json'), text, 'utf8');
}

/** The catch-helpers live in the shared home beside the rest of the suite: `tests/helpers/rejection.ts`. */
export { rejection, thrownBy } from '../helpers/rejection';

/** The missing layer, in the shape the type wants: the refusal is a runtime rule, not only a type rule. */
export const NO_LAYER = undefined as unknown as ConfigLayer;
