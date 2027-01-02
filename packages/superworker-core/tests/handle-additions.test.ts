import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeLab, stageTicketedLine, type PluginLab } from './helpers/plugin-lab';
import { makePristineRig, type PristineRig } from './helpers/pristine';
import { open } from '../src/open';
import { SimulatedExecutor } from '../src/executor';

let pristine: PristineRig;

beforeAll(async () => {
  pristine = await makePristineRig('superworker-add-tpl-');
});

afterAll(() => {
  pristine.cleanup();
});

function freshLab(prefix: string): PluginLab {
  const lab = makeLab(prefix);
  pristine.copyInto(lab.root);
  return lab;
}

/**
 * The handle's additive surface: the actions the transport layer reads through.
 *
 * Each action is pinned by the invariant it carries, not by its wording:
 *
 * - `ledger.cleanTemp` sweeps one cell and one cell only, and a listing run writes nothing;
 * - `ledger.cycles.policies` hands back the effective set (the defaults, then what the line states);
 * - `ledger.cycles.standing` tells held-now / walked-before / nothing, plus the ticket on disk;
 * - `conductor.prepare` lands one dispatch's material and opens no session;
 * - `conductor.settle` records one node's end and nothing else, and `close` adds the applier's
 *   slots on top of it without opening a session;
 * - `conductor.pluginCommand` routes a declared word into the plugin that declares it, in this
 *   process, and answers "nobody claims this word" for anything else;
 * - `conductor.handoffForm` names the reading slots this line asks for, and writes nothing.
 *
 * Adding an action is an addition to the frozen surface: no existing name or signature changes here.
 */

const NODE_TITLE = 'Node A -- the one this line holds';

/** One plugin whose single command answers text, and whose declaration carries one knob. */
const TALKER_DECL = {
  name: 'talker',
  summary: 'answers one word',
  timing: 'close',
  action: 'insert',
  commands: { talker: { summary: 'the talker word', keep_name: false } },
  knobs: { talker_knob: { kind: 'switch', default: 'on', summary: 'a knob' } },
  readings: {
    measured: {
      source: 'ticket',
      when_knob: 'talker_knob',
      ask: 'the measured number of the run',
    },
  },
};
const TALKER_IMPL = [
  'export function offer() { return null; }',
  'export function main(argv) {',
  '  if (argv[0] === "code") return 7;',
  '  return "talked:" + argv.join("|");',
  '}',
].join('\n');

describe('ledger.cleanTemp: one cell, and a listing run writes nothing', () => {
  it('lists the nodes\' temp dirs without touching them, then removes only those it listed', async () => {
    const lab = freshLab('superworker-add-clean-');
    try {
      const node = await lab.superworker.ledger.dag.add({ title: NODE_TITLE });
      const tempDir = join(lab.root, '.superworker', 'nodes', node.id, 'temp');
      mkdirSync(tempDir, { recursive: true });
      writeFileSync(join(tempDir, 'raw.txt'), 'raw output\n', 'utf8');

      const listed = await lab.superworker.ledger.cleanTemp();
      expect(listed.targets.map((entry) => entry.node)).toEqual([node.id]);
      expect(listed.removed).toEqual([]);
      expect(existsSync(join(tempDir, 'raw.txt'))).toBe(true);

      const swept = await lab.superworker.ledger.cleanTemp({ remove: true });
      expect(swept.removed.map((entry) => entry.node)).toEqual([node.id]);
      expect(existsSync(tempDir)).toBe(false);
    } finally {
      lab.cleanup();
    }
  });

  it('a node a line holds right now is skipped, and force is what clears it', async () => {
    const lab = freshLab('superworker-add-clean-held-');
    try {
      const node = await lab.superworker.ledger.dag.add({ title: NODE_TITLE });
      lab.cycle('c1', [node.id]);
      const tempDir = join(lab.root, '.superworker', 'nodes', node.id, 'temp');
      mkdirSync(tempDir, { recursive: true });
      writeFileSync(join(tempDir, 'raw.txt'), 'raw output\n', 'utf8');

      const held = await lab.superworker.ledger.cleanTemp({ remove: true });
      expect(held.running.map((entry) => entry.node)).toEqual([node.id]);
      expect(held.removed).toEqual([]);
      expect(existsSync(join(tempDir, 'raw.txt'))).toBe(true);

      const forced = await lab.superworker.ledger.cleanTemp({ remove: true, force: true });
      expect(forced.removed.map((entry) => entry.node)).toEqual([node.id]);
    } finally {
      lab.cleanup();
    }
  });
});

describe('ledger.cycles: the two readings the words print', () => {
  it('policies answers the effective set: the defaults, then what the line states', async () => {
    const lab = freshLab('superworker-add-policies-');
    try {
      await lab.superworker.ledger.cycles.create({ id: 'c1', title: 'One' });
      const defaults = await lab.superworker.ledger.cycles.policies('c1');
      expect(defaults).toMatchObject({ when_shelved: 'stop', parallel: 1 });

      await lab.superworker.ledger.cycles.setPolicy('c1', 'parallel', 2);
      expect((await lab.superworker.ledger.cycles.policies('c1')).parallel).toBe(2);
      // A line that is not on the account is refused, exactly as the write verbs refuse one.
      await expect(lab.superworker.ledger.cycles.policies('nope')).rejects.toThrow(/not found/u);
    } finally {
      lab.cleanup();
    }
  });

  it('standing tells held-now, walked-before and nothing apart, and reads the ticket beside it', async () => {
    const lab = freshLab('superworker-add-standing-');
    try {
      const node = await lab.superworker.ledger.dag.add({ title: NODE_TITLE });
      const other = await lab.superworker.ledger.dag.add({ title: 'Node B' });
      await lab.superworker.ledger.cycles.create({ id: 'c1', title: 'One' });
      await lab.superworker.ledger.cycles.hold('c1', node.id);
      await lab.superworker.conductor.handoff({
        cycle: 'c1',
        node: node.id,
        status: 'completed',
        summary: 'delivered it',
        outputs: { deliverable: 'the thing' },
      });

      const held = await lab.superworker.ledger.cycles.standing('c1', node.id);
      expect(held.standing).toBe('holding');
      expect(held.since).not.toBeNull();
      expect(held.signal).toMatchObject({ status: 'completed', summary: 'delivered it' });
      expect(held.signal?.outputs).toEqual({ deliverable: 'the thing' });

      const unknown = await lab.superworker.ledger.cycles.standing('c1', other.id);
      expect(unknown.standing).toBe('nothing');
      expect(unknown.signal).toBeNull();

      await lab.superworker.ledger.cycles.close('c1', { node: node.id, result: 'completed' });
      const walked = await lab.superworker.ledger.cycles.standing('c1', node.id);
      expect(walked.standing).toBe('walked');
      expect(walked.step).toMatchObject({ result: 'completed' });
      expect(walked.step?.started_at).not.toBeNull();
      expect(walked.step?.ended_at).not.toBeNull();
    } finally {
      lab.cleanup();
    }
  });
});

describe('conductor: the closing answers, the plugin words and the ticket shape', () => {
  /** One line holding one node whose ticket is already on disk. */
  async function heldWithTicket(lab: ReturnType<typeof makeLab>): Promise<string> {
    return (await stageTicketedLine(lab, { claim: 'held', titles: [NODE_TITLE], ticket: 'delivered it' })).ids[0]!;
  }

  it('settle records one end and stops nothing: the verdict lands, the hand is released', async () => {
    const lab = freshLab('superworker-add-settle-');
    try {
      const node = await heldWithTicket(lab);
      // The closing rehearsal (`after:`) says where the line would go; it writes nothing.
      const before = await lab.superworker.conductor.next({ cycle: 'c1', after: node });
      expect(before.action).toBe('stop_pipeline');
      const settled = await lab.superworker.conductor.settle({ cycle: 'c1', node });
      expect(settled.holding).toEqual([]);
      expect((settled.path ?? []).map((step) => step.result)).toEqual(['completed']);
      expect((await lab.superworker.ledger.dag.get(node))?.status).toBe('completed');
    } finally {
      lab.cleanup();
    }
  });

  it('close is settle plus the applier: nothing is left to run, so nothing new is pinned', async () => {
    const lab = freshLab('superworker-add-close-');
    try {
      const node = await heldWithTicket(lab);
      const closed = await lab.superworker.conductor.close({ cycle: 'c1', node });
      expect(closed.holding).toEqual([]);
      expect((await lab.superworker.ledger.dag.get(node))?.status).toBe('completed');
    } finally {
      lab.cleanup();
    }
  });

  it('advance on an exhausted line pins nothing and opens no session', async () => {
    const lab = freshLab('superworker-add-advance-park-');
    try {
      const node = await heldWithTicket(lab);
      const sim = new SimulatedExecutor();
      const opened = open(lab.root, { executor: sim });
      await opened.conductor.settle({ cycle: 'c1', node });
      expect((await opened.conductor.next({ cycle: 'c1' })).action).toBe('stop_pipeline');
      const receipt = await opened.conductor.advance({ cycle: 'c1' });
      expect(receipt.pinned).toEqual([]);
      expect(receipt.dispatches).toEqual([]);
      expect(receipt.plan.action).toBe('stop_pipeline');
      expect(sim.dispatched).toEqual([]);
      expect((await opened.ledger.cycles.show('c1')).holding).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('pluginCommand runs a declared word in this process and refuses a word nobody claims', async () => {
    const lab = freshLab('superworker-add-plugin-');
    try {
      const missing = await lab.superworker.conductor.pluginCommand({ word: 'talker', argv: ['x'] });
      expect(missing).toMatchObject({ word: 'talker', plugin: null, ran: false, text: null });

      lab.plugin('talker', TALKER_DECL, { 'impl.mjs': TALKER_IMPL });
      const table = await lab.superworker.conductor.pluginCommands();
      expect(table.map((entry) => entry.name)).toEqual(['talker']);

      const answer = await lab.superworker.conductor.pluginCommand({ word: 'talker', argv: ['one', 'two'] });
      expect(answer).toEqual({ word: 'talker', plugin: 'talker', ran: true, text: 'talked:one|two', code: null, error: null });

      // `main` may hand back a number: that number is the exit code, carried out as such.
      const coded = await lab.superworker.conductor.pluginCommand({ word: 'talker', argv: ['code'] });
      expect(coded).toMatchObject({ plugin: 'talker', ran: true, text: null, code: 7, error: null });

      const failed = await lab.superworker.conductor.pluginCommand({ word: 'no-such-word', argv: [] });
      expect(failed.ran).toBe(false);
      expect(failed.plugin).toBeNull();
    } finally {
      lab.cleanup();
    }
  });

  it('handoffForm names the reading slots in force, and writes nothing', async () => {
    const lab = freshLab('superworker-add-form-');
    try {
      await lab.superworker.ledger.cycles.create({ id: 'c1', title: 'One' });
      // Before the declaration, the project layer refuses the write as an unknown key: a setting
      // nobody stated is not a setting.
      await expect(lab.superworker.config.set('talker_knob', 'on', { project: true })).rejects.toThrow(
        /unknown key/u,
      );
      lab.plugin('talker', TALKER_DECL, { 'impl.mjs': TALKER_IMPL });
      // Once declared, the write lands and the knob reads `on` — the factory default's own value,
      // so the slot below is in force either way.
      await lab.superworker.config.set('talker_knob', 'on', { project: true });
      expect(JSON.parse(readFileSync(join(lab.root, '.superworker', 'config.json'), 'utf8'))).toMatchObject({
        talker_knob: 'on',
      });

      const form = await lab.superworker.conductor.handoffForm({ cycle: 'c1' });
      expect(form.cycle).toBe('c1');
      // The reading is asked for only while its switch is in force; its question travels with the slot.
      expect(form.readings.map((slot) => slot.key)).toEqual(['measured']);
      expect(form.readings[0]?.ask).toBe('the measured number of the run');

      // A line not on the account is refused with the engine's one sentence, the same one the
      // cycles verbs refuse by.
      await expect(lab.superworker.conductor.handoffForm({ cycle: 'nope' })).rejects.toThrow(
        /not found in state\.json/u,
      );
    } finally {
      lab.cleanup();
    }
  });

  it('a when_knob reading off is out of force like an unset one: the slot is not asked', async () => {
    const lab = freshLab('superworker-add-form-off-');
    try {
      await lab.superworker.ledger.cycles.create({ id: 'c1', title: 'One' });
      lab.plugin('talker', TALKER_DECL, { 'impl.mjs': TALKER_IMPL });
      // One in-force rule serves every when_knob gate: `off` silences the slot like the guides' gate.
      await lab.superworker.config.set('talker_knob', 'off', { project: true });

      const form = await lab.superworker.conductor.handoffForm({ cycle: 'c1' });
      expect(form.readings).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('handoffForm resolves a unique short node ID so node-level overrides apply', async () => {
    const lab = freshLab('superworker-add-form-short-');
    try {
      const node = (await stageTicketedLine(lab, { titles: [NODE_TITLE] })).ids[0]!;
      lab.plugin('talker', TALKER_DECL, { 'impl.mjs': TALKER_IMPL });
      await lab.superworker.config.set('talker_knob', 'off', { cycle: 'c1' });
      await lab.superworker.config.set('talker_knob', 'on', { node });

      const cycleOnly = await lab.superworker.conductor.handoffForm({ cycle: 'c1' });
      expect(cycleOnly.readings).toEqual([]);

      const byShortId = await lab.superworker.conductor.handoffForm({ cycle: 'c1', node: node.slice(0, 8) });
      expect(byShortId.readings.map((slot) => slot.key)).toEqual(['measured']);
    } finally {
      lab.cleanup();
    }
  });
});

describe('conductor.prepare: one dispatch material landed, and no session opened', () => {
  it('lands the prompt and the run doc for the node in hand, and no `started` claim', async () => {
    const lab = freshLab('superworker-add-prepare-');
    try {
      const node = (await stageTicketedLine(lab, { titles: [NODE_TITLE] })).ids[0]!;

      const prepared = await open(lab.root).conductor.prepare({ cycle: 'c1' });
      expect(prepared.cycle).toBe('c1');
      expect(prepared.nodes.map((entry) => entry.node_id)).toEqual([node]);

      const prompt = join(lab.root, '.superworker', 'meta', 'launch', 'c1', node, 'prompt.txt');
      expect(readFileSync(prompt, 'utf8').replace(/\r\n/gu, '\n')).toBe(`/sw-conduct ${node} [pipeline]\n`);
      expect(existsSync(join(lab.root, '.superworker', 'nodes', node, 'run.md'))).toBe(true);
      // Preparing is not dispatching: no session handed the material, so no claim laid.
      expect(existsSync(join(lab.root, '.superworker', 'meta', 'launch', 'c1', node, 'started'))).toBe(false);
    } finally {
      lab.cleanup();
    }
  });

  it('only a dispatch plan has material: a line holding nothing is refused with nothing written', async () => {
    const lab = freshLab('superworker-add-prepare-refused-');
    try {
      await lab.superworker.ledger.cycles.create({ id: 'c1', title: 'One' });
      await expect(lab.superworker.conductor.prepare({ cycle: 'c1' })).rejects.toThrow(
        /only accepts a dispatch plan/u,
      );
      expect(existsSync(join(lab.root, '.superworker', 'meta', 'launch'))).toBe(false);
    } finally {
      lab.cleanup();
    }
  });

  it('a dispatch over a prompt the pinning step landed opens the session and leaves that prompt alone', async () => {
    const lab = freshLab('superworker-add-prepare-dispatch-');
    try {
      const node = (await stageTicketedLine(lab, { titles: [NODE_TITLE] })).ids[0]!;
      // The gate is the pair of disk facts: the prompt is there, `started` is not; the ticket an
      // earlier run left behind is not this call's business.
      await lab.superworker.conductor.prepare({ cycle: 'c1' });
      await lab.superworker.conductor.handoff({
        cycle: 'c1',
        node,
        status: 'completed',
        summary: 'from an earlier run',
      });
      const prompt = join(lab.root, '.superworker', 'meta', 'launch', 'c1', node, 'prompt.txt');
      const promptBytes = readFileSync(prompt);

      const sim = new SimulatedExecutor();
      const opened = await open(lab.root, { executor: sim }).conductor.dispatch({ cycle: 'c1' });
      expect(opened.action).toBe('opened');
      expect(opened.session).toEqual({ sessionId: 'sess-1' });
      // The landed prompt is not rewritten: there was nothing left to prepare.
      expect(sim.dispatched).toHaveLength(1);
      expect(readFileSync(prompt)).toEqual(promptBytes);
      expect(existsSync(join(lab.root, '.superworker', 'meta', 'launch', 'c1', node, 'started'))).toBe(true);
    } finally {
      lab.cleanup();
    }
  });
});
