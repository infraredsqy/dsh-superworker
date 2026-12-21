/**
 * `placeholderHolderGone` fails closed on non-ENOENT read errors: a transient disk error (`EBUSY`,
 * `EACCES`, `EPERM`) while reading a `dispatching` placeholder must keep the claim (`already_open`)
 * rather than treating the holder as dead and opening a duplicate session. Only `ENOENT` (the
 * placeholder vanished before it could be read) reads as gone and allows reclaiming.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SimulatedExecutor } from '../src/executor';
import { open } from '../src/open';
import { makeLab, stageTicketedLine, type PluginLab } from './helpers/plugin-lab';
import { makePristineRig, type PristineRig } from './helpers/pristine';
import { makeTempRoots } from './helpers/temp-roots';

const mockState = {
  readError: null as { code: string; target: string } | null,
};

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    readFile: async (path: Parameters<typeof actual.readFile>[0], options?: Parameters<typeof actual.readFile>[1]) => {
      const fault = mockState.readError;
      if (fault !== null && String(path) === fault.target) {
        const err = new Error(`mocked ${fault.code}`) as NodeJS.ErrnoException;
        err.code = fault.code;
        throw err;
      }
      return actual.readFile(path, options as never);
    },
  };
});

const roots = makeTempRoots();
let pristine: PristineRig;

beforeAll(async () => {
  pristine = await makePristineRig('superworker-placeholder-err-pristine-');
});

afterAll(() => {
  pristine.cleanup();
});

afterEach(() => {
  mockState.readError = null;
  roots.cleanup();
});

function freshLab(prefix: string): PluginLab {
  const lab = makeLab(prefix);
  pristine.copyInto(lab.root);
  roots.keep(lab.root);
  return lab;
}

describe('placeholderHolderGone read-error handling', () => {
  it.each(['EBUSY', 'EACCES', 'EPERM'])(
    'fails closed on %s while reading the dispatching placeholder: returns already_open and keeps the placeholder',
    async (code) => {
      const lab = freshLab('superworker-placeholder-failclosed-');
      const a = (await stageTicketedLine(lab, { titles: ['busy placeholder'] })).ids[0]!;
      const placeholder = join(lab.root, '.superworker', 'meta', 'launch', 'c1', a, 'dispatching');
      mkdirSync(join(lab.root, '.superworker', 'meta', 'launch', 'c1', a), { recursive: true });
      writeFileSync(placeholder, `${process.pid} dispatching 2026-01-01T00:00:00Z\n`);

      mockState.readError = { code, target: placeholder };
      const sim = new SimulatedExecutor();
      const superworker = open(lab.root, { executor: sim });

      const receipt = await superworker.conductor.dispatch({ cycle: 'c1' });
      expect(receipt.action).toBe('already_open');
      expect(sim.dispatched).toHaveLength(0);
      expect(existsSync(placeholder)).toBe(true);
    },
  );

  it('treats ENOENT while reading the dispatching placeholder as gone and opens the cell', async () => {
    const lab = freshLab('superworker-placeholder-enoent-');
    const a = (await stageTicketedLine(lab, { titles: ['vanished placeholder'] })).ids[0]!;
    const placeholder = join(lab.root, '.superworker', 'meta', 'launch', 'c1', a, 'dispatching');
    mkdirSync(join(lab.root, '.superworker', 'meta', 'launch', 'c1', a), { recursive: true });
    writeFileSync(placeholder, `${process.pid} dispatching 2026-01-01T00:00:00Z\n`);

    mockState.readError = { code: 'ENOENT', target: placeholder };
    const sim = new SimulatedExecutor();
    const superworker = open(lab.root, { executor: sim });

    const receipt = await superworker.conductor.dispatch({ cycle: 'c1' });
    expect(receipt.action).toBe('opened');
    expect(sim.dispatched).toHaveLength(1);
    expect(existsSync(placeholder)).toBe(false);
  });
});
