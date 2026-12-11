import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { warningsOf } from '../src/conductor';
import { SimulatedExecutor } from '../src/executor';
import { isRecordError } from '../src/errors';
import { open } from '../src/open';
import { makeLab } from './helpers/plugin-lab';

/**
 * The four-step settle timing and the derived states it feeds: the close seam under the lock, the
 * drain seam behind it, the derived archive, and the gates the archive and the pause bit close.
 * Also the readings an old ledger must keep answering: a line with no `nodes` key that has walked
 * everything reads as archived and never drains, and a legacy `status` / `tags` cell is ignored.
 *
 * What is locked is the criterion, not the wording: which seam is asked when, what state the line
 * reads as afterwards, and which door refuses until what.
 */

/** How many times each path was read through `fs/promises.readFile` (the mock only counts; it delegates). */
const readFileProbe = vi.hoisted(() => ({ counts: new Map<string, number>() }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const realReadFile = actual.readFile as (path: string, options?: unknown) => Promise<Uint8Array>;
  return {
    ...actual,
    readFile: async (path: string, options?: unknown) => {
      const key = String(path);
      readFileProbe.counts.set(key, (readFileProbe.counts.get(key) ?? 0) + 1);
      return realReadFile(path, options);
    },
  };
});

/** A ticket of one cell, laid down the way the handoff verb would. */
function putSignal(root: string, cycle: string, node: string, status = 'completed'): void {
  const path = join(root, '.superworker', 'signals', cycle, `${node}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    JSON.stringify(
      { cycle, node, status, summary: 'done', outputs: {}, timestamp: '2026-01-01T00:00:03Z' },
      null,
      2,
    ),
    'utf8',
  );
}

/** The titles on the graph. */
async function titlesOf(lab: ReturnType<typeof makeLab>): Promise<string[]> {
  return (await lab.superworker.ledger.dag.list()).map((row) => row.title);
}

describe('the settle four steps: close inserts first, the drain seam behind them, the archive last', () => {
  it('a close insert re-opens the subgraph: the drain seam is not asked this round, and the line is not archived', async () => {
    const lab = makeLab('superworker-drain-');
    try {
      await lab.superworker.ledger.init();
      const node = (await lab.superworker.ledger.dag.add({ title: 'the only work' })).id;
      // A new-shape line: the subgraph is explicit.
      const line = await lab.superworker.ledger.cycles.start({ id: 'c1', nodes: [node] });
      expect(line.nodes).toEqual([node]);
      await lab.superworker.conductor.handoff({ cycle: 'c1', node, status: 'completed', summary: 'done' });
      // The close seam inserts (and colors into the line); the drain seam must never be asked.
      lab.plugin('inserts', {
        name: 'inserts',
        summary: 'inserts at the close',
        timing: 'close',
        action: 'insert',
      }, {
        'impl.mjs': 'export function offer() { return { title: "close insert", spec_of: () => "s" }; }\n',
      });
      lab.plugin('drain', {
        name: 'drain',
        summary: 'inserts when the subgraph drains',
        timing: 'cycle_drain',
        action: 'insert',
      }, {
        'impl.mjs': 'export function offer() { return { title: "drain insert", spec_of: () => "s" }; }\n',
      });
      await lab.superworker.conductor.close({ cycle: 'c1', node });
      const titles = await titlesOf(lab);
      expect(titles).toContain('close insert');
      expect(titles).not.toContain('drain insert');
      // The close insert colored into this line: the node is the line's work (its `nodes` list, and
      // the claim the close's own pinning took), and the derived reading is a live line — the plan
      // answers for the inserted work, which only an unarchived line can.
      const closeRow = (await lab.superworker.ledger.dag.list()).find((row) => row.title === 'close insert')!;
      const shown = await lab.superworker.ledger.cycles.show('c1');
      expect(shown.nodes).toContain(closeRow.id);
      expect(shown.holding.map((item) => item.id)).toEqual([closeRow.id]);
      const plan = await lab.superworker.conductor.next({ cycle: 'c1' });
      expect(plan.action).toBe('dispatch');
      if (plan.action === 'dispatch') expect(plan.nodes.map((cell) => cell.node_id)).toEqual([closeRow.id]);
    } finally {
      lab.cleanup();
    }
  });

  it('an insertion that lands on the graph and fails right after still ends the round: the drain seam is not asked', async () => {
    const lab = makeLab('superworker-half-insert-');
    try {
      await lab.superworker.ledger.init();
      const node = (await lab.superworker.ledger.dag.add({ title: 'the only work' })).id;
      await lab.superworker.ledger.cycles.start({ id: 'c1', nodes: [node] });
      await lab.superworker.conductor.handoff({ cycle: 'c1', node, status: 'completed', summary: 'done' });
      // The close seam's `spec_of` explodes on its second call — after `dag.add` has landed the
      // node, before the spec text is written: a half-landed insertion (on the graph, no spec, no
      // edges). The failure folds to a WARNING, but the node is on the graph all the same, so the
      // count must see it and step 3 must never run.
      lab.plugin('half', {
        name: 'half',
        summary: 'inserts, then explodes writing the spec',
        timing: 'close',
        action: 'insert',
      }, {
        'impl.mjs': [
          'let calls = 0;',
          'export function offer() {',
          '  return {',
          '    title: "half insert",',
          '    spec_of: () => {',
          '      calls += 1;',
          '      if (calls > 1) throw new Error("spec write exploded");',
          '      return "text";',
          '    },',
          '  };',
          '}',
        ].join('\n'),
      });
      lab.plugin('drain', {
        name: 'drain',
        summary: 'inserts when the subgraph drains',
        timing: 'cycle_drain',
        action: 'insert',
      }, {
        'impl.mjs': 'export function offer() { return { title: "drain insert", spec_of: () => "s" }; }\n',
      });
      const closed = await lab.superworker.conductor.close({ cycle: 'c1', node });
      // The half node is on the graph (the insertion happened) and the failure is a WARNING only.
      expect(await titlesOf(lab)).toContain('half insert');
      expect(warningsOf(closed).join('\n')).toContain('plugin half failed');
      // And the drain seam was never asked: the insertion re-opened the subgraph, whatever its
      // later steps did.
      expect(await titlesOf(lab)).not.toContain('drain insert');
      // The aftermath: the landed node colored into the line anyway — it is this line's work, and
      // the line does not read archived (the close's own pinning claimed it: the answer is dispatch).
      const halfRow = (await lab.superworker.ledger.dag.list()).find((row) => row.title === 'half insert')!;
      const shown = await lab.superworker.ledger.cycles.show('c1');
      expect(shown.nodes).toContain(halfRow.id);
      const plan = await lab.superworker.conductor.next({ cycle: 'c1' });
      expect(plan.action).toBe('dispatch');
      if (plan.action === 'dispatch') expect(plan.nodes.map((cell) => cell.node_id)).toEqual([halfRow.id]);
    } finally {
      lab.cleanup();
    }
  });

  it('a drain insertion that lands on the graph and fails right after still colors into the line: the line keeps the work and does not read archived', async () => {
    const lab = makeLab('superworker-drain-half-');
    try {
      await lab.superworker.ledger.init();
      const node = (await lab.superworker.ledger.dag.add({ title: 'the last work' })).id;
      await lab.superworker.ledger.cycles.start({ id: 'c1', nodes: [node] });
      await lab.superworker.conductor.handoff({ cycle: 'c1', node, status: 'completed', summary: 'done' });
      // The drain seam's `spec_of` explodes on its second call — after `dag.add` has landed the
      // node, before the spec text is written: a half-landed drain insertion. The failure folds to
      // a WARNING, but the landed node must still color into the line: left uncolored it reads
      // `unassigned`, the subgraph reads finished, and this same round reads the milestone over
      // work nobody owns.
      lab.plugin('drain-half', {
        name: 'drain-half',
        summary: 'inserts at the drain, then explodes writing the spec',
        timing: 'cycle_drain',
        action: 'insert',
      }, {
        'impl.mjs': [
          'let calls = 0;',
          'export function offer() {',
          '  return {',
          '    title: "drain half insert",',
          '    spec_of: () => {',
          '      calls += 1;',
          '      if (calls > 1) throw new Error("spec write exploded");',
          '      return "text";',
          '    },',
          '  };',
          '}',
        ].join('\n'),
      });
      const closed = await lab.superworker.conductor.close({ cycle: 'c1', node });
      // The half node is on the graph (the insertion happened) and the failure is a WARNING only.
      expect(await titlesOf(lab)).toContain('drain half insert');
      expect(warningsOf(closed).join('\n')).toContain('plugin drain-half failed');
      // The aftermath: the landed node colored into the line anyway — it is this line's work.
      const halfRow = (await lab.superworker.ledger.dag.list()).find((row) => row.title === 'drain half insert')!;
      const shown = await lab.superworker.ledger.cycles.show('c1');
      expect(shown.nodes).toContain(halfRow.id);
      // And the line does not read archived: the plan answers for the half node's work (the close's
      // own pinning claimed it, so the answer is the dispatch reading).
      const plan = await lab.superworker.conductor.next({ cycle: 'c1' });
      expect(plan.action).toBe('dispatch');
      if (plan.action === 'dispatch') expect(plan.nodes.map((cell) => cell.node_id)).toEqual([halfRow.id]);
    } finally {
      lab.cleanup();
    }
  });

  it('a drained line reaches the drain seam; a drain insertion keeps it open, silence archives it', async () => {
    const lab = makeLab('superworker-drain-archive-');
    try {
      await lab.superworker.ledger.init();
      const node = (await lab.superworker.ledger.dag.add({ title: 'the last work' })).id;
      await lab.superworker.ledger.cycles.start({ id: 'c1', nodes: [node] });
      await lab.superworker.conductor.handoff({ cycle: 'c1', node, status: 'completed', summary: 'done' });
      lab.plugin('drain', {
        name: 'drain',
        summary: 'inserts when the subgraph drains',
        timing: 'cycle_drain',
        action: 'insert',
      }, {
        'impl.mjs': [
          'let asked = 0;',
          'export function offer() {',
          '  asked += 1;',
          '  if (asked === 1) return { title: "drain insert", spec_of: () => "s" };',
          '  return null;',
          '}',
        ].join('\n'),
      });
      // First close: the subgraph drains, the drain seam inserts — the milestone is not reached.
      await lab.superworker.conductor.close({ cycle: 'c1', node });
      expect(await titlesOf(lab)).toContain('drain insert');
      const inserted = (await lab.superworker.ledger.dag.list()).find((row) => row.title === 'drain insert')!;
      // The drain insertion colored into the line: it is this line's work, and the line runs it.
      const held = (await lab.superworker.ledger.cycles.show('c1')).holding.map((item) => item.id);
      expect(held).toEqual([inserted.id]);
      // The line then closes that node too: this time the drain seam is silent, and the line reads
      // as archived — the milestone.
      await lab.superworker.conductor.handoff({ cycle: 'c1', node: inserted.id, status: 'completed', summary: 'done' });
      lab.plugin('drain-quiet', {
        name: 'drain-quiet',
        summary: 'the drain seam gone quiet',
        timing: 'cycle_drain',
        action: 'insert',
      }, {
        'impl.mjs': 'export function offer() { return null; }\n',
      });
      await lab.superworker.conductor.close({ cycle: 'c1', node: inserted.id });
      // The archive is a reading: the plan says so, and no byte of a status key landed.
      const plan = await lab.superworker.conductor.next({ cycle: 'c1' });
      expect(plan.action).toBe('stop_pipeline');
      if (plan.action === 'stop_pipeline') expect(plan.reason).toContain('archived');
      const shown = await lab.superworker.ledger.cycles.show('c1');
      expect('status' in shown).toBe(false);
      expect(shown.paused).toBeUndefined();
    } finally {
      lab.cleanup();
    }
  });

  it('an archived line picks nothing until work is colored back in; coloring (by cycle add or by a claim) is the explicit un-archive', async () => {
    const lab = makeLab('superworker-archive-gate-');
    try {
      await lab.superworker.ledger.init();
      const node = (await lab.superworker.ledger.dag.add({ title: 'the last work' })).id;
      const fresh = (await lab.superworker.ledger.dag.add({ title: 'the next work' })).id;
      const spare = (await lab.superworker.ledger.dag.add({ title: 'one more work' })).id;
      await lab.superworker.ledger.cycles.start({ id: 'c1', nodes: [node] });
      await lab.superworker.conductor.handoff({ cycle: 'c1', node, status: 'completed', summary: 'done' });
      await lab.superworker.conductor.close({ cycle: 'c1', node });
      // Archived: the plan stops with the milestone named, and names no pick.
      const archived = await lab.superworker.conductor.next({ cycle: 'c1' });
      expect(archived.action).toBe('stop_pipeline');
      if (archived.action === 'stop_pipeline') expect(archived.reason).toContain('archived');
      // The explicit un-archive, without claiming: coloring the fresh work in. The line runs again,
      // and the fresh node is the pick.
      await lab.superworker.ledger.cycles.attach('c1', fresh);
      const plan = await lab.superworker.conductor.next({ cycle: 'c1' });
      expect(plan.action).toBe('open_node');
      if (plan.action === 'open_node') expect(plan.node_id).toBe(fresh);
      // And again on the other door: a claim colors in too, so claiming into an archived line is
      // itself the un-archive (the `spare` node colors and claims in one write).
      const line = await lab.superworker.ledger.cycles.hold('c1', spare);
      expect(line.holding.map((item) => item.id)).toEqual([spare]);
    } finally {
      lab.cleanup();
    }
  });

  it('a direct dispatch on an archived line refuses before any material work or session; the rehearsal refuses the same way', async () => {
    const lab = makeLab('superworker-archive-dispatch-');
    try {
      await lab.superworker.ledger.init();
      const node = (await lab.superworker.ledger.dag.add({ title: 'the last work' })).id;
      await lab.superworker.ledger.cycles.start({ id: 'c1', nodes: [node] });
      // The prompt lands while the line still reads as running (the material half of a dispatch);
      // the settle then archives the line and leaves that prompt behind, with no `started` stamp —
      // exactly the shape the material gate would take for a dispatch.
      await lab.superworker.ledger.cycles.hold('c1', node);
      await lab.superworker.conductor.prepare({ cycle: 'c1', node });
      await lab.superworker.conductor.handoff({ cycle: 'c1', node, status: 'completed', summary: 'done' });
      await lab.superworker.conductor.settle({ cycle: 'c1', node });
      const archived = await lab.superworker.conductor.next({ cycle: 'c1' });
      expect(archived.action).toBe('stop_pipeline');
      if (archived.action === 'stop_pipeline') expect(archived.reason).toContain('archived');
      // The direct door: a dispatch naming the node. The line's own schedule gate refuses before
      // any plugin gate or material work, and the executor is never asked — no session opens.
      const sim = new SimulatedExecutor('open');
      const superworker = open(lab.root, { executor: sim });
      const caught = await superworker.conductor.dispatch({ cycle: 'c1', node }).then(
        () => null,
        (error) => error,
      );
      expect(isRecordError(caught, 'dispatch_blocked')).toBe(true);
      expect(caught?.message).toContain('archived');
      expect(caught?.message).toContain('cycle add c1');
      expect(sim.dispatched).toEqual([]);
      // The rehearsal asks the same gate first and refuses the same way.
      await expect(superworker.conductor.dispatchPreview({ cycle: 'c1', node })).rejects.toThrow(/archived/);
    } finally {
      lab.cleanup();
    }
  });

  it('a paused line refuses a direct dispatch too, naming resume', async () => {
    const root = mkdtempOf();
    try {
      const sim = new SimulatedExecutor('open');
      const superworker = open(root, { executor: sim });
      await superworker.ledger.init();
      const node = (await superworker.ledger.dag.add({ title: 'work' })).id;
      await superworker.ledger.cycles.start({ id: 'c1', nodes: [node] });
      await superworker.ledger.cycles.pause('c1');
      const caught = await superworker.conductor.dispatch({ cycle: 'c1', node }).then(
        () => null,
        (error) => error,
      );
      expect(isRecordError(caught, 'dispatch_blocked')).toBe(true);
      expect(caught?.message).toContain('cycle resume c1');
      expect(sim.dispatched).toEqual([]);
    } finally {
      rmSyncOf(root);
    }
  });

  it('the pause bit stops the picking and the plan names resume; resume takes it off', async () => {
    const root = mkdtempOf();
    try {
      const superworker = open(root);
      await superworker.ledger.init();
      const node = (await superworker.ledger.dag.add({ title: 'work' })).id;
      const unheld = (await superworker.ledger.dag.add({ title: 'waiting work' })).id;
      await superworker.ledger.cycles.start({ id: 'c1', nodes: [node, unheld] });
      await superworker.ledger.cycles.pause('c1');
      // The bit is explicit on the record; the plan stops with the resume command named even though
      // a cell is in hand without its session.
      expect((await superworker.ledger.cycles.show('c1')).paused).toBe(true);
      const plan = await superworker.conductor.next({ cycle: 'c1' });
      expect(plan.action).toBe('stop_pipeline');
      if (plan.action === 'stop_pipeline') expect(plan.reason).toContain('cycle resume c1');
      // A paused line claims nothing new either.
      const other = (await superworker.ledger.dag.add({ title: 'more work' })).id;
      await expect(superworker.ledger.cycles.attach('c1', other)).resolves.toBeDefined(); // coloring still allowed
      const stillParked = await superworker.conductor.next({ cycle: 'c1' });
      expect(stillParked.action).toBe('stop_pipeline');
      // Resume: the bit comes off, and the line carries on (a cell in hand without its session is
      // the dispatch reading; the colored-but-unheld one is what hold would take).
      await expect(superworker.ledger.cycles.resume('c1')).resolves.toSatisfy((line: { paused?: true }) => line.paused === undefined);
      const after = await superworker.conductor.next({ cycle: 'c1' });
      expect(after.action).toBe('dispatch');
    } finally {
      rmSyncOf(root);
    }
  });
});

describe('one settle, one scan of the plugin directory', () => {
  it('the drain seam reads the scan the close seam made: the folder is not read a second time in one settle', async () => {
    const lab = makeLab('superworker-drain-scan-');
    try {
      await lab.superworker.ledger.init();
      const node = (await lab.superworker.ledger.dag.add({ title: 'the last work' })).id;
      await lab.superworker.ledger.cycles.start({ id: 'c1', nodes: [node] });
      await lab.superworker.conductor.handoff({ cycle: 'c1', node, status: 'completed', summary: 'done' });
      lab.plugin('drain', {
        name: 'drain',
        summary: 'inserts when the subgraph drains',
        timing: 'cycle_drain',
        action: 'insert',
      }, {
        'impl.mjs': 'export function offer() { return { title: "drain insert", spec_of: () => "s" }; }\n',
      });
      readFileProbe.counts.clear();
      await lab.superworker.conductor.close({ cycle: 'c1', node });
      // The close seam and the drain seam sit in one transaction under one lock: the second seam
      // hands the first seam's assembly over, so a declaration is read once for the whole settle —
      // not once per seam.
      const declaration = join(lab.root, 'plugins', 'drain', 'plugin.json');
      expect(readFileProbe.counts.get(declaration)).toBe(1);
      // And the round answers as it always did: the drain seam really is asked, and inserts.
      expect(await titlesOf(lab)).toContain('drain insert');
    } finally {
      lab.cleanup();
    }
  });
});

describe('the old ledger reads smooth: no nodes key, legacy status and tags', () => {
  it('a nodes-less line whose path is fully delivered reads as archived and never drains', async () => {
    const root = mkdtempOf();
    try {
      const superworker = open(root);
      await superworker.ledger.init();
      const node = (await superworker.ledger.dag.add({ title: 'old work' })).id;
      // The old line really finished its work: the delivery is on the graph too.
      await superworker.ledger.dag.setStatus(node, 'completed');
      // The legacy shape: status / tags cells on the record, no `nodes` key, holding empty, path done.
      const record = {
        id: 'old',
        title: 'an old line',
        status: 'active',
        tags: ['coding'],
        holding: [],
        path: [{ node, started_at: '2020-01-01T00:00:00Z', ended_at: '2020-01-01T00:00:01Z', result: 'completed' }],
        created_at: '2020-01-01T00:00:00Z',
        updated_at: '2020-01-01T00:00:01Z',
      };
      writeFileSync(join(root, '.superworker', 'state.json'), JSON.stringify({ cycles: [record] }, null, 2), 'utf8');
      // The retired cells are read as nothing; the line reads as archived.
      const shown = await superworker.ledger.cycles.show('old');
      expect('status' in shown).toBe(true); // carried as data, never read as a state word
      expect(shown.nodes).toBeUndefined();
      const plan = await superworker.conductor.next({ cycle: 'old' });
      expect(plan.action).toBe('stop_pipeline');
      if (plan.action === 'stop_pipeline') expect(plan.reason).toContain('archived');
      // Coloring unfinished work back in is the un-archive here too.
      const fresh = (await superworker.ledger.dag.add({ title: 'new work' })).id;
      await superworker.ledger.cycles.attach('old', fresh);
      const again = await superworker.conductor.next({ cycle: 'old' });
      expect(again.action).toBe('open_node');
    } finally {
      rmSyncOf(root);
    }
  });

  it('taking the only walked node away clears the step and the milestone with it: "nothing left to archive", never "archived"', async () => {
    /* `dag rm` keeps the account free of ids the graph no longer holds, and a path step is the account
     * too: the line's one evidence of work goes with the node. So a nodes-less line whose whole walk was
     * that node reads as a line with nothing finished to archive afterwards — the deliberate reading,
     * pinned here rather than left to the coincidence of an empty path. */
    const root = mkdtempOf();
    try {
      const superworker = open(root);
      await superworker.ledger.init();
      const node = (await superworker.ledger.dag.add({ title: 'the one walked node' })).id;
      await superworker.ledger.dag.setStatus(node, 'completed');
      const record = {
        id: 'walked',
        title: 'an old line with one step',
        holding: [],
        path: [{ node, started_at: '2020-01-01T00:00:00Z', ended_at: '2020-01-01T00:00:01Z', result: 'completed' }],
        created_at: '2020-01-01T00:00:00Z',
        updated_at: '2020-01-01T00:00:01Z',
      };
      writeFileSync(join(root, '.superworker', 'state.json'), JSON.stringify({ cycles: [record] }, null, 2), 'utf8');
      const archived = await superworker.conductor.next({ cycle: 'walked' });
      expect(archived.action).toBe('stop_pipeline');
      if (archived.action === 'stop_pipeline') expect(archived.reason).toContain('archived');

      await superworker.ledger.dag.remove(node);
      expect((await superworker.ledger.cycles.show('walked')).path).toEqual([]);
      const cleared = await superworker.conductor.next({ cycle: 'walked' });
      expect(cleared.action).toBe('stop_pipeline');
      if (cleared.action === 'stop_pipeline') {
        // Still a stop, but its own: the line no longer carries the milestone.
        expect(cleared.reason).not.toContain('archived');
      }
    } finally {
      rmSyncOf(root);
    }
  });

  it('a nodes-less line with an unfinished walk does not read as archived, and an empty fresh line reads idle', async () => {
    const root = mkdtempOf();
    try {
      const superworker = open(root);
      await superworker.ledger.init();
      const node = (await superworker.ledger.dag.add({ title: 'unfinished work' })).id;
      const record = {
        id: 'mid',
        title: 'a mid line',
        status: 'active',
        holding: [],
        path: [{ node, started_at: '2020-01-01T00:00:00Z', ended_at: '2020-01-01T00:00:01Z', result: 'failed' }],
        created_at: '2020-01-01T00:00:00Z',
        updated_at: '2020-01-01T00:00:01Z',
      };
      const fresh = {
        id: 'brand-new',
        title: 'a fresh line',
        status: 'active',
        holding: [],
        path: [],
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      };
      writeFileSync(
        join(root, '.superworker', 'state.json'),
        JSON.stringify({ cycles: [record, fresh] }, null, 2),
        'utf8',
      );
      // The failed walk is not a delivery: the line is not archived (it is parked on its shelved
      // stop), and the fresh line with nothing colored and nothing walked is idle, not archived.
      const planMid = await superworker.conductor.next({ cycle: 'mid' });
      if (planMid.action === 'stop_pipeline') expect(planMid.reason).not.toContain('archived');
      else expect(planMid.action).toBe('stop_pipeline');
      const planFresh = await superworker.conductor.next({ cycle: 'brand-new' });
      expect(planFresh.action).toBe('stop_pipeline');
      if (planFresh.action === 'stop_pipeline') expect(planFresh.reason).not.toContain('archived');
    } finally {
      rmSyncOf(root);
    }
  });
});

// ── the tiny helpers for the plain-root tests ────────────────────────────────

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

function mkdtempOf(): string {
  return mkdtempSync(join(tmpdir(), 'superworker-drain-states-'));
}

function rmSyncOf(root: string): void {
  rmSync(root, { recursive: true, force: true });
}
