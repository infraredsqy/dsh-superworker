/**
 * Line-removal sidecar sweep isolates each cleanup: if removing `signals/<id>` throws, the
 * remaining cleanups (`meta/launch/<id>` and `meta/routes/<id>.json`) still run.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { open } from '../src/open';
import { makePristineRig, type PristineRig } from './helpers/pristine';

const mockState = {
  failRmTarget: null as string | null,
};

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    rm: async (path: Parameters<typeof actual.rm>[0], options?: Parameters<typeof actual.rm>[1]) => {
      if (mockState.failRmTarget !== null && String(path) === mockState.failRmTarget) {
        const err = new Error('mocked EIO on signals dir') as NodeJS.ErrnoException;
        err.code = 'EIO';
        throw err;
      }
      return actual.rm(path, options);
    },
  };
});

let pristine: PristineRig;
let root: string;

beforeAll(async () => {
  pristine = await makePristineRig('superworker-rm-sidecars-pristine-');
});

afterAll(() => {
  pristine.cleanup();
});

afterEach(() => {
  mockState.failRmTarget = null;
  if (root !== undefined) {
    rmSync(root, { recursive: true, force: true });
    root = undefined!;
  }
});

describe('cycle remove sidecar sweep', () => {
  it('continues removing launchDir and routeSessionPath when signalsDir removal fails', async () => {
    root = pristine.fresh('superworker-rm-sidecars-');
    const superworker = open(root);
    await superworker.ledger.cycles.create({ id: 'draft', title: 'Draft' });

    const sigDir = join(root, '.superworker', 'signals', 'draft');
    const launchDir = join(root, '.superworker', 'meta', 'launch', 'draft');
    const routeFile = join(root, '.superworker', 'meta', 'routes', 'draft.json');
    mkdirSync(sigDir, { recursive: true });
    mkdirSync(launchDir, { recursive: true });
    mkdirSync(dirname(routeFile), { recursive: true });
    writeFileSync(join(sigDir, 'node.json'), '{}', 'utf8');
    writeFileSync(join(launchDir, 'prompt.txt'), 'hi', 'utf8');
    writeFileSync(routeFile, '{}', 'utf8');

    mockState.failRmTarget = sigDir;

    const removed = await superworker.ledger.cycles.remove('draft');
    expect(removed.map((c) => c.id)).toEqual(['draft']);
    expect(await superworker.ledger.cycles.list()).toEqual([]);
    expect(existsSync(sigDir)).toBe(true);
    expect(existsSync(launchDir)).toBe(false);
    expect(existsSync(routeFile)).toBe(false);
  });
});
