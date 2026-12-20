import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * The temp project roots one suite's cases stand on: `make` lays a fresh one down and remembers it,
 * `keep` remembers a root laid down elsewhere (a pristine copy, a lab root), and one `cleanup` — the
 * suite's `afterEach` body — takes every remembered root away. The removal carries the suite's EPERM
 * convention (`maxRetries`, the same one `migrate` and the global teardown use): a root a git child
 * the case just started still holds is retried for a moment instead of surfacing as a spurious EPERM.
 */

export interface TempRoots {
  /** Lay one fresh temp root down (`mkdtemp`) and remember it for the cleanup. */
  make(prefix: string): string;
  /** Remember a root laid down elsewhere: the cleanup takes it away with its own. */
  keep(root: string): void;
  /** Take every remembered root away (call it once, from `afterEach`). */
  cleanup(): void;
}

export function makeTempRoots(): TempRoots {
  const roots = new Set<string>();
  return {
    make(prefix: string): string {
      const root = mkdtempSync(join(tmpdir(), prefix));
      roots.add(root);
      return root;
    },
    keep(root: string): void {
      roots.add(root);
    },
    cleanup(): void {
      const taken = [...roots];
      roots.clear();
      for (const root of taken) rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}
