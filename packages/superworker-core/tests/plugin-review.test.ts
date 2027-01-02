import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { warningsOf } from '../src/conductor';
import { open } from '../src/open';
import { answer } from '../src/words/router';
import { readRouteSession, recordRouteSession } from '../src/sessions';
import { closer, installShippedPlugin, makeLab, putSignal, SCENE_SINCE, stageCycle, type PluginLab } from './helpers/plugin-lab';
import { makePristineRig, type PristineRig } from './helpers/pristine';

/**
 * End to end for the review plugin: the copy installed into the temp project's plugin dir is the
 * very folder under `plugins/review/`, and the drain seam is asked through the public handle — what
 * is pinned is the criterion, not the wording: which branch inserts, which lets the line archive,
 * where the fork grounds and the ceiling live, and what a skip says out loud.
 *
 * Engine operations all land in a temp project root; home is walled into `_home` inside that root,
 * so machine-wide settings never touch the real machine.
 */

/** The dedupe identity this plugin hangs on a node — its own name, spelled the same as the `inserted_by` cell it lands as. */
const IDENTITY = 'review';

/** The fork grounds: a host that can fork, and the line's route-session anchor. Either can be left out by name. */
function putForkGrounds(
  root: string,
  cycle: string,
  options: { readonly fork?: boolean; readonly anchor?: boolean } = {},
): void {
  const meta = join(root, '.superworker', 'meta');
  mkdirSync(join(meta, 'routes'), { recursive: true });
  writeFileSync(join(meta, 'host.json'), JSON.stringify({ v: 1, host: 'dsh', fork: options.fork !== false }), 'utf8');
  if (options.anchor !== false) {
    writeFileSync(join(meta, 'routes', `${cycle}.json`), JSON.stringify({ v: 1, session: 'session-route', at: '2020-01-01T00:00:00Z' }), 'utf8');
  }
}

/** The moment each walked round ended. */
const ROUND_ENDED_AT = '2020-01-01T00:00:03Z';

/**
 * The pristine drained scene, laid once for the whole file through the shared rig's build face
 * (`makePristineRig`'s `build`): the init-ed records with the work node completed and ticketed, the
 * plain line staged, the config word down, the fork grounds in place, and the shipped plugin
 * installed. Every one of these writes is a constant (the stamps are fixed dates; the tree carries
 * no path of its root), so one copy per case is the scene `seeded` used to lay segment by segment —
 * only what a case varies is written after the copy.
 */
let pristine: PristineRig;
let pristineCode: PristineRig;
let pristineBare: PristineRig;

beforeAll(async () => {
  pristine = await makePristineRig('sw-review-pristine-', {
    preset: 'code',
    build: async (root, superworker) => {
      const work = (await superworker.ledger.dag.add({ title: 'the work' })).id;
      await superworker.ledger.dag.setStatus(work, 'completed');
      putSignal(root, 'c1', work);
      stageCycle(root, 'c1', [work], { since: SCENE_SINCE, nodes: [work], path: [] });
      writeFileSync(join(root, '.superworker', 'config.json'), JSON.stringify({ review_auto: 'on' }, null, 2), 'utf8');
      putForkGrounds(root, 'c1');
      installShippedPlugin(root, 'review');
    },
  });
  pristineCode = await makePristineRig('sw-review-code-tpl-', {
    preset: 'code',
    build: (root) => {
      writeFileSync(join(root, '.superworker', 'config.json'), JSON.stringify({ review_auto: 'on' }, null, 2), 'utf8');
    },
  });
  pristineBare = await makePristineRig('sw-review-bare-tpl-');
});

afterAll(() => {
  pristine.cleanup();
  pristineCode.cleanup();
  pristineBare.cleanup();
});

function walkedPath(walked: readonly string[]) {
  return walked.map((node) => ({ node, started_at: null, ended_at: ROUND_ENDED_AT, result: 'completed' }));
}

async function putReviewNode(lab: PluginLab, title: string, completed: boolean): Promise<string> {
  const added = await lab.superworker.ledger.dag.add({ title, inserted_by: IDENTITY });
  if (completed) await lab.superworker.ledger.dag.setStatus(added.id, 'completed');
  return added.id;
}

/** Seed completed review + follow-up pairs directly into ideas.json in one write. */
function seedRounds(root: string, count: number): string[] {
  if (count === 0) return [];
  const ideasPath = join(root, '.superworker', 'ideas.json');
  const ideas = JSON.parse(readFileSync(ideasPath, 'utf8')) as { nodes: Record<string, Record<string, unknown>> };
  const walked: string[] = [];
  for (let round = 1; round <= count; round += 1) {
    const reviewId = randomUUID();
    const fixId = randomUUID();
    ideas.nodes[reviewId] = {
      title: `Review round ${round}: cycle c1`,
      status: 'completed',
      mode: 'auto',
      dependencies: [],
      inserted_by: IDENTITY,
      created_at: ROUND_ENDED_AT,
      updated_at: ROUND_ENDED_AT,
      completed_at: ROUND_ENDED_AT,
    };
    ideas.nodes[fixId] = {
      title: `the follow-up ${round}`,
      status: 'completed',
      mode: 'auto',
      dependencies: [],
      created_at: ROUND_ENDED_AT,
      updated_at: ROUND_ENDED_AT,
      completed_at: ROUND_ENDED_AT,
    };
    walked.push(reviewId, fixId);
  }
  writeFileSync(ideasPath, JSON.stringify(ideas, null, 2), 'utf8');
  return walked;
}

/** Lay out a drained scene: the pristine copy, then the rounds and grounds this case varies. */
async function seeded(
  prefix: string,
  options: {
    readonly fork?: boolean;
    readonly anchor?: boolean;
    readonly projectKnobs?: Record<string, unknown>;
    readonly rounds?: number;
  } = {},
) {
  const lab = makeLab(prefix);
  pristine.copyInto(lab.root, { plugins: true });
  // The work node comes with the copy: its id on the copied graph is the one the whole scene names.
  const work = (await lab.superworker.ledger.dag.list()).find((row) => row.title === 'the work')!.id;
  // The line's real shape below the ceiling: each review round is followed by the follow-up work it
  // added; the cell in hand is the ordinary work the drain judges last.
  const walked = seedRounds(lab.root, options.rounds ?? 0);
  if (walked.length > 0) {
    // The close settles the cell in hand; the drain seam is asked on that state.
    stageCycle(lab.root, 'c1', [work], {
      since: SCENE_SINCE,
      nodes: [...walked, work],
      path: walkedPath(walked),
    });
  }
  if (options.projectKnobs !== undefined) {
    writeFileSync(
      join(lab.root, '.superworker', 'config.json'),
      JSON.stringify({ review_auto: 'on', ...options.projectKnobs }, null, 2),
      'utf8',
    );
  }
  if (options.fork !== undefined || options.anchor !== undefined) {
    putForkGrounds(lab.root, 'c1', { fork: options.fork, anchor: options.anchor });
  }
  // The template carries the default anchor; a case that states none lays none, so the copied file goes.
  if (options.anchor === false) rmSync(join(lab.root, '.superworker', 'meta', 'routes', 'c1.json'), { force: true });
  return { lab, work, reviewIds: walked.filter((_, i) => i % 2 === 0) };
}

/** The plugin-inserted rows, minus the rounds the scene itself seeded. */
async function insertedRows(lab: PluginLab, except: readonly string[] = []) {
  const rows = (await lab.superworker.ledger.dag.list()).filter((row) => row.title.startsWith('Review round'));
  return rows.filter((row) => !except.includes(row.id));
}

function specOf(lab: PluginLab, nodeId: string): string {
  return readFileSync(join(lab.root, '.superworker', 'nodes', nodeId, 'spec.md'), 'utf8');
}

describe('the drain inserts an acceptance round', () => {
  it('an explicitly fork-capable DSH driver still reviews a legacy anchor without a host', async () => {
    const { lab, work } = await seeded('sw-review-dsh-legacy-', { fork: false });
    try {
      expect(await lab.superworker.sessions.route('c1')).toEqual({ session: 'session-route' });
      const host = open(lab.root, {
        homeDir: lab.home,
        drivingHost: 'dsh',
        executor: { reviewFork: true, dispatch: async () => ({ sessionId: 'review-chat' }) },
      });
      await host.conductor.settle({ cycle: 'c1', node: work });
      const [review] = await insertedRows(lab);
      expect(review).toBeDefined();
      const advanced = await host.conductor.advance({ cycle: 'c1' });
      expect(advanced.dispatches.map(({ node_id }) => node_id)).toEqual([review!.id]);
    } finally {
      lab.cleanup();
    }
  });

  it.each(['codex', 'antigravity'])('scopes a host-bound review to its driver (%s)', async (drivingHost) => {
    const { lab, work } = await seeded('sw-review-scoped-');
    try {
      const anchor = join(lab.root, '.superworker', 'meta', 'routes', 'c1.json');
      writeFileSync(anchor, JSON.stringify({ v: 1, session: 'planning-chat', host: 'codex' }), 'utf8');
      const host = open(lab.root, {
        homeDir: lab.home,
        drivingHost,
        executor: { ...(drivingHost === 'codex' ? { reviewFork: true } : {}), dispatch: async () => ({ sessionId: 'review-chat' }) },
      });
      const settled = await host.conductor.settle({ cycle: 'c1', node: work });
      const reviews = await insertedRows(lab);
      if (drivingHost === 'codex') {
        expect(reviews).toHaveLength(1);
        await host.conductor.advance({ cycle: 'c1', openSessions: false });
        const rehearse = await host.conductor.dispatchPreview({ cycle: 'c1', node: reviews[0]!.id, host: 'dsh' });
        expect(rehearse.ready).toBe(false);
        expect(rehearse.blocked.join('\n')).toContain('planning session');
        await expect(host.conductor.dispatch({ cycle: 'c1', node: reviews[0]!.id, host: 'dsh' }))
          .rejects.toThrow(/planning session/);
      } else {
        expect(reviews).toHaveLength(0);
        expect(warningsOf(settled).join('\n')).toContain('local planning session');
      }
    } finally {
      lab.cleanup();
    }
  });

  it('a drained line whose last step was ordinary work inserts round 1: auto mode, the identity on it, colored into the line', async () => {
    const { lab, work } = await seeded('sw-review-');
    try {
      const line = await closer(lab).close({ cycle: 'c1', node: work });
      const rows = await insertedRows(lab);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.title).toBe('Review round 1: cycle c1');
      expect(warningsOf(line)).toEqual([]);
      const record = await lab.superworker.ledger.dag.get(rows[0]!.id);
      expect(record!.status).toBe('todo');
      // The round hangs behind the delivered bundle: the subgraph's only sink is its only upstream.
      expect(record!.dependencies).toEqual([work]);
      // The review round runs on its own: auto, never downgraded to a checkpoint.
      expect(record!.mode).toBe('auto');
      expect(record!.inserted_by).toBe(IDENTITY);
      // The round colored into the line's subgraph: the line is live again, not archived.
      const shown = await lab.superworker.ledger.cycles.show('c1');
      expect(shown.nodes).toContain(rows[0]!.id);
      const plan = await lab.superworker.conductor.next({ cycle: 'c1' });
      expect(plan.action).toBe('dispatch');
    } finally {
      lab.cleanup();
    }
  });

  it('a drained line hangs the round behind every sink of its subgraph, not behind one step', async () => {
    const lab = makeLab('sw-review-sinks-');
    try {
      pristineCode.copyInto(lab.root);
      const head = (await lab.superworker.ledger.dag.add({ title: 'the head' })).id;
      const tail = (await lab.superworker.ledger.dag.add({ title: 'the tail' })).id;
      const side = (await lab.superworker.ledger.dag.add({ title: 'the side branch' })).id;
      await lab.superworker.ledger.dag.link(tail, head);
      await lab.superworker.ledger.dag.setStatus(head, 'completed');
      await lab.superworker.ledger.dag.setStatus(tail, 'completed');
      await lab.superworker.ledger.dag.setStatus(side, 'completed');
      putSignal(lab.root, 'c1', tail);
      stageCycle(lab.root, 'c1', [tail], { since: SCENE_SINCE, nodes: [head, tail, side], path: walkedPath([head, tail, side]) });
      putForkGrounds(lab.root, 'c1');
      installShippedPlugin(lab.root, 'review');
      await closer(lab).close({ cycle: 'c1', node: tail });
      const rows = await insertedRows(lab);
      expect(rows).toHaveLength(1);
      const record = await lab.superworker.ledger.dag.get(rows[0]!.id);
      // The ends only: the head is spoken for by the tail; the tail and the side branch are the
      // delivered frontier, named in the line's own order.
      expect(record!.dependencies).toEqual([tail, side]);
    } finally {
      lab.cleanup();
    }
  });

  it('a later round follows the rounds the line already had, and names the previous one', async () => {
    // Explicit `unlimited`: the scene is about round numbering, not about the ceiling.
    const { lab, work, reviewIds } = await seeded('sw-review-r2-', { rounds: 1, projectKnobs: { max_review_rounds: 'unlimited' } });
    try {
      await closer(lab).close({ cycle: 'c1', node: work });
      const rows = await insertedRows(lab, reviewIds);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.title).toBe('Review round 2: cycle c1');
    } finally {
      lab.cleanup();
    }
  });

  it('names the latest-completed previous round over subgraph order, the same rule the host fork plan reads', async () => {
    const { lab, work, reviewIds } = await seeded('sw-review-prev-order-', { rounds: 2, projectKnobs: { max_review_rounds: 'unlimited' } });
    try {
      // The earlier subgraph position gets the later completion moment: both sides must pick it.
      const ideasPath = join(lab.root, '.superworker', 'ideas.json');
      const ideas = JSON.parse(readFileSync(ideasPath, 'utf8'));
      ideas.nodes[reviewIds[0]!].completed_at = '2026-01-03T00:00:00.000000Z';
      ideas.nodes[reviewIds[1]!].completed_at = '2026-01-02T00:00:00.000000Z';
      writeFileSync(ideasPath, JSON.stringify(ideas, null, 2), 'utf8');
      await closer(lab).close({ cycle: 'c1', node: work });
      const rows = await insertedRows(lab, reviewIds);
      expect(rows).toHaveLength(1);
      const body = specOf(lab, rows[0]!.id);
      expect(body).toContain(`node ${reviewIds[0]}`);
      expect(body).not.toContain(`node ${reviewIds[1]}`);
    } finally {
      lab.cleanup();
    }
  });

  it('round 2 and on compact before the task: the spec says the fork chains from the previous round', async () => {
    const { lab, work, reviewIds } = await seeded('sw-review-compact-', { rounds: 2, projectKnobs: { max_review_rounds: 'unlimited' } });
    try {
      await closer(lab).close({ cycle: 'c1', node: work });
      const rows = await insertedRows(lab, reviewIds);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.title).toBe('Review round 3: cycle c1');
      const body = specOf(lab, rows[0]!.id);
      // The fork chain: a later round inherits the previous round's session, compacted first.
      expect(body).toContain('compacting first');
      expect(body).not.toBe('');
    } finally {
      lab.cleanup();
    }
  });

  it('round 1 forks from the routing anchor and carries no compact step', async () => {
    const { lab, work } = await seeded('sw-review-r1-');
    try {
      await closer(lab).close({ cycle: 'c1', node: work });
      const rows = await insertedRows(lab);
      const body = specOf(lab, rows[0]!.id);
      expect(body).toContain('routing conversation');
      expect(body).not.toContain('compacting first');
      expect(body).toContain('method: sw-review');
    } finally {
      lab.cleanup();
    }
  });
});

describe('a passed round archives: the drain without a new insert is the archive', () => {
  it('the last walked node being a review node inserts nothing, whatever the grounds say', async () => {
    const lab = makeLab('sw-review-passed-');
    try {
      pristineCode.copyInto(lab.root);
      const work = (await lab.superworker.ledger.dag.add({ title: 'the work' })).id;
      const round = await putReviewNode(lab, 'Review round 1: cycle c1', true);
      await lab.superworker.ledger.dag.setStatus(work, 'completed');
      putSignal(lab.root, 'c1', round);
      // The work walked first, the review round last and in hand: the work was judged and passed.
      stageCycle(lab.root, 'c1', [round], { since: SCENE_SINCE, nodes: [work, round], path: walkedPath([work]) });
      // No grounds at all — the passed check answers before the grounds would be asked.
      installShippedPlugin(lab.root, 'review');
      const line = await closer(lab).close({ cycle: 'c1', node: round });
      expect(await insertedRows(lab, [round])).toHaveLength(0);
      expect(warningsOf(line)).toEqual([]);
      // The line reads as archived: nothing held, everything delivered.
      const plan = await lab.superworker.conductor.next({ cycle: 'c1' });
      expect(plan.action).toBe('stop_pipeline');
    } finally {
      lab.cleanup();
    }
  });
});

describe('the ceiling', () => {
  it('a line that has had its cap rounds archives: no insert past the last allowed round', async () => {
    const { lab, work, reviewIds } = await seeded('sw-review-cap-', { rounds: 2, projectKnobs: { max_review_rounds: 2 } });
    try {
      const line = await closer(lab).close({ cycle: 'c1', node: work });
      expect(await insertedRows(lab, reviewIds)).toHaveLength(0);
      // The ceiling is a silent archive: the cap round was asked to pass or to shelve.
      expect(warningsOf(line)).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('the cap round itself is still inserted, and its spec forbids adding nodes', async () => {
    const { lab, work, reviewIds } = await seeded('sw-review-atcap-', { rounds: 1, projectKnobs: { max_review_rounds: 2 } });
    try {
      await closer(lab).close({ cycle: 'c1', node: work });
      const rows = await insertedRows(lab, reviewIds);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.title).toBe('Review round 2: cycle c1');
      const body = specOf(lab, rows[0]!.id);
      // The at-cap rule: no node may be added, and a blocking defect goes to a person, not to a
      // graded-down pass.
      expect(body).toContain('last allowed round');
      expect(body).toMatch(/may \*\*not add any node\*\*/);
      expect(body).toContain('`failed`');
    } finally {
      lab.cleanup();
    }
  });

  it('explicit unlimited keeps inserting past any number of rounds', async () => {
    // The stated "no bound at all": the drain never reads a ceiling off the chain.
    const { lab, work, reviewIds } = await seeded('sw-review-unlimited-', { rounds: 3, projectKnobs: { max_review_rounds: 'unlimited' } });
    try {
      await closer(lab).close({ cycle: 'c1', node: work });
      const rows = await insertedRows(lab, reviewIds);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.title).toBe('Review round 4: cycle c1');
    } finally {
      lab.cleanup();
    }
  });

  it('a stored zero reads as unstated under the floor: the factory 1 governs, and the drain stays silent', async () => {
    // The declaration reads 1 and up (or the unlimited word): a chain carrying 0 fails the knob gate
    // on the read side exactly as a write of 0 is refused, so the value counts as never stated and
    // the factory 1 is in force. A line that has already run past that factory ceiling archives the
    // same silent way — no fork grounds are asked, no warning is raised.
    const { lab, work, reviewIds } = await seeded('sw-review-zero-', { rounds: 2, projectKnobs: { max_review_rounds: 0 } });
    try {
      const line = await closer(lab).close({ cycle: 'c1', node: work });
      expect(await insertedRows(lab, reviewIds)).toHaveLength(0);
      expect(warningsOf(line)).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('unset falls through to the factory 1: a line that has had its one round archives', async () => {
    // Nobody states the knob anywhere: the declaration's default 1 is the last layer of the chain, so
    // it is the line in force — the one round happened, and the drain that follows is the archive.
    const { lab, work, reviewIds } = await seeded('sw-review-fallback-', { rounds: 1 });
    try {
      const line = await closer(lab).close({ cycle: 'c1', node: work });
      expect(await insertedRows(lab, reviewIds)).toHaveLength(0);
      expect(warningsOf(line)).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('the chain carries the count contract: factory 1, a floor of 1, unlimited in force, a stored 0 reads as unstated', async () => {
    const lab = makeLab('sw-review-chain-');
    try {
      pristineCode.copyInto(lab.root);
      installShippedPlugin(lab.root, 'review');
      // The factory default reads off the chain with its source saying nobody stated it.
      expect(await lab.superworker.config.get('max_review_rounds')).toEqual({ value: 1, source: 'builtin' });
      // 0 sits below the knob's own floor: the write refuses by name, nothing written.
      await expect(lab.superworker.config.set('max_review_rounds', 0, { project: true }))
        .rejects.toThrow(/1 and up/);
      expect(await lab.superworker.config.get('max_review_rounds')).toEqual({ value: 1, source: 'builtin' });
      // 1 and the explicit unlimited are values in force, each read back as itself.
      await lab.superworker.config.set('max_review_rounds', 1, { project: true });
      expect(await lab.superworker.config.get('max_review_rounds')).toEqual({ value: 1, source: 'project' });
      await lab.superworker.config.set('max_review_rounds', 'unlimited', { project: true });
      expect(await lab.superworker.config.get('max_review_rounds')).toEqual({ value: 'unlimited', source: 'project' });
      // Unset is the way back: the project layer's entry goes, the factory 1 shows.
      await lab.superworker.config.unset('max_review_rounds', { project: true });
      expect(await lab.superworker.config.get('max_review_rounds')).toEqual({ value: 1, source: 'builtin' });
      // Negative and fractional ceilings are refused by name, nothing written.
      for (const bad of [-1, 1.5]) {
        await expect(lab.superworker.config.set('max_review_rounds', bad, { project: true }))
          .rejects.toThrow(/max_review_rounds/);
      }
      expect(await lab.superworker.config.get('max_review_rounds')).toEqual({ value: 1, source: 'builtin' });
      // A hand-written 0 reads as unstated: the knob falls through to the factory 1, and the
      // file's other keys stand untouched.
      writeFileSync(join(lab.root, '.superworker', 'config.json'), JSON.stringify({ review_auto: 'on', max_review_rounds: 0 }, null, 2), 'utf8');
      expect(await lab.superworker.config.get('max_review_rounds')).toEqual({ value: 1, source: 'builtin' });
      expect(await lab.superworker.config.get('review_auto')).toEqual({ value: 'on', source: 'project' });
    } finally {
      lab.cleanup();
    }
  });
});

describe('a line without fork grounds archives with one warning', () => {
  it('no host capability: no insert, and the skip says so on a WARNING line', async () => {
    const { lab, work } = await seeded('sw-review-nohost-', { fork: false });
    try {
      const line = await closer(lab).close({ cycle: 'c1', node: work });
      expect(await insertedRows(lab)).toHaveLength(0);
      const warnings = warningsOf(line);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('plugin');
      expect(warnings[0]).toContain('review');
      expect(warnings[0]).toMatch(/fork/);
    } finally {
      lab.cleanup();
    }
  });

  it('no route-session anchor: no insert, and the skip names the missing anchor', async () => {
    const { lab, work } = await seeded('sw-review-noanchor-', { anchor: false });
    try {
      const line = await closer(lab).close({ cycle: 'c1', node: work });
      expect(await insertedRows(lab)).toHaveLength(0);
      const warnings = warningsOf(line);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatch(/anchor/);
      // The line archives all the same: the drain without an insert is the archive reading.
      const plan = await lab.superworker.conductor.next({ cycle: 'c1' });
      expect(plan.action).toBe('stop_pipeline');
    } finally {
      lab.cleanup();
    }
  });
});

describe('the route-session anchor record', () => {
  it('looks up the caller only for an unanchored line in the verified project', async () => {
    const first = makeLab('sw-review-origin-');
    const second = makeLab('sw-review-other-');
    try {
      pristineBare.copyInto(first.root);
      pristineBare.copyInto(second.root);
      const node = await first.superworker.ledger.dag.add({ title: 'First node' });
      const other = await second.superworker.ledger.dag.add({ title: 'Other node' });
      await second.superworker.ledger.cycles.create({ id: 'c2' });
      let lookups = 0;
      const io = {
        root: first.root, homeDir: first.home, callerSessionHost: 'codex',
        callerSession: async () => { lookups++; return 'verified-chat'; },
      };
      expect((await answer(['cycle', 'create', 'c1'], io)).code).toBe(0);
      expect((await answer(['cycle', 'add', 'c1', node.id], io)).code).toBe(0);
      expect((await answer(['hold', other.id, '--cycle', 'c2', '--project', second.root], io)).code).toBe(0);
      expect(lookups).toBe(1);
      expect(await first.superworker.sessions.route('c1')).toEqual({ session: 'verified-chat', host: 'codex' });
      expect(await second.superworker.sessions.route('c2')).toBeNull();
    } finally {
      first.cleanup();
      second.cleanup();
    }
  });

  it('first write wins: a later claimant changes nothing, and the answer says so', async () => {
    const lab = makeLab('sw-review-anchor-');
    try {
      pristineCode.copyInto(lab.root);
      expect(await recordRouteSession(lab.root, 'c1', 'session-first', 'codex')).toBe(true);
      expect(await recordRouteSession(lab.root, 'c1', 'session-second')).toBe(false);
      expect(await readRouteSession(lab.root, 'c1')).toBe('session-first');
      expect(await lab.superworker.sessions.route('c1')).toEqual({ session: 'session-first', host: 'codex' });
    } finally {
      lab.cleanup();
    }
  });

  it('an anchor that was never recorded reads as none, and an unreadable file is an absence', async () => {
    const lab = makeLab('sw-review-anchor-none-');
    try {
      pristineCode.copyInto(lab.root);
      expect(await readRouteSession(lab.root, 'c1')).toBeNull();
      const path = join(lab.root, '.superworker', 'meta', 'routes', 'c1.json');
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, 'not json at all', 'utf8');
      expect(await readRouteSession(lab.root, 'c1')).toBeNull();
      // A corrupt file is no anchor: recording over it is the repair.
      expect(await recordRouteSession(lab.root, 'c1', 'session-repair')).toBe(true);
      expect(await readRouteSession(lab.root, 'c1')).toBe('session-repair');
    } finally {
      lab.cleanup();
    }
  });

  it('a line with no session identity never records an anchor', async () => {
    const lab = makeLab('sw-review-anchor-cli-');
    try {
      pristineCode.copyInto(lab.root);
      await expect(recordRouteSession(lab.root, 'c1', '')).rejects.toThrow(/session id/);
      expect(existsSync(join(lab.root, '.superworker', 'meta', 'routes'))).toBe(false);
    } finally {
      lab.cleanup();
    }
  });
});
