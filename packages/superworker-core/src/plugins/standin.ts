import { join } from 'node:path';
import type { ConfigValue } from '../config';
import { projectRootOf } from '../paths';
import { cellOf, floorCell, group, isKnownKind, servedSources, wordsCell } from './cells';
import { crossesLine, maintenanceSpecText } from './context';
import { pluginBase } from './base';
import type { PluginContext, PluginDeclaration, PluginInsertTarget, PluginMaintenanceWords } from './types';

/**
 * doctor's stand-in context: the scene used when the implementation a declaration names is really asked once — a
 * temporary project, a stand-in line, an empty graph. A knob the declaration configured takes the
 * first usable value of its kind (number / integer / count take 1, word takes its first word, switch takes on); a declared
 * reading whose source the core or the declaration itself can supply is given 1; every other reading honestly
 * answers "none this round".
 *
 * The cells are read the way every other reader of a declaration reads them (`cells.ts`): a knob cell, its kind
 * and its `values` list, and the core's own reading sources (whatever they are this round) — the stand-in only
 * decides what value to put into the cell it was shown. A second reading of "what a knob cell is" would stop
 * following the registry the day the core adds a kind or a reading source.
 *
 * **No subprocess, not one byte written.** capture answers empty text, run answers that it ran (the stand-in
 * is there to answer the contract's shape, never to carry a command out), and spec_path only says
 * the spelling of the location. Validation uses it to judge whether an implementation keeps the contract, never to
 * change the graph or open a session.
 */
export function standInContext(decl: PluginDeclaration, project: string): PluginContext {
  const knobs = group(decl, 'knobs');
  const readings = group(decl, 'readings');

  const values = new Map<string, ConfigValue>();
  for (const [key, raw] of Object.entries(knobs)) {
    const cell = cellOf(raw);
    if (cell === null || Object.keys(cell).length === 0) continue;
    values.set(key, cellValue(cell));
  }
  // The stand-in values of readings: a source the core serves, or one the declaration claims
  // acceptably (the one list `readingsOf` draws on — `servedSources`), is given 1, and the rest
  // answer "none". A claim the registry does not accept is not served here either.
  const served = new Set(servedSources(decl));
  const numbers = new Map<string, number>();
  for (const [key, raw] of Object.entries(readings)) {
    const source = cellOf(raw)?.source;
    if (typeof source === 'string' && served.has(source)) numbers.set(key, 1);
  }

  const cycle: Record<string, unknown> = {
    id: 'validator',
    title: "the validator's stand-in line",
    status: 'active',
  };

  return {
    root: project,
    cycle,
    nodeId: null,
    sig: {},
    dag: { nodes: {} },
    target: null as PluginInsertTarget | null,
    // The one resolution, and the very function a real context hands in — not a rule of the
    // stand-in's own. It is not a constant answer: asked, it stats `.git` under the start it is given,
    // so a door that calls it reads disk and is answered about the directory it named.
    projectRootOf,
    knob: (name: string) => Promise.resolve(values.get(name) ?? null),
    reading: (key: string) => Promise.resolve(numbers.get(key) ?? null),
    nodesInsertedBy: () => [],
    // The judgement cells are the very functions a real context hands in — the one comparison and
    // the one spec skeleton, not a stand-in reading of either; the landing path follows the
    // stand-in's own `specPath` spelling.
    crossesLine,
    maintenanceSpec: (nodeId: string, words: PluginMaintenanceWords): string =>
      maintenanceSpecText(words, join(project, 'stand-in', `${nodeId}.md`)),
    capture: () => Promise.resolve(''),
    run: () => Promise.resolve(true),
    specPath: (nodeId: string) => join(project, 'stand-in', `${nodeId}.md`),
    // The record base is machinery, not a door: it carries no scene and acts on nothing by itself,
    // so the stand-in hands the same stateless foundation a real context hands.
    base: pluginBase(),
  };
}

/** The stand-in value of one declared cell: the first value this kind of cell allows (the cell itself says which kind it is), lifted to the count's own floor when it states one. */
function cellValue(cell: Record<string, unknown>): ConfigValue {
  const kind = cell.kind;
  if (!isKnownKind(kind)) return 'on';
  if (kind === 'number' || kind === 'integer') return 1;
  if (kind === 'count') return floorCell(cell.floor) ?? 1;
  if (kind === 'word') {
    const words = wordsCell(cell.values);
    if (words !== undefined) return words[0]!;
  }
  return 'on';
}
