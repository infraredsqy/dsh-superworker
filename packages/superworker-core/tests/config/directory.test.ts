/**
 * The directory a verb works in: a named project is read and written instead of the handle's own root,
 * the narrow layers resolve in that project, and a directory with no record of its own is refused
 * outright rather than answered from a wider one.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createConfigNamespace } from '../../src/config';
import { open } from '../../src/open';
import { cleanup, DECLARED, makeProject, projectConfigText, refusalOf, seedHoldingCycles } from './helpers';

describe('the directory a verb works in', () => {
  it('a named directory is read and written instead of the handle own project root', async () => {
    const here = await makeProject(DECLARED);
    const other = await makeProject(DECLARED);
    try {
      await here.config.set('max_agents', 4, { project: true });
      // The named directory's own project layer is read…
      expect(await other.config.get('max_agents', undefined, here.root)).toEqual({ value: 4, source: 'project' });
      // …while the machine layer stays this machine's: naming a project does not move home.
      await other.config.set('on_review_limit', 'continue', { global: true });
      expect((await other.config.list(undefined, here.root))['on_review_limit']).toEqual({ value: 'continue', source: 'global' });
      // A write through the other handle lands in the named project, not in the handle's own.
      const before = projectConfigText(other.root);
      await other.config.set('on_review_limit', 'continue', { project: true }, here.root);
      expect(projectConfigText(here.root)).toContain('"on_review_limit": "continue"');
      expect(projectConfigText(other.root)).toBe(before);
      await other.config.unset('max_agents', { project: true }, here.root);
      expect(await here.config.get('max_agents')).toEqual({ value: 3, source: 'builtin' });
    } finally {
      cleanup(here.root);
      cleanup(other.root);
    }
  });

  it('the pointed-at directory carries the narrow layers too: the line and the node are resolved and written in that project', async () => {
    const here = await makeProject(DECLARED);
    const other = await makeProject(DECLARED);
    try {
      const node = (await open(here.root).ledger.dag.add({ title: 'A' })).id;
      // The line holds the node, so a node read has a line layer underneath it.
      seedHoldingCycles(here.root, [{ id: 'c1', holding: [node] }]);

      // Both narrow layers are written through the other handle, into the named project.
      await other.config.set('proj_depth', 2, { cycle: 'c1' }, here.root);
      await other.config.set('proj_depth', 8, { node }, here.root);
      const hereState = JSON.parse(readFileSync(join(here.root, '.superworker', 'state.json'), 'utf8')) as {
        cycles: Array<{ id: string; policies?: Record<string, unknown> }>;
      };
      expect(hereState.cycles[0]!.policies).toEqual({ proj_depth: 2 });
      expect(readFileSync(join(here.root, '.superworker', 'nodes', node, 'config.json'), 'utf8'))
        .toContain('"proj_depth": 8');

      // Nothing was written into the handle's own project, which is where the verb was not pointed.
      expect(existsSync(join(other.root, '.superworker', 'nodes', node))).toBe(false);
      const otherState = join(other.root, '.superworker', 'state.json');
      expect(existsSync(otherState) ? readFileSync(otherState, 'utf8') : '').not.toContain('proj_depth');

      // The same two layers are read back through the named project, in chain order.
      expect(await other.config.get('proj_depth', { cycle: 'c1' }, here.root))
        .toEqual({ value: 2, source: 'cycle' });
      expect(await other.config.get('proj_depth', { node }, here.root)).toEqual({ value: 8, source: 'node' });
      expect((await other.config.list({ node }, here.root))['proj_depth']).toEqual({ value: 8, source: 'node' });

      // An unset through the named project takes off the node layer alone; the line layer below shows.
      await other.config.unset('proj_depth', { node }, here.root);
      expect(JSON.parse(readFileSync(join(here.root, '.superworker', 'nodes', node, 'config.json'), 'utf8'))).toEqual({});
      expect(await other.config.get('proj_depth', { node }, here.root)).toEqual({ value: 2, source: 'cycle' });

      // The narrow pointers are resolved against the named project's own records, not the handle's.
      const elsewhere = (await open(other.root).ledger.dag.add({ title: 'B' })).id;
      expect((await refusalOf(() => other.config.get('proj_depth', { node: elsewhere }, here.root))).code)
        .toBe('node_not_found');
      expect((await refusalOf(() => other.config.set('proj_depth', 1, { cycle: 'c9' }, here.root))).code)
        .toBe('cycle_not_found');
    } finally {
      cleanup(here.root);
      cleanup(other.root);
    }
  });

  it('a relative directory is taken against the process current directory', async () => {
    const lab = await makeProject(DECLARED);
    try {
      await lab.config.set('max_agents', 7, { project: true });
      const spelling = relative(process.cwd(), lab.root);
      expect(await lab.config.get('max_agents', undefined, spelling)).toEqual({ value: 7, source: 'project' });
    } finally {
      cleanup(lab.root);
    }
  });

  it('the unknown-key refusal points at the settings file of the directory the verb was pointed at', async () => {
    const here = await makeProject(DECLARED);
    const other = await makeProject(DECLARED);
    try {
      const refusal = await refusalOf(() => other.config.get('nope', undefined, here.root));
      expect(refusal.code).toBe('unknown_key');
      expect(refusal.path).toBe(join(here.root, '.superworker', 'config.json'));
      // Not the handle's own project layer, which is where the verb was not pointed.
      expect(refusal.path).not.toBe(join(other.root, '.superworker', 'config.json'));
    } finally {
      cleanup(here.root);
      cleanup(other.root);
    }
  });

  it('a directory with no .superworker of its own is refused outright, and no wider directory is tried instead', async () => {
    const lab = await makeProject(DECLARED);
    const nowhere = mkdtempSync(join(tmpdir(), 'superworker-no-project-'));
    const inside = join(lab.root, 'inside');
    mkdirSync(inside, { recursive: true });
    try {
      const alone = await refusalOf(() => lab.config.get('max_agents', undefined, nowhere));
      expect(alone.code).toBe('not_a_project');
      expect(alone.message).toContain('.superworker');
      // A directory inside a superworker project still has no .superworker of its own: it is refused, not guessed upward.
      expect((await refusalOf(() => lab.config.list(undefined, inside))).code).toBe('not_a_project');
      expect((await refusalOf(() => lab.config.set('max_agents', 4, { project: true }, nowhere))).code)
        .toBe('not_a_project');
      expect((await refusalOf(() => lab.config.unset('max_agents', { project: true }, nowhere))).code)
        .toBe('not_a_project');
    } finally {
      cleanup(lab.root);
      cleanup(nowhere);
    }
  });

  it('a handle opened where there is no .superworker refuses too, instead of answering from the builtin layer', async () => {
    // The fork-worktree case: a node works in a worktree of its own, the worktree carries no .superworker, and the
    // agent there has to learn that the directory is not a superworker project — not be handed the main tree's
    // settings. The handle's own root is a directory like any other the verbs are pointed at.
    const alone = mkdtempSync(join(tmpdir(), 'superworker-no-project-'));
    const config = createConfigNamespace(alone, { homeDir: join(alone, '_home') });
    try {
      const refusal = await refusalOf(() => config.get('max_agents'));
      expect(refusal.code).toBe('not_a_project');
      expect(refusal.message).toContain('.superworker');
      for (const run of [
        () => config.list(),
        () => config.set('max_agents', 4, { project: true }),
        () => config.unset('max_agents', { project: true }),
      ]) {
        expect((await refusalOf(run)).code).toBe('not_a_project');
      }
      // init on that same fresh directory still works: it does not go through the settings verbs, and
      // once .superworker is there the handle answers from it.
      const superworker = open(alone);
      await superworker.ledger.init();
      expect(await config.get('max_agents')).toEqual({ value: 3, source: 'builtin' });
    } finally {
      cleanup(alone);
    }
  });
});
