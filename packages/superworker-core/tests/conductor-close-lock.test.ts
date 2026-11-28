import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isRecordError } from '../src/errors';
import { makeLab } from './helpers/plugin-lab';

/**
 * The lock boundary of one close: the whole close-time seam — the scan, the dynamic load, every
 * plugin's question and every landing — runs **inside the record tree's lock**, in the settle's four
 * serial steps (settle → close inserts → drain inserts → the derived archive). Under that lock the
 * line and the ticket are read again first, the settle answers to those bytes, and the plugins judge
 * the settled scene.
 *
 * The four invariants this file locks:
 *
 * - a plugin that takes its time answering **does** keep another writer in this process waiting: the
 *   question is asked under the lock (the drain reading may not race the insertions), so the other
 *   writer lands only after the round is over;
 * - the verdict comes from the gate: a seam plugin rewriting or taking the cell's ticket away during
 *   the round cannot change the verdict this settle already recorded;
 * - the graph snapshot a close plugin judges on is the **settled** scene: the node this very close
 *   closed is already `completed` in it, and its claim is released;
 * - a ticket that states no verdict before the settle is refused with `nothing_to_settle`, before the
 *   record snapshot and before any write.
 *
 * The implementation of these plugins is written by the test itself (the lab writer lays the
 * declaration beside it), and every tree a test touches is a temporary project root.
 */

/** The ticket of one cell: `<record>/signals/<line>/<node>.json`. */
function ticketPathOf(root: string, cycle: string, node: string): string {
  return join(root, '.superworker', 'signals', cycle, `${node}.json`);
}

/**
 * Wait for one file to appear: a plugin's question has no callback to hang on, and its first act is
 * that write, so this is a bounded readiness probe (a look every 10 ms, 5 s at most).
 */
async function waitForFile(path: string, what: string): Promise<void> {
  const deadline = Date.now() + 5000;
  for (;;) {
    if (existsSync(path)) return;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Stage one line with one node in hand and a completed ticket on disk. */
async function stageTicketedLine(prefix: string): Promise<{ lab: ReturnType<typeof makeLab>; node: string }> {
  const lab = makeLab(prefix);
  await lab.superworker.ledger.init();
  const node = (await lab.superworker.ledger.dag.add({ title: 'held node' })).id;
  lab.cycle('c1', [node]);
  await lab.superworker.conductor.handoff({ cycle: 'c1', node, status: 'completed', summary: 'done', outputs: {} });
  return { lab, node };
}

describe('the lock boundary of a close: the seam runs inside the lock', () => {
  it('a plugin that answers late keeps another writer in this process waiting until the round is over', async () => {
    const { lab, node } = await stageTicketedLine('superworker-close-lock-');
    try {
      const entered = join(lab.root, 'plugin-entered');
      const released = join(lab.root, 'plugin-released');
      // A close plugin that parks in its question: it says so by writing one file, then it only leaves
      // when this test writes the other one (a bounded wait, so a test that never releases it ends).
      lab.plugin('patient', {
        name: 'patient',
        summary: 'a close plugin that answers late',
        timing: 'close',
        action: 'insert',
      }, {
        'impl.mjs': [
          "import { existsSync, writeFileSync } from 'node:fs';",
          `const ENTERED = ${JSON.stringify(entered)};`,
          `const RELEASED = ${JSON.stringify(released)};`,
          'const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));',
          'export async function offer() {',
          "  writeFileSync(ENTERED, 'asked');",
          '  const deadline = Date.now() + 10000;',
          '  while (!existsSync(RELEASED) && Date.now() < deadline) await wait(5);',
          '  return null;',
          '}',
        ].join('\n'),
      });

      const closing = lab.superworker.conductor.close({ cycle: 'c1', node });
      await waitForFile(entered, "the plugin's question to be asked");
      // The plugin is parked in its question — inside the lock. A second writer in the same process
      // waits for exactly that lock: it may not land while the drain reading can still be racing an
      // insertion. The bound is a failure sentinel, not a poll: while the guard wins, the writer has
      // not landed, and once the plugin is released the same promise settles.
      let landed: 'pending' | 'landed' = 'pending';
      const addPromise = lab.superworker.ledger.dag
        .add({ title: 'written while the plugin was asked' })
        .then(() => { landed = 'landed'; });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const stillWaiting = await new Promise<'waiting'>((resolveGuard) => {
        timer = setTimeout(() => resolveGuard('waiting'), 1000);
      }).finally(() => {
        if (timer !== undefined) clearTimeout(timer);
      });
      expect(stillWaiting).toBe('waiting');
      expect(landed).toBe('pending');
      // Release the plugin: the round ends, the lock lets go, and the waiting writer lands.
      writeFileSync(released, '');
      await addPromise;
      expect(landed).toBe('landed');
      await closing;
    } finally {
      lab.cleanup();
    }
  }, 15000);

  it('the verdict comes from the gate: a seam plugin rewriting the ticket cannot change what this settle recorded', async () => {
    const { lab, node } = await stageTicketedLine('superworker-close-settle-');
    try {
      // The plugin is asked after the settle, inside the lock: it rewrites this cell's ticket there
      // and offers nothing. By then the verdict is already in path — the rewrite says nothing about
      // this round.
      lab.plugin('rewriter', {
        name: 'rewriter',
        summary: 'a close plugin that rewrites the ticket during the seam',
        timing: 'close',
        action: 'insert',
      }, {
        'impl.mjs': [
          "import { readFileSync, writeFileSync } from 'node:fs';",
          "import { join } from 'node:path';",
          'export function offer(ctx) {',
          "  const ticket = join(ctx.root, '.superworker', 'signals', String(ctx.cycle.id), ctx.nodeId + '.json');",
          "  const record = JSON.parse(readFileSync(ticket, 'utf8'));",
          "  const changed = { ...record, status: 'failed', summary: 'the worker changed its answer' };",
          "  writeFileSync(ticket, JSON.stringify(changed, null, 2) + '\\n', 'utf8');",
          '  return null;',
          '}',
        ].join('\n'),
      });

      const settled = await lab.superworker.conductor.close({ cycle: 'c1', node });
      // The gate read `completed`, and that is the verdict that landed; the plugin's rewrite came
      // after it and stays on the ticket file only.
      expect(settled.path[0]).toMatchObject({ node, result: 'completed' });
      expect(settled.holding).toEqual([]);
      expect((await lab.superworker.ledger.dag.get(node))!.status).toBe('completed');
      expect(JSON.parse(readFileSync(ticketPathOf(lab.root, 'c1', node), 'utf8')))
        .toMatchObject({ status: 'failed' });
    } finally {
      lab.cleanup();
    }
  });

  it('the scene a close plugin judges on is the settled one: the node being closed is already completed in it', async () => {
    const lab = makeLab('superworker-close-snapshot-');
    try {
      await lab.superworker.ledger.init();
      const node = (await lab.superworker.ledger.dag.add({ title: 'watched node' })).id;
      lab.cycle('c1', [node]);
      await lab.superworker.conductor.handoff({ cycle: 'c1', node, status: 'completed', summary: 'done', outputs: {} });

      const reading = join(lab.root, 'plugin-reading.json');
      // A gate of the same shape as the shipped maintenance plugins (one identity, one live node):
      // it writes down what it saw of the graph, and it offers its insert only once the closing node
      // has taken its `completed`.
      lab.plugin('watcher', {
        name: 'watcher',
        summary: 'a close plugin whose gate reads the settled scene',
        timing: 'close',
        action: 'insert',
      }, {
        'impl.mjs': [
          "import { writeFileSync } from 'node:fs';",
          `const READING = ${JSON.stringify(reading)};`,
          'export function offer(ctx) {',
          '  const closed = String(ctx.nodeId);',
          '  const seen = ctx.dag.nodes[closed];',
          "  const claimLeft = Array.isArray(ctx.cycle.holding) && ctx.cycle.holding.some((h) => String(h.id || h) === closed);",
          '  writeFileSync(READING, JSON.stringify({',
          '    closedStatusInSnapshot: seen ? seen.status : null,',
          '    claimStillOnTheLine: claimLeft,',
          '  }), "utf8");',
          "  if (!seen || seen.status !== 'completed') return null;",
          '  return {',
          "    title: 'inserted by the settled-scene gate',",
          "    identity: 'watcher:probe',",
          '    spec_of: () => "# inserted by the settled-scene gate\\n",',
          "    why: 'the closing node is completed',",
          "    note: 'inserted by the settled-scene gate',",
          '  };',
          '}',
        ].join('\n'),
      });

      const settled = await lab.superworker.conductor.close({ cycle: 'c1', node });
      // The snapshot is the settled scene: the closing node has taken its `completed`, and the claim
      // is already laid down.
      expect(JSON.parse(readFileSync(reading, 'utf8'))).toEqual({
        closedStatusInSnapshot: 'completed',
        claimStillOnTheLine: false,
      });
      // The gate fired, and the inserted node colored into this line's subgraph (beside the node the
      // line already owned).
      const listed = (await lab.superworker.ledger.dag.list()) as unknown as Array<{ title: string }>;
      expect(listed.map((row) => row.title)).toContain('inserted by the settled-scene gate');
      const line = await lab.superworker.ledger.cycles.show('c1');
      expect((line.nodes ?? []).length).toBe(2);
      // The settle itself went through as usual: the closed node's verdict is in path and its claim
      // is laid down — and the freed slot was filled by the close's own applier with the inserted
      // node, the ranking's call as ever (the insertion colored it into this line, so it is the pick).
      expect(settled.path[0]).toMatchObject({ node, result: 'completed' });
      expect(settled.holding.map((item) => item.id))
        .toEqual((line.nodes ?? []).filter((id) => id !== node));
      expect((await lab.superworker.ledger.dag.get(node))!.status).toBe('completed');
    } finally {
      lab.cleanup();
    }
  });

  it('a ticket that states no verdict: close refuses with nothing_to_settle and not one record byte moves', async () => {
    for (const spelling of ['deleted', 'pending']) {
      const lab = makeLab(`superworker-close-vanish-${spelling}-`);
      try {
        await lab.superworker.ledger.init();
        const node = (await lab.superworker.ledger.dag.add({ title: 'held node' })).id;
        lab.cycle('c1', [node]);
        await lab.superworker.conductor.handoff({ cycle: 'c1', node, status: 'completed', summary: 'done', outputs: {} });
        // The ticket is taken away before the call: either deleted, or rewritten into the `pending`
        // mark a retry leaves.
        const ticket = ticketPathOf(lab.root, 'c1', node);
        if (spelling === 'deleted') {
          const { rmSync } = await import('node:fs');
          rmSync(ticket);
        } else {
          const record = JSON.parse(readFileSync(ticket, 'utf8')) as Record<string, unknown>;
          writeFileSync(ticket, JSON.stringify({ ...record, status: 'pending' }, null, 2) + '\n', 'utf8');
        }

        const statePath = join(lab.root, '.superworker', 'state.json');
        const ideasPath = join(lab.root, '.superworker', 'ideas.json');
        const stateBefore = readFileSync(statePath);
        const ideasBefore = readFileSync(ideasPath);

        let caught: unknown;
        try {
          await lab.superworker.conductor.close({ cycle: 'c1', node });
        } catch (error) {
          caught = error;
        }
        // The gates run before the record snapshot is taken, so no byte of the records moves.
        expect(isRecordError(caught, 'nothing_to_settle')).toBe(true);
        expect(readFileSync(statePath)).toEqual(stateBefore);
        expect(readFileSync(ideasPath)).toEqual(ideasBefore);
        // And nothing settled either: the node is still open and still on the line's claim list.
        expect((await lab.superworker.ledger.dag.get(node))!.status).toBe('todo');
        const line = await lab.superworker.ledger.cycles.show('c1');
        expect(line.holding.map((item) => item.id)).toEqual([node]);
      } finally {
        lab.cleanup();
      }
    }
  });
});
