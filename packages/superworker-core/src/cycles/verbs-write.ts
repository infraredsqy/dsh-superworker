import { join } from 'node:path';
import { nowSeconds } from '../clock.ts';
import { rmDirWithRetry, unlinkWithRetry } from '../fs-helpers.ts';
import { normalizeWordList, readNodeTable, resolveNodeId, short } from '../graph.ts';
import type {
  CycleCreateInput,
  CyclePolicySet,
  CyclePolicyValue,
  CycleStartInput,
  CyclesNamespace,
} from '../ledger.ts';
import { launchDir, routeSessionPath } from '../paths.ts';
import { cycleHoldingIds, cycleRecordOrRefuse } from '../state.ts';
import type { CyclePolicies, CycleRecord } from '../types.ts';
import type { CycleContext } from './context.ts';
import {
  cycleArchived,
  cycleNodesOf,
  cycleParallel,
  deliveredNodeRefusal,
  isSafeCycleSegment,
  policyValueForRecord,
  setHolding,
  setNodes,
  viewOf,
} from './record.ts';

type LineWriteVerbs = Pick<
  CyclesNamespace,
  'create' | 'start' | 'attach' | 'pause' | 'resume' | 'remove' | 'rename' | 'setPolicy'
>;

/** The line-account write verbs: setting up, starting, coloring, pause, removal, rename and policy writes. */
export function cycleWriteVerbs(ctx: CycleContext): LineWriteVerbs {
  const { paths } = ctx;

  return {
    async create(input: CycleCreateInput): Promise<CycleRecord> {
      return ctx.mutate(async (ledger) => {
        const entry = viewOf(ctx.createEntry(ledger, input, nowSeconds()));
        await ctx.writeState(ledger);
        return entry;
      });
    },

    async start(input: CycleStartInput): Promise<CycleRecord> {
      return ctx.mutate(async (ledger) => {
        // Coloring happens before the account is written (under the same lock): the nodes the starting
        // line colors and pins are resolved against the graph's one reading of ideas.json, so an unknown
        // id is refused the same way here as on every other verb.
        // The one normalization of an id list (`normalizeWordList`): a padded spelling reads as the
        // graph's id, empties drop, duplicates land once — the same reading the subgraph's write and
        // read share.
        const wanted = normalizeWordList(
          typeof input.nodes === 'string' ? [input.nodes] : (input.nodes ?? []),
        );
        if (wanted.length === 0) {
          throw new Error(
            'ledger.cycles.start colors and pins the opening nodes: pass `nodes` (the ids to color ' +
              'into this line, or refs resolved on the graph). To set a line up without pinning, use ' +
              '`create`, then color work in with `attach` / the graph\'s `cycle` cell.',
          );
        }
        // parallel lands in the parallel slot of this line's policy layer: a positive integer lands on disk, off/null leaves the slot unset (the chain answers).
        let stated: number | null = null;
        if (input.parallel !== undefined && input.parallel !== null) {
          const parsed = policyValueForRecord('parallel', input.parallel);
          stated = parsed === null ? null : (parsed as number);
        }
        // The opening pin reads the width off the wide layers alone: the line's own slot is being created here, so no line layer exists to read.
        const cap = stated ?? (await cycleParallel(ctx.root, { homeDir: ctx.options.homeDir }));

        const { nodes } = await readNodeTable(paths);
        const keys = wanted.map((node) => resolveNodeId(node, nodes));
        // A delivered node cannot enter the subgraph here either: the same judgement `attach` makes,
        // made before the line exists — a start that names finished work colors nothing and creates
        // nothing.
        for (const key of keys) {
          const row = nodes[key]!;
          if ((row.status ?? 'todo') === 'completed') {
            throw deliveredNodeRefusal(String(input.id), key);
          }
          ctx.refuseColorConflict(ledger, null, key);
        }

        const now = nowSeconds();
        const entry = ctx.createEntry(ledger, input, now);
        if (stated !== null) {
          // The policies key is a cell added later: when the key is missing it lands at the end of this record, with the same byte order as the record writer.
          const policies: CyclePolicies = (entry.policies ?? {}) as CyclePolicies;
          policies.parallel = stated;
          entry.policies = policies;
        }
        setNodes(entry, keys);
        const busy = ctx.nodesHeldElsewhere(ledger, null);
        const ranked = ctx.rankedReadyNodes(nodes, busy, keys).slice(0, cap);
        if (ranked.length === 0) {
          throw new Error(
            `cycle "${entry.id}": none of its opening nodes is ready yet (each must be todo with ` +
              'every dependency delivered, and held by no other line). Color in the nodes whose ' +
              'dependencies are delivered, or deliver the blockers first.',
          );
        }
        setHolding(
          entry,
          ranked.map((uid) => ({ id: uid, since: entry.created_at })),
        );
        ledger.data['current'] = entry.id;
        await ctx.writeState(ledger);
        return viewOf(entry);
      });
    },

    /**
     * Color nodes into one line's subgraph — the word `cycle add` answers to. Explicit ownership is
     * the one path to scheduling: an unassigned node taken in here becomes this line's to run, and
     * coloring unfinished work into an archived line is the explicit un-archive. The whole batch is
     * one write: every id is resolved and judged first, and a refusal colors nothing.
     */
    async attach(id: string, nodes: string | readonly string[]): Promise<CycleRecord> {
      // The one normalization of an id list (`normalizeWordList`), as `start` and the read side use it.
      const wanted = normalizeWordList(typeof nodes === 'string' ? [nodes] : nodes);
      if (wanted.length === 0) {
        throw new Error('attach needs at least one node id; nothing was changed.');
      }
      return ctx.mutate(async (ledger) => {
        const record = cycleRecordOrRefuse(paths, ledger, id);
        const { nodes: graph } = await readNodeTable(paths);
        const keys = wanted.map((node) => resolveNodeId(node, graph));
        for (const key of keys) {
          const row = graph[key]!;
          if ((row.status ?? 'todo') === 'completed') {
            throw deliveredNodeRefusal(String(record.id), key);
          }
          ctx.refuseColorConflict(ledger, id, key);
        }
        setNodes(record, [...cycleNodesOf(record), ...keys]);
        record.updated_at = nowSeconds();
        await ctx.writeState(ledger);
        return viewOf(record);
      });
    },

    /** Put one line on pause: the explicit bit that stops it claiming and opening anything new (what it holds keeps settling). Idempotent. */
    async pause(id: string): Promise<CycleRecord> {
      return ctx.mutate(async (ledger) => {
        const record = cycleRecordOrRefuse(paths, ledger, id);
        if (record.paused !== true) {
          record.paused = true;
          record.updated_at = nowSeconds();
          await ctx.writeState(ledger);
        }
        return viewOf(record);
      });
    },

    /** Take one line off pause: the bit comes off the record, and nothing else moves. Idempotent. */
    async resume(id: string): Promise<CycleRecord> {
      return ctx.mutate(async (ledger) => {
        const record = cycleRecordOrRefuse(paths, ledger, id);
        if (record.paused === true) {
          delete record.paused;
          record.updated_at = nowSeconds();
          await ctx.writeState(ledger);
        }
        return viewOf(record);
      });
    },

    async remove(ids: string | readonly string[]): Promise<CycleRecord[]> {
      // The one normalization of an id list (`normalizeWordList`), dedupe included: the same list
      // `start`, `attach` and `hold` read.
      const wanted = normalizeWordList(typeof ids === 'string' ? [ids] : ids);
      if (wanted.length === 0) {
        throw new Error('remove needs at least one cycle id; nothing was changed.');
      }
      return ctx.mutate(async (ledger) => {
        const { nodes: graph } = await readNodeTable(paths);
        const targets: CycleRecord[] = [];
        for (const id of wanted) {
          const record = cycleRecordOrRefuse(paths, ledger, id);
          const held = cycleHoldingIds(record);
          if (held.length > 0) {
            throw new Error(
              `cycle "${id}" is currently holding ${held.map(short).join(', ')} ` +
                '-- close or drop its claims first; nothing was changed.',
            );
          }
          const path = Array.isArray(record.path) ? record.path : [];
          if (path.length > 0) {
            throw new Error(
              `cycle "${id}" has walked ${path.length} step(s) (history cannot be removed); nothing was changed.`,
            );
          }
          if (cycleArchived(record, graph)) {
            throw new Error(
              `cycle "${id}" is archived (a milestone cannot be removed); nothing was changed.`,
            );
          }
          targets.push(record);
        }
        const removed = targets.map((record) => viewOf(record));
        const targetSet = new Set(wanted);
        for (let index = ledger.cycles.length - 1; index >= 0; index -= 1) {
          const id = ledger.cycles[index]?.id;
          if (typeof id === 'string' && targetSet.has(id)) {
            ledger.cycles.splice(index, 1);
          }
        }
        if (typeof ledger.data['current'] === 'string' && targetSet.has(ledger.data['current'])) {
          delete ledger.data['current'];
        }
        await ctx.writeState(ledger);
        // The sidecar sweep rides a removal that has already landed: signals, launch papers and the
        // route note are machine-local leftovers of a line the ledger no longer knows, so a sweep the
        // disk refuses here (a brief Windows standoff past the retry cadence) folds away instead of
        // reporting a failed removal over a settled account. Each step still retries first; what
        // stays behind is inert — nothing reads a removed line's sidecars — and the next attempt or
        // a hand takes it.
        for (const id of wanted) {
          if (!isSafeCycleSegment(id)) continue;
          // Each cleanup runs in its own guard so a failure on one leftover never skips the rest.
          for (const remove of [
            () => rmDirWithRetry(join(paths.signalsDir, id)),
            () => rmDirWithRetry(launchDir(paths, id)),
            () => unlinkWithRetry(routeSessionPath(paths, id)),
          ]) {
            try {
              await remove();
            } catch {
              // The removal itself has succeeded; the leftover is nobody's input any more.
            }
          }
        }
        return removed;
      });
    },

    async rename(id: string, title: string): Promise<CycleRecord> {
      return ctx.mutate(async (ledger) => {
        const record = cycleRecordOrRefuse(paths, ledger, id);
        record.title = title;
        record.updated_at = nowSeconds();
        await ctx.writeState(ledger);
        return viewOf(record);
      });
    },

    async setPolicy(id: string, key: string, value: CyclePolicyValue): Promise<CyclePolicySet> {
      return ctx.mutate(async (ledger) => {
        const record = cycleRecordOrRefuse(paths, ledger, id);
        const stored = policyValueForRecord(key, value);
        const policies: CyclePolicies = (record.policies ?? {}) as CyclePolicies;
        if (stored === null) delete policies[key];
        else policies[key] = stored;
        record.policies = policies;
        record.updated_at = nowSeconds();
        await ctx.writeState(ledger);
        return ctx.policySetOf(record, id);
      });
    },
  };
}
